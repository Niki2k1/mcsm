import { unzipSync } from "fflate";
import * as v from "valibot";
import type { ModrinthProject, ModrinthVersion } from "./modrinth-api";

const MAX_MANIFEST = 5 * 1024 * 1024;
const refSchema = v.object({
  projectID: v.pipe(v.number(), v.integer(), v.minValue(1), v.safeInteger()),
  fileID: v.pipe(v.number(), v.integer(), v.minValue(1), v.safeInteger()),
});
const manifestSchema = v.object({
  manifestType: v.literal("minecraftModpack"),
  name: v.string(),
  version: v.string(),
  minecraft: v.optional(
    v.object({
      version: v.string(),
      modLoaders: v.array(
        v.object({ id: v.string(), primary: v.optional(v.boolean(), false) })
      ),
    })
  ),
  files: v.pipe(v.array(refSchema), v.maxLength(2000)),
});

export function readCurseForgePackManifest(data: Uint8Array, filename: string) {
  let bytes = data;
  if (filename.toLowerCase().endsWith(".zip")) {
    let count = 0;
    const entries = unzipSync(data, {
      filter: (file) => {
        if (file.name !== "manifest.json") return false;
        count++;
        if (
          count > 1 ||
          file.originalSize > MAX_MANIFEST ||
          (file.size > 0 && file.originalSize / file.size > 200)
        )
          throw new Error("Invalid or oversized pack manifest");
        return true;
      },
    });
    if (count !== 1 || !entries["manifest.json"])
      throw new Error("Client pack ZIP does not contain manifest.json");
    bytes = entries["manifest.json"];
  }
  if (bytes.length > MAX_MANIFEST)
    throw new Error("Pack manifest is too large");
  return v.parse(manifestSchema, JSON.parse(new TextDecoder().decode(bytes)));
}

export type CurseForgeMod = { id: number; name: string };
export type CurseForgeFile = {
  id: number;
  modId: number;
  hashes?: { value: string; algo: number }[];
};

export function classifyCurseForgePack(
  refs: v.InferOutput<typeof refSchema>[],
  mods: CurseForgeMod[],
  files: CurseForgeFile[],
  versions: Record<string, ModrinthVersion>,
  projects: ModrinthProject[]
) {
  const modById = new Map(mods.map((mod) => [mod.id, mod]));
  const fileById = new Map(files.map((file) => [file.id, file]));
  const projectById = new Map(projects.map((project) => [project.id, project]));
  return refs.map(({ projectID, fileID }) => {
    const file = fileById.get(fileID);
    const hash =
      file?.modId === projectID
        ? file.hashes?.find((item) => item.algo === 1)?.value.toLowerCase()
        : undefined;
    const project = hash
      ? projectById.get(versions[hash]?.project_id ?? "")
      : undefined;
    return {
      id: projectID,
      name: modById.get(projectID)?.name ?? `Project ${projectID}`,
      serverSide: project?.server_side ?? "unknown",
      clientOnly: project?.server_side === "unsupported",
    };
  });
}
