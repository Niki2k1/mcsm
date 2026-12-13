import * as v from "valibot";
import { serverConfigSchema } from "../../../schema/server.schema";
import {
  applyModSettings,
  modSettingsConflict,
} from "../../../../shared/utils/modSettings";

const settings = v.object({
  projects: v.string(),
  exclusions: v.pipe(v.string(), v.maxLength(8192)),
});

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );
  const { type, original, draft } = await readValidatedBody(
    event,
    v.parser(
      v.object({ type: v.string(), original: settings, draft: settings })
    )
  );

  const result = await recreateServer(
    event,
    id,
    (current) => {
      if (!current || current.type !== type)
        throw createError({
          statusCode: 409,
          statusMessage: "Server configuration changed; refresh and try again",
        });
      if (modSettingsConflict(current, original, draft))
        throw createError({
          statusCode: 409,
          statusMessage: "Mod installation settings changed elsewhere",
        });
      return v.parse(
        serverConfigSchema,
        applyModSettings(current, original, draft)
      );
    },
    "Mod installation settings saved — container recreated"
  );
  return { id: result.id, name: result.name, domain: result.domain };
});
