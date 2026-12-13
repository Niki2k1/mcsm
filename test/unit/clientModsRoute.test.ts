import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";

const readManifest = vi.fn();
const runHelper = vi.fn();
const recordActivity = vi.fn();
let body: { names: string[]; action: "disable" | "enable" };
let handler: (event: H3Event) => Promise<unknown>;
const event = {} as H3Event;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: typeof handler) => fn);
  vi.stubGlobal("getValidatedRouterParams", async () => ({ id: "server" }));
  vi.stubGlobal("readValidatedBody", async () => body);
  vi.stubGlobal(
    "createError",
    (error: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(error.statusMessage), error)
  );
  vi.stubGlobal("useDocker", () => ({
    docker: {
      getContainer: () => ({ inspect: async () => ({ Image: "image-id" }) }),
    },
    getServer: async () => ({
      config: { type: "AUTO_CURSEFORGE" },
      volumeSource: "volume",
      volume: "volume",
    }),
    ensureImage: async () => {},
  }));
  vi.stubGlobal("readDataFile", readManifest);
  vi.stubGlobal("runHelper", runHelper);
  vi.stubGlobal("recordActivity", recordActivity);
  vi.stubGlobal("HELPER_IMAGE", "alpine:3.22");
  handler = (
    await import("../../server/api/server/[id]/modrinth/client-mods.post")
  ).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  body = { names: ["pack.jar"], action: "disable" };
  readManifest.mockResolvedValue(
    Buffer.from(JSON.stringify({ files: ["mods/pack.jar"] }))
  );
  runHelper.mockResolvedValue({ exitCode: 0, output: "" });
});

describe("modpack mod state changes", () => {
  it("only disables files in the manifest and checks the actual image", async () => {
    body.names = ["extra.jar"];
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(runHelper).not.toHaveBeenCalled();

    body.names = ["pack.jar"];
    await handler(event);
    expect(runHelper).toHaveBeenCalledTimes(2);
    expect(runHelper.mock.calls[0]?.[3]).toMatchObject({ image: "image-id" });
    expect(recordActivity).toHaveBeenCalledWith(
      "volume",
      "modpack-mods-changed",
      expect.stringContaining("pack.jar")
    );
  });

  it("rejects images without disabled-file support before changing anything", async () => {
    runHelper.mockResolvedValueOnce({ exitCode: 1, output: "" });
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(runHelper).toHaveBeenCalledTimes(1);
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("allows restoration after a pack update or manifest removal", async () => {
    body.action = "enable";
    await handler(event);
    expect(readManifest).not.toHaveBeenCalled();
    expect(runHelper).toHaveBeenCalledTimes(1);
    expect(runHelper.mock.calls[0]?.[1]).toEqual(
      expect.arrayContaining(["enable", "pack.jar"])
    );
  });
});
