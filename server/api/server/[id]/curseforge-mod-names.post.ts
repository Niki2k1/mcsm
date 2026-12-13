import * as v from "valibot";
import { curseForgeRequest } from "../../../utils/minecraft/curseForgeApi";

const modId = v.pipe(v.number(), v.integer(), v.safeInteger(), v.minValue(1));
const responseSchema = v.object({
  data: v.array(
    v.object({ id: modId, name: v.pipe(v.string(), v.minLength(1)) })
  ),
});

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );
  const { ids } = await readValidatedBody(
    event,
    v.parser(
      v.object({
        ids: v.pipe(v.array(modId), v.minLength(1), v.maxLength(4096)),
      })
    )
  );
  const server = await useDocker(event).getServer(id);
  if (server.config?.type !== "AUTO_CURSEFORGE")
    throw createError({
      statusCode: 400,
      statusMessage: "Only CurseForge modpacks are supported",
    });
  const key =
    (await useSecrets().getAll()).CURSEFORGE_API_KEY ||
    server.config.CF_API_KEY;
  if (!key)
    throw createError({
      statusCode: 409,
      statusMessage:
        "Set a CurseForge API key in Admin → Secrets to resolve mod names",
    });

  const uniqueIds = [...new Set(ids)];
  const names: Record<string, string> = {};
  for (let i = 0; i < uniqueIds.length; i += 50) {
    const batch = uniqueIds.slice(i, i + 50);
    const result = v.safeParse(
      responseSchema,
      await curseForgeRequest(key, "/mods", { body: { modIds: batch } })
    );
    if (!result.success)
      throw createError({
        statusCode: 502,
        statusMessage: "CurseForge returned invalid mod metadata",
      });
    for (const mod of result.output.data)
      if (batch.includes(mod.id)) names[String(mod.id)] = mod.name;
  }
  return { names };
});
