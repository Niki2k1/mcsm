import * as v from "valibot";
import { curseForgeModNames } from "../../../../utils/minecraft/clientMods";

const nameSchema = v.pipe(
  v.string(),
  v.regex(/^[^/\\\0]+\.jar$/i),
  v.check((name) => !name.includes(".."))
);

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );
  const { names, action } = await readValidatedBody(
    event,
    v.parser(
      v.object({
        names: v.pipe(v.array(nameSchema), v.minLength(1), v.maxLength(1000)),
        action: v.picklist(["disable", "enable"]),
      })
    )
  );
  if (new Set(names).size !== names.length)
    throw createError({
      statusCode: 400,
      statusMessage: "Duplicate mod filenames",
    });

  const { docker, getServer, ensureImage } = useDocker(event);
  const server = await getServer(id);
  if (server.config?.type !== "AUTO_CURSEFORGE" || !server.volumeSource)
    throw createError({
      statusCode: 400,
      statusMessage:
        "Only CurseForge modpacks with a data volume are supported",
    });
  if (action === "disable") {
    const manifest = await readDataFile(
      id,
      ".curseforge-manifest.json",
      10 * 1024 * 1024
    );
    if (!manifest)
      throw createError({
        statusCode: 409,
        statusMessage: "CurseForge installation manifest not found",
      });
    let packNames: Set<string>;
    try {
      packNames = curseForgeModNames(manifest);
    } catch (error) {
      console.error("[mcsm] Invalid CurseForge manifest:", error);
      throw createError({
        statusCode: 500,
        statusMessage: "Could not read CurseForge installation manifest",
      });
    }
    if (names.some((name) => !packNames.has(name)))
      throw createError({
        statusCode: 400,
        statusMessage: "Only installed modpack files can be disabled",
      });

    const info = await docker.getContainer(id).inspect();
    const support = await runHelper(
      docker,
      [
        "-c",
        `for jar in /usr/share/mc-image-helper-*/lib/mc-image-helper-*.jar; do
  if [ -f "$jar" ] &&
    unzip -p "$jar" me/itzg/helpers/files/Manifests.class | grep -a -q 'existsEnabledOrDisabled'; then
    exit 0
  fi
done
exit 1`,
      ],
      [],
      { image: info.Image, entrypoint: ["/bin/sh"] }
    );
    if (support.exitCode !== 0)
      throw createError({
        statusCode: 409,
        statusMessage:
          "The server image does not support disabled modpack files. Update its itzg image before disabling mods.",
      });
  }

  await ensureImage(HELPER_IMAGE);
  const script = `set -eu
action="$1"; shift
for name do
  src="/data/mods/$name"; dst="$src.disabled"
  if [ "$action" = enable ]; then src="$dst"; dst="/data/mods/$name"; fi
  if [ ! -f "$src" ] || [ -L "$src" ] || [ -e "$dst" ] || [ -L "$dst" ]; then
    printf 'Cannot change mod: %s\\n' "$name" >&2; exit 1
  fi
done
for name do
  src="/data/mods/$name"; dst="$src.disabled"
  if [ "$action" = enable ]; then src="$dst"; dst="/data/mods/$name"; fi
  mv -n -- "$src" "$dst"
  if [ -e "$src" ] || [ ! -f "$dst" ]; then
    printf 'Could not change mod: %s\\n' "$name" >&2; exit 1
  fi
done`;
  const result = await runHelper(
    docker,
    ["sh", "-c", script, "mcsm", action, ...names],
    [`${server.volumeSource}:/data`]
  );
  if (result.exitCode !== 0) {
    console.error("[mcsm] Changing mod state failed:", result.output);
    throw createError({
      statusCode: 409,
      statusMessage:
        "Could not change all selected mods; refresh the list and check for conflicting files",
    });
  }
  await recordActivity(
    server.volume,
    "modpack-mods-changed",
    `${action === "disable" ? "Disabled" : "Enabled"} modpack mods: ${names.join(", ")}`
  );
  return { changed: names.length };
});
