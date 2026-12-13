import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";

const readManifest = vi.fn();
let type = "AUTO_CURSEFORGE";
let handler: (event: H3Event) => Promise<unknown>;
const event = {} as H3Event;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: typeof handler) => fn);
  vi.stubGlobal("getValidatedRouterParams", async () => ({ id: "server" }));
  vi.stubGlobal("useDocker", () => ({
    getServer: async () => ({ config: { type } }),
  }));
  vi.stubGlobal("readDataFile", readManifest);
  vi.stubGlobal(
    "createError",
    (error: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(error.statusMessage), error)
  );
  handler = (await import("../../server/api/server/[id]/modpack-files.get"))
    .default;
});

beforeEach(() => {
  vi.clearAllMocks();
  type = "AUTO_CURSEFORGE";
});

describe("installed modpack file list", () => {
  it("returns only root-level modpack jars", async () => {
    readManifest.mockResolvedValue(
      Buffer.from(
        JSON.stringify({
          files: ["mods/pack.jar", "mods/sub/a.jar", "config/a.txt"],
        })
      )
    );
    expect(await handler(event)).toEqual({ files: ["pack.jar"] });
  });

  it("distinguishes a missing manifest from an empty manifest", async () => {
    readManifest
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(Buffer.from('{"files":[]}'));
    expect(await handler(event)).toEqual({ files: null });
    expect(await handler(event)).toEqual({ files: [] });
  });

  it("rejects other types and malformed manifests", async () => {
    type = "FABRIC";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(readManifest).not.toHaveBeenCalled();
    type = "AUTO_CURSEFORGE";
    readManifest.mockResolvedValue(Buffer.from("{}"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 500 });
    log.mockRestore();
  });
});
