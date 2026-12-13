import * as v from "valibot";
import { searchProjects } from "../../utils/minecraft/modrinth-api";

export default defineEventHandler(async (event) => {
  const { query, loader, version } = await getValidatedQuery(
    event,
    v.parser(
      v.object({
        query: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200)),
        loader: v.picklist(["paper", "forge", "fabric", "neoforge"]),
        version: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
      })
    )
  );
  return searchProjects({ query, loader, gameVersion: version, limit: 10 });
});
