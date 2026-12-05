import * as v from "valibot";

/** Pause the running pre-generation task (Chunky saves its progress). */
export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );

  const { getServer } = useDocker(event);
  const server = await getServer(id).catch(() => {
    throw createError({ statusCode: 404, statusMessage: "Server not found" });
  });

  const existing = server.volume ? await getPregenTask(server.volume) : null;
  if (!existing) {
    throw createError({
      statusCode: 409,
      statusMessage: "No stored pre-generation task",
    });
  }
  const world = pregenWorld(
    existing.dimension,
    server.config?.type,
    server.config?.LEVEL
  );
  const response = await withRcon(event, id, (rcon) =>
    chunkyPause(rcon, world)
  );

  const task = server.volume
    ? await upsertPregenTask(server.volume, { state: "paused" })
    : null;

  return { response, task };
});
