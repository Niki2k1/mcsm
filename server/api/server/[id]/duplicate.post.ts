import * as v from "valibot";
import { serverConfigSchema } from "../../../schema/server.schema";

/**
 * Duplicate a server under a new name (e.g. a staging copy for testing).
 *
 * The clone gets the source's full config but its own identity: the new name
 * drives the subdomain, container name and world volume, and the host port is
 * dropped (two containers can't publish the same port) while the voice port
 * is reassigned. The world is copied
 * volume-to-volume through a helper container — the socket proxy has no EXEC
 * permission, so this is the only way to touch volume contents.
 */
export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );
  const { name, copyWorld } = await readValidatedBody(
    event,
    v.parser(
      v.object({
        name: v.pipe(v.string(), v.trim(), v.minLength(1)),
        copyWorld: v.optional(v.boolean(), true),
      })
    )
  );

  const {
    getServer,
    docker,
    ensureImage,
    provisionServer,
    worldSource,
    worldExists,
    removeWorld,
  } = useDocker(event);

  let server: Awaited<ReturnType<typeof getServer>>;
  try {
    server = await getServer(id);
  } catch {
    throw createError({ statusCode: 404, statusMessage: "Server not found" });
  }
  if (!server.config) {
    throw createError({
      statusCode: 400,
      statusMessage: "Server has no stored configuration to duplicate",
    });
  }
  if (!sanitize(name)) {
    throw createError({
      statusCode: 400,
      statusMessage: "Name must contain at least one letter or number",
    });
  }

  // The new name drives the clone's whole identity — subdomain, container and
  // volume all derive from it, so the explicit subdomain override is dropped.
  const config = v.parse(serverConfigSchema, {
    ...server.config,
    name,
    subdomain: null,
    hostPort: null,
    voicePort: null,
  });

  // A copied world brings its own player lists and server.properties.
  const spec = await buildServerSpec(
    await assignVoicePort(event, config),
    event,
    { newWorld: !(copyWorld && server.volumeSource) }
  );

  // The container name and world must be free — Docker would reject the
  // container with a raw 409, and copying into a volume that already holds
  // another world would silently mix two servers' files.
  const nameTaken =
    spec.volume === server.volume ||
    (await docker
      .getContainer(spec.name)
      .inspect()
      .then(() => true)
      .catch(() => false)) ||
    (await worldExists(spec.volume));
  if (nameTaken) {
    throw createError({
      statusCode: 409,
      statusMessage: `A server or world named “${spec.name}” already exists`,
    });
  }

  const targetSource = worldSource(spec.volume);

  if (copyWorld && server.volumeSource) {
    if (!targetSource.startsWith("/"))
      await docker.createVolume({ Name: targetSource });
    await ensureImage(HELPER_IMAGE);

    // Same consistency dance as backups: pause world saves (and BlueMap's
    // continuous tile writes) while the volume is read. Best-effort — a
    // booting/unreachable server still copies, just less consistently.
    const bluemapInstalled = hasBluemap(server.config.MODRINTH_PROJECTS);
    if (server.running) {
      await withRcon(event, id, async (rcon) => {
        await rcon.send("save-off");
        await rcon.send("save-all flush");
        if (bluemapInstalled) await rcon.send("bluemap stop");
      }).catch(() => {});
    }

    try {
      const { exitCode, output } = await runHelper(
        docker,
        [
          "sh",
          "-c",
          // tar (not cp) so `*.filepart` tiles BlueMap may rename away
          // mid-copy can be excluded; run as root it preserves ownership, so
          // the itzg uid:1000 world stays writable. pipefail surfaces a
          // failure of the reading tar, not just the writing one.
          "set -o pipefail; tar cf - --exclude='*.filepart' -C /src . | tar xf - -C /dst",
        ],
        [`${server.volumeSource}:/src:ro`, `${targetSource}:/dst`]
      );

      if (exitCode !== 0) {
        console.error("[mcsm] Duplicate copy helper failed:", output);
        await removeWorld(targetSource);
        throw createError({
          statusCode: 500,
          statusMessage: "Failed to copy the world data",
        });
      }
    } finally {
      if (server.running) {
        await withRcon(event, id, async (rcon) => {
          await rcon.send("save-on");
          if (bluemapInstalled) await rcon.send("bluemap start");
        }).catch(() => {});
      }
    }
  }

  try {
    const container = await provisionServer({
      name: spec.name,
      image: spec.image,
      env: spec.env,
      labels: spec.labels,
      memoryBytes: spec.memoryBytes,
      port: spec.port,
      hostPort: spec.hostPort,
      voiceChat: spec.voiceChat,
      volume: spec.volume,
      volumeSource: targetSource,
      restartPolicy: spec.restartPolicy,
      stopTimeout: spec.stopTimeout,
    });

    await recordActivity(spec.volume, "duplicated", `from ${server.name}`);

    return { id: container.id, name: container.name, domain: spec.domain };
  } catch (error) {
    console.error(error);
    // Don't leave an orphaned copy of the world behind.
    if (copyWorld) await removeWorld(targetSource);
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to create the duplicate server",
    });
  }
});
