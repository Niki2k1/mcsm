import { afterEach, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { zipSync } from "fflate";
import { defaultCreateForm } from "../../app/composables/create-form";
import { serverConfigSchema } from "../../server/schema/server.schema";
import { jarSupportsJava } from "../../server/utils/minecraft/javaCompatibility";

const mocks = vi.hoisted(() => ({
  findCompatibleVersions: vi.fn(),
  downloadVersionJar: vi.fn(),
}));
vi.mock("../../server/utils/minecraft/modrinth-api", () => ({
  ...mocks,
  modrinthLoader: (type: string) => (type === "FORGE" ? "forge" : null),
}));
vi.mock(
  "#shared/utils/voiceChat",
  () => import("../../shared/utils/voiceChat")
);

import {
  listBluemapVersions,
  resolveBluemapVersion,
} from "../../server/utils/minecraft/bluemapVersion";
import { buildServerSpec } from "../../server/utils/serverSpec";
import { removeModrinthProject } from "../../shared/utils/modrinthProjects";

function classFile(major: number, minor = 0) {
  return Uint8Array.from([
    0xca,
    0xfe,
    0xba,
    0xbe,
    minor >> 8,
    minor & 255,
    major >> 8,
    major & 255,
  ]);
}
function jar(entries: Record<string, Uint8Array>) {
  return zipSync(entries);
}
function config(overrides: Record<string, unknown> = {}) {
  return v.parse(serverConfigSchema, {
    ...defaultCreateForm(),
    type: "FORGE",
    name: "test",
    domain: "example.com",
    VERSION: { label: "1.20.1", value: "1.20.1" },
    JAVA_VERSION: "java17",
    BLUEMAP: true,
    MODRINTH_PROJECTS: "chunky,bluemap,distanthorizons",
    ...overrides,
  });
}
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe("BlueMap Java compatibility", () => {
  it("checks base, nested and applicable multi-release classes", async () => {
    const java17 = classFile(61);
    const java21 = classFile(65);
    expect(await jarSupportsJava(jar({ "Mod.class": java17 }), 17)).toBe(true);
    expect(await jarSupportsJava(jar({ "Mod.class": java21 }), 17)).toBe(false);
    expect(await jarSupportsJava(jar({ "Mod.class": java21 }), 21)).toBe(true);
    expect(
      await jarSupportsJava(
        jar({ "Mod.class": java17, "META-INF/versions/21/Mod.class": java21 }),
        17
      )
    ).toBe(true);
    expect(
      await jarSupportsJava(
        jar({
          "Mod.class": java17,
          "lib/dependency.jar": jar({ "Dep.class": java21 }),
        }),
        17
      )
    ).toBe(false);
    expect(
      await jarSupportsJava(jar({ "Preview.class": classFile(61, 0xffff) }), 17)
    ).toBe(false);
  });

  it("pins and persists a Java 17-compatible build rather than newer Java 21 BlueMap", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ docker: {}, rcon: {} }));
    vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
    vi.stubGlobal("serverTypeSupportsBluemap", () => true);
    vi.stubGlobal("BLUEMAP_SLUG", "bluemap");
    mocks.findCompatibleVersions.mockResolvedValue([
      { id: "new", version_number: "5.12-mc1.20-6-forge" },
      { id: "old", version_number: "5.3-forge-1.20" },
    ]);
    mocks.downloadVersionJar.mockImplementation(async (version) => ({
      data: jar({ "BlueMap.class": classFile(version.id === "new" ? 65 : 61) }),
    }));
    const spec = await buildServerSpec(config());
    expect(spec.env.MODRINTH_PROJECTS).toBe(
      "chunky,bluemap:5.3-forge-1.20,distanthorizons"
    );
    expect(JSON.parse(spec.labels["mcsm.config"]!).MODRINTH_PROJECTS).toBe(
      spec.env.MODRINTH_PROJECTS
    );
  });

  it("rejects an explicitly pinned incompatible version", async () => {
    vi.stubGlobal(
      "createError",
      (error: { statusMessage: string }) => new Error(error.statusMessage)
    );
    mocks.findCompatibleVersions.mockResolvedValue([
      { id: "new", version_number: "5.12-mc1.20-6-forge" },
    ]);
    mocks.downloadVersionJar.mockResolvedValue({
      data: jar({ "Mod.class": classFile(65) }),
    });
    await expect(
      resolveBluemapVersion(
        config({ MODRINTH_PROJECTS: "bluemap:5.12-mc1.20-6-forge" })
      )
    ).rejects.toThrow("Java 17");
  });

  it("chooses the newest compatible build for Java 21, including manually entered BlueMap", async () => {
    mocks.findCompatibleVersions.mockResolvedValue([
      { id: "new", version_number: "5.12-mc1.20-6-forge" },
      { id: "old", version_number: "5.3-forge-1.20" },
    ]);
    mocks.downloadVersionJar.mockResolvedValue({
      data: jar({ "Mod.class": classFile(65) }),
    });
    const data = await resolveBluemapVersion(
      config({
        BLUEMAP: false,
        JAVA_VERSION: "java21",
        MODRINTH_PROJECTS: "chunky,bluemap",
      })
    );
    expect(data.MODRINTH_PROJECTS).toBe("chunky,bluemap:5.12-mc1.20-6-forge");
  });

  it("lists only Java-compatible builds in newest-first order with Minecraft versions", async () => {
    mocks.findCompatibleVersions.mockResolvedValue([
      {
        id: "list-new",
        version_number: "5.12-forge",
        game_versions: ["1.20.1"],
      },
      {
        id: "list-old",
        version_number: "5.3-forge",
        game_versions: ["1.20.1", "1.20.2"],
      },
    ]);
    mocks.downloadVersionJar.mockImplementation(async (version) => ({
      data: jar({
        "Mod.class": classFile(version.id === "list-new" ? 65 : 61),
      }),
    }));
    expect(await listBluemapVersions("forge", "1.20.1", 17)).toEqual({
      versions: [
        {
          id: "list-old",
          version: "5.3-forge",
          gameVersions: ["1.20.1", "1.20.2"],
        },
      ],
      truncated: false,
    });
    expect(
      (await listBluemapVersions("forge", "1.20.1", 21)).versions.map(
        (item) => item.version
      )
    ).toEqual(["5.12-forge", "5.3-forge"]);
  });

  it("validates a CurseForge pin using the chosen pack loader and game version", async () => {
    mocks.findCompatibleVersions.mockResolvedValue([
      { id: "pack-version", version_number: "5.3-forge-1.20" },
    ]);
    mocks.downloadVersionJar.mockResolvedValue({
      data: jar({ "Mod.class": classFile(61) }),
    });

    await resolveBluemapVersion(
      config({
        type: "AUTO_CURSEFORGE",
        VERSION: null,
        BLUEMAP_LOADER: "forge",
        BLUEMAP_GAME_VERSION: "1.20.1",
        MODRINTH_PROJECTS: "bluemap:5.3-forge-1.20",
      })
    );
    expect(mocks.findCompatibleVersions).toHaveBeenCalledWith(
      "bluemap",
      "forge",
      "1.20.1"
    );
  });

  it("preserves a compatible pinned build outside the newest 20", async () => {
    mocks.findCompatibleVersions.mockResolvedValue(
      Array.from({ length: 22 }, (_, index) => ({
        id: `pinned-test-${index}`,
        version_number: `release-${index}`,
        game_versions: ["1.20.1"],
      }))
    );
    mocks.downloadVersionJar.mockResolvedValue({
      data: jar({ "Mod.class": classFile(61) }),
    });
    const result = await listBluemapVersions(
      "forge",
      "1.20.1",
      17,
      "release-21"
    );
    expect(result.truncated).toBe(true);
    expect(result.versions).toHaveLength(21);
    expect(result.versions.at(-1)?.version).toBe("release-21");
  });

  it("passes creation exclusions to the CurseForge container", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ docker: {}, rcon: {} }));
    vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
    const spec = await buildServerSpec(
      config({
        type: "AUTO_CURSEFORGE",
        VERSION: null,
        BLUEMAP: false,
        MODRINTH_PROJECTS: null,
        CF_EXCLUDE_MODS: "12345,example-mod",
      })
    );
    expect(spec.env.CF_EXCLUDE_MODS).toBe("12345,example-mod");
    expect(JSON.parse(spec.labels["mcsm.config"]!).CF_EXCLUDE_MODS).toBe(
      spec.env.CF_EXCLUDE_MODS
    );
  });
  it("requires a pin if the modpack loader or Minecraft version is unknown", async () => {
    vi.stubGlobal(
      "createError",
      (error: { statusMessage: string }) => new Error(error.statusMessage)
    );
    await expect(
      resolveBluemapVersion(
        config({
          type: "AUTO_CURSEFORGE",
          VERSION: null,
          MODRINTH_PROJECTS: "bluemap",
        })
      )
    ).rejects.toThrow("exact BlueMap version");
  });

  it.each(["bluemap:", "bluemap:5.3:extra", "bluemap:5.3,bluemap:5.12"])(
    "rejects malformed or duplicate BlueMap entries: %s",
    async (projects) => {
      vi.stubGlobal(
        "createError",
        (error: { statusMessage: string }) => new Error(error.statusMessage)
      );
      await expect(
        resolveBluemapVersion(
          config({
            type: "AUTO_CURSEFORGE",
            VERSION: null,
            MODRINTH_PROJECTS: projects,
          })
        )
      ).rejects.toThrow("Specify BlueMap only once");
    }
  );

  it("rejects release channels and reports when no compatible build exists", async () => {
    vi.stubGlobal(
      "createError",
      (error: { statusMessage: string }) => new Error(error.statusMessage)
    );
    await expect(
      resolveBluemapVersion(config({ MODRINTH_PROJECTS: "bluemap:latest" }))
    ).rejects.toThrow("not a release channel");
    mocks.findCompatibleVersions.mockResolvedValue([]);
    await expect(resolveBluemapVersion(config())).rejects.toThrow(
      "No compatible BlueMap build found"
    );
  });

  it("passes an explicitly empty project list to itzg for cleanup", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ docker: {}, rcon: {} }));
    vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
    const spec = await buildServerSpec(
      config({ BLUEMAP: false, MODRINTH_PROJECTS: "" })
    );
    expect(spec.env.MODRINTH_PROJECTS).toBe("");
  });

  it("uses a pre-resolved pin without a second Modrinth request", async () => {
    vi.stubGlobal("useRuntimeConfig", () => ({ docker: {}, rcon: {} }));
    vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
    vi.stubGlobal("serverTypeSupportsBluemap", () => true);
    vi.stubGlobal("BLUEMAP_SLUG", "bluemap");
    const spec = await buildServerSpec(
      config({ MODRINTH_PROJECTS: "bluemap:5.3-forge-1.20" }),
      undefined,
      { bluemapResolved: true }
    );
    expect(spec.env.MODRINTH_PROJECTS).toBe("bluemap:5.3-forge-1.20");
    expect(mocks.findCompatibleVersions).not.toHaveBeenCalled();
  });

  it("retains explicit modpack versions when the loader is unknown", async () => {
    const data = config({
      type: "AUTO_CURSEFORGE",
      VERSION: null,
      MODRINTH_PROJECTS: "bluemap:5.3-forge-1.20",
    });
    expect(await resolveBluemapVersion(data)).toBe(data);
    expect(mocks.findCompatibleVersions).not.toHaveBeenCalled();
  });

  it("removes a managed project without disturbing others", () => {
    expect(
      removeModrinthProject(
        "chunky,BlueMap:5.3-forge-1.20,distanthorizons",
        "bluemap"
      )
    ).toBe("chunky,distanthorizons");
  });
});
