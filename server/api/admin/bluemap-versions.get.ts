import * as v from "valibot";
import {
  listBluemapVersions,
  selectedJavaVersion,
} from "../../utils/minecraft/bluemapVersion";

export default defineEventHandler(async (event) => {
  const { loader, version, java, pinned } = await getValidatedQuery(
    event,
    v.parser(
      v.object({
        loader: v.picklist(["paper", "forge", "fabric", "neoforge"]),
        version: v.pipe(v.string(), v.minLength(1), v.maxLength(100)),
        java: v.picklist([
          "latest",
          "java21",
          "java17",
          "java11",
          "java8-multiarch",
        ]),
        pinned: v.optional(
          v.pipe(v.string(), v.maxLength(100), v.regex(/^[\w.+-]+$/))
        ),
      })
    )
  );
  return listBluemapVersions(
    loader,
    version,
    selectedJavaVersion(java),
    pinned
  );
});
