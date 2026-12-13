import * as v from "valibot";
import { readCurseForgeModNames } from "../../../utils/minecraft/clientMods";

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
  return { files: names ? [...names] : null };
});
