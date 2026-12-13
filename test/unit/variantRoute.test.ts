import { beforeAll, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { defaultCreateForm } from "../../app/composables/create-form";

vi.mock("../../server/utils/minecraft/bluemapVersion", () => ({
  resolveBluemapVersion: async (config: unknown) => config,
}));

const recreateServer = vi.fn(async () => ({
  id: "new-server",
  name: "Test",
  domain: "example.test",
}));
const event = {} as H3Event;
let handler: (event: H3Event) => Promise<unknown>;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: typeof handler) => fn);
  vi.stubGlobal("getValidatedRouterParams", async () => ({ id: "server" }));
  vi.stubGlobal("readValidatedBody", async () => ({ type: "FABRIC" }));
  vi.stubGlobal("useDocker", () => ({
    docker: {},
    getServer: async () => ({
      config: {
        ...defaultCreateForm(),
        type: "AUTO_CURSEFORGE",
        name: "Test",
        domain: "example.test",
        CF_SLUG: "pack",
        CF_FILE_ID: "123",
        CF_EXCLUDE_MODS: "456,example-mod",
        MODRINTH_PROJECTS: "chunky",
      },
      volume: "volume",
      volumeSource: "volume",
      running: false,
    }),
    ensureImage: async () => {},
  }));
  vi.stubGlobal("serverTypeSupportsJars", () => true);
  vi.stubGlobal("createBackup", async () => ({ id: 1 }));
  vi.stubGlobal("jarsDir", () => "mods");
  vi.stubGlobal("HELPER_IMAGE", "alpine:3.22");
  vi.stubGlobal("runHelper", async () => ({ exitCode: 0, output: "" }));
  vi.stubGlobal("invalidateLoaderCache", () => {});
  vi.stubGlobal("recreateServer", recreateServer);
  handler = (await import("../../server/api/server/[id]/variant.post")).default;
});

describe("variant migration", () => {
  it("clears CurseForge exclusions with the old pack settings", async () => {
    await handler(event);
    expect(recreateServer).toHaveBeenCalledWith(
      event,
      "server",
      expect.objectContaining({
        type: "FABRIC",
        CF_SLUG: null,
        CF_FILE_ID: null,
        CF_EXCLUDE_MODS: null,
        MODRINTH_PROJECTS: "chunky",
      }),
      expect.any(String),
      "variant-changed",
      undefined,
      { bluemapResolved: true }
    );
  });
});
