import type { CreateForm } from "../composables/create-form";
import { parseModrinthProjects } from "../../shared/utils/modrinthProjects";

export type ModSettings = {
  projects: string;
  exclusions: string;
};

export function updateModSettingsList(
  value: string,
  input: string,
  kind: "projects" | "exclusions",
  editIndex: number | null = null
) {
  const entries = parseModrinthProjects(value);
  const additions = parseModrinthProjects(input);
  if (!additions.length) throw new Error("Enter a project slug or ID.");
  if (
    editIndex !== null &&
    (editIndex < 0 || editIndex >= entries.length || additions.length !== 1)
  )
    throw new Error("Edit one existing entry at a time.");
  const key = (entry: string) =>
    (kind === "projects" ? entry.split(":")[0]! : entry).toLowerCase();
  const seen = new Set(
    entries.filter((_, index) => index !== editIndex).map(key)
  );
  for (const entry of additions) {
    if (!key(entry) || (kind === "projects" && entry.endsWith(":")))
      throw new Error("Enter a project slug or ID and an optional version.");
    if (seen.has(key(entry)))
      throw new Error(`"${entry}" is already in this list.`);
    seen.add(key(entry));
  }
  if (editIndex === null) entries.push(...additions);
  else entries.splice(editIndex, 1, additions[0]!);
  const result = entries.join(",");
  if (kind === "exclusions" && result.length > 8192)
    throw new Error("Exclusions exceed the 8192 character limit.");
  return result;
}

export function readModSettings(
  config: CreateForm | null | undefined
): ModSettings {
  return {
    projects: config?.MODRINTH_PROJECTS ?? "",
    exclusions: config?.CF_EXCLUDE_MODS ?? "",
  };
}

export function modSettingsConflict(
  config: CreateForm,
  original: ModSettings,
  draft: ModSettings
) {
  const current = readModSettings(config);
  const conflicts = (key: keyof ModSettings) =>
    draft[key] !== original[key] &&
    current[key] !== original[key] &&
    current[key] !== draft[key];
  return (
    conflicts("projects") ||
    (config.type === "AUTO_CURSEFORGE" && conflicts("exclusions"))
  );
}

export function applyModSettings(
  config: CreateForm,
  original: ModSettings,
  draft: ModSettings
): CreateForm {
  if (modSettingsConflict(config, original, draft))
    throw new Error("Mod installation settings changed elsewhere");
  return {
    ...config,
    ...(draft.projects !== original.projects
      ? { MODRINTH_PROJECTS: draft.projects || null }
      : {}),
    ...(config.type === "AUTO_CURSEFORGE" &&
    draft.exclusions !== original.exclusions
      ? {
          CF_EXCLUDE_MODS:
            parseModrinthProjects(draft.exclusions).join(",") || null,
        }
      : {}),
  };
}
