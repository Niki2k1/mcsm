import { beforeAll, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { defaultCreateForm } from "../../app/composables/create-form";
import { serverConfigSchema } from "../../server/schema/server.schema";

vi.mock("../../server/utils/minecraft/bluemapVersion", () => ({
  resolveBluemapVersion: async (config: unknown) => config,
}));
vi.mock(
  "#shared/utils/voiceChat",
  () => import("../../shared/utils/voiceChat")
);

const config = v.parse(serverConfigSchema, {
  ...defaultCreateForm(),
  type: "FABRIC",
  name: "Test",
  domain: "example.test",
  MODRINTH_PROJECTS: "chunky",
});
let release!: () => void;
const bothReady = new Promise<void>((resolve) => {
  release = resolve;
});
let removals = 0;
let exists = true;
const removeServer = vi.fn(async (_id: string) => {
  if (++removals === 2) release();
  await bothReady;
  if (!exists) throw Object.assign(new Error("not found"), { statusCode: 404 });
  exists = false;
});
const provisionServer = vi.fn(async () => ({
  id: "new-container",
  name: "mc-test",
}));

beforeAll(() => {
  vi.stubGlobal("useDocker", () => ({
    getServer: async () => ({
      id: "mc-test",
      containerId: "old-container-id",
      containerName: "mc-test",
      volume: "world",
      volumeSource: "world",
      config,
    }),
    removeServer,
    provisionServer,
  }));
  vi.stubGlobal("useRuntimeConfig", () => ({}));
  vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
  vi.stubGlobal("recordActivity", async () => {});
  vi.stubGlobal(
    "createError",
    (error: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(error.statusMessage), error)
  );
});

describe("server recreation concurrency", () => {
  it("cannot remove a newly recreated container through its reused name", async () => {
    const { recreateServer } = await import("../../server/utils/serverSpec");
    const results = await Promise.allSettled([
      recreateServer(undefined, "mc-test", config, "first"),
      recreateServer(undefined, "mc-test", config, "second"),
    ]);

    expect(removeServer).toHaveBeenCalledTimes(2);
    expect(removeServer).toHaveBeenCalledWith("old-container-id", {
      removeVolume: false,
    });
    expect(provisionServer).toHaveBeenCalledTimes(1);
    expect(
      results.filter((result) => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected")
    ).toMatchObject({
      reason: { statusCode: 409 },
    });
  });
});
