import * as v from "valibot";
import {
  classifyClientMods,
  readCurseForgeModNames,
} from "../../../../utils/minecraft/clientMods";

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );
  const { getServer } = useDocker(event);
  const server = await getServer(id);
  if (server.config?.type !== "AUTO_CURSEFORGE")
    throw createError({
      statusCode: 400,
      statusMessage: "Only CurseForge modpacks are supported",
    });

  const names = await readCurseForgeModNames(id);
  if (!names)
    throw createError({
      statusCode: 409,
      statusMessage:
        "CurseForge installation manifest not found. Start the server and let the modpack install first.",
    });
  const hashes = await jarHashes(id, "mods", true);
  const packHashes = Object.fromEntries(
    Object.entries(hashes).filter(([name]) => names.has(name))
  );
  const versions = await identifyHashes(Object.values(packHashes));
  const projects = await getProjects(
    Object.values(versions).map((version) => version.project_id)
  );
  return classifyClientMods(packHashes, names, versions, projects);
});
