import { describe, expect, it } from "vitest";
import { defaultCreateForm } from "../../app/composables/create-form";
import {
  applyModSettings,
  modSettingsConflict,
  readModSettings,
  updateModSettingsList,
} from "../../app/utils/modSettings";

describe("mod installation settings", () => {
  it("saves both edited fields while preserving unrelated current configuration", () => {
    const config = {
      ...defaultCreateForm(),
      type: "AUTO_CURSEFORGE",
      MODRINTH_PROJECTS: "chunky",
      CF_EXCLUDE_MODS: "123",
      memory: "8GB",
    };
    const original = readModSettings(config);
    const result = applyModSettings(config, original, {
      projects: "chunky,bluemap:5.3",
      exclusions: "123,456",
    });

    expect(result).toMatchObject({
      MODRINTH_PROJECTS: "chunky,bluemap:5.3",
      CF_EXCLUDE_MODS: "123,456",
      memory: "8GB",
    });
    expect(config.MODRINTH_PROJECTS).toBe("chunky");
  });

  it("keeps an externally changed untouched field and supports clearing a list", () => {
    const original = { projects: "chunky", exclusions: "123" };
    const current = {
      ...defaultCreateForm(),
      type: "AUTO_CURSEFORGE",
      MODRINTH_PROJECTS: "chunky",
      CF_EXCLUDE_MODS: "123,456",
    };
    const draft = { projects: "", exclusions: "123" };
    expect(modSettingsConflict(current, original, draft)).toBe(false);
    expect(applyModSettings(current, original, draft)).toMatchObject({
      MODRINTH_PROJECTS: null,
      CF_EXCLUDE_MODS: "123,456",
    });
  });

  it("rejects conflicting edits but accepts the same externally saved value", () => {
    const original = { projects: "chunky", exclusions: "" };
    const current = { ...defaultCreateForm(), MODRINTH_PROJECTS: "lithium" };
    const draft = { projects: "bluemap", exclusions: "" };
    expect(modSettingsConflict(current, original, draft)).toBe(true);
    expect(() => applyModSettings(current, original, draft)).toThrow(
      "changed elsewhere"
    );
    expect(
      modSettingsConflict(current, original, { ...draft, projects: "lithium" })
    ).toBe(false);
  });

  it("does not apply hidden CurseForge exclusions to another server type", () => {
    const config = {
      ...defaultCreateForm(),
      type: "FABRIC",
      CF_EXCLUDE_MODS: "123",
    };
    expect(
      applyModSettings(
        config,
        { projects: "", exclusions: "123" },
        { projects: "", exclusions: "456" }
      ).CF_EXCLUDE_MODS
    ).toBe("123");
  });

  it("serializes advanced exclusion edits as comma-separated project IDs", () => {
    const config = { ...defaultCreateForm(), type: "AUTO_CURSEFORGE" };
    const result = applyModSettings(
      config,
      { projects: "", exclusions: "" },
      { projects: "", exclusions: "123\n 456, sodium" }
    );
    expect(result.CF_EXCLUDE_MODS).toBe("123,456,sodium");
  });
});

describe("editable mod lists", () => {
  it("adds multiple entries and edits a pinned project without affecting others", () => {
    const added = updateModSettingsList(
      "chunky",
      "fabric-api, bluemap:5.3",
      "projects"
    );
    expect(added).toBe("chunky,fabric-api,bluemap:5.3");
    expect(updateModSettingsList(added, "bluemap:6.0", "projects", 2)).toBe(
      "chunky,fabric-api,bluemap:6.0"
    );
  });

  it("rejects duplicate projects, including differently pinned versions", () => {
    expect(() =>
      updateModSettingsList("bluemap:5.3", "BlueMap:6.0", "projects")
    ).toThrow("already");
    expect(() =>
      updateModSettingsList("chunky", "fabric-api FABRIC-API", "projects")
    ).toThrow("already");
  });

  it("rejects invalid edits and oversized exclusions", () => {
    expect(() => updateModSettingsList("a,b", "c,d", "projects", 0)).toThrow(
      "one existing"
    );
    expect(() => updateModSettingsList("a", "project:", "projects")).toThrow(
      "optional version"
    );
    expect(() =>
      updateModSettingsList("", "a".repeat(8193), "exclusions")
    ).toThrow("8192");
  });
});
