import { parseModrinthProjects } from "./modrinthProjects";

export type ModSettings = {
  projects: string;
  exclusions: string;
};

type ModSettingsConfig = {
  type?: string | null;
  MODRINTH_PROJECTS?: string | null;
  CF_EXCLUDE_MODS?: string | null;
};

export function readModSettings(
  config: ModSettingsConfig | null | undefined
): ModSettings {
  return {
    projects: config?.MODRINTH_PROJECTS ?? "",
    exclusions: config?.CF_EXCLUDE_MODS ?? "",
  };
}

export function modSettingsConflict(
  config: ModSettingsConfig,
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

export function applyModSettings<T extends ModSettingsConfig>(
  config: T,
  original: ModSettings,
  draft: ModSettings
): T {
  if (modSettingsConflict(config, original, draft))
    throw new Error("Mod installation settings changed elsewhere");
  return {
    ...config,
    ...(draft.projects !== original.projects
      ? { MODRINTH_PROJECTS: draft.projects }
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
