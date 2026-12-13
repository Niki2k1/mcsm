import type { CreateForm } from "../composables/create-form";

export type ModSettings = {
  projects: string;
  exclusions: string;
};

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
      ? { CF_EXCLUDE_MODS: draft.exclusions || null }
      : {}),
  };
}
