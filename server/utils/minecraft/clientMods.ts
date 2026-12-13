import * as v from "valibot";
import type { ModrinthProject, ModrinthVersion } from "./modrinth-api";

const manifestSchema = v.object({
  files: v.array(v.string()),
});

/** Match only root-level mods explicitly listed in itzg's CurseForge manifest. */
export function curseForgeModNames(bytes: Buffer): Set<string> {
  const manifest: unknown = JSON.parse(bytes.toString("utf8"));
  const parsed = v.parse(manifestSchema, manifest);
  return new Set(
    parsed.files.flatMap((path) => {
      const match = /^mods\/([^/\\]+\.jar)$/i.exec(path);
      return match ? [match[1]!] : [];
    })
  );
}

export function classifyClientMods(
  hashes: Record<string, string>,
  packNames: Set<string>,
  versions: Record<string, ModrinthVersion>,
  projects: ModrinthProject[]
) {
  const byId = new Map(projects.map((project) => [project.id, project]));
  return Object.entries(hashes)
    .filter(([name]) => packNames.has(name))
    .map(([name, hash]) => {
      const projectId = versions[hash]?.project_id;
      const project = projectId ? byId.get(projectId) : undefined;
      return {
        name,
        project: project?.title ?? null,
        clientOnly: project?.server_side === "unsupported",
        serverSide: project?.server_side ?? "unknown",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
