import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";

const request = vi.hoisted(() => vi.fn());
vi.mock("../../server/utils/minecraft/curseForgeApi", () => ({
  curseForgeRequest: request,
}));

let handler: (event: H3Event) => Promise<unknown>;
let body: unknown;
let type: string;
let apiKey: string;
let legacyKey: string | null;
const event = {} as H3Event;

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: typeof handler) => fn);
  vi.stubGlobal("getValidatedRouterParams", async () => ({ id: "server" }));
  vi.stubGlobal(
    "readValidatedBody",
    async (_event: H3Event, validate: (input: unknown) => unknown) =>
      validate(body)
  );
  vi.stubGlobal("useDocker", () => ({
    getServer: async () => ({ config: { type, CF_API_KEY: legacyKey } }),
  }));
  vi.stubGlobal("useSecrets", () => ({
    getAll: async () => ({ CURSEFORGE_API_KEY: apiKey }),
  }));
  vi.stubGlobal(
    "createError",
    (error: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(error.statusMessage), error)
  );
  handler = (
    await import("../../server/api/server/[id]/curseforge-mod-names.post")
  ).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  body = { ids: [123, 456] };
  type = "AUTO_CURSEFORGE";
  apiKey = "test-key";
  legacyKey = null;
  request.mockResolvedValue({
    data: [
      { id: 123, name: "Example mod" },
      { id: 999, name: "Unrequested mod" },
    ],
  });
});

describe("CurseForge exclusion names", () => {
  it("returns requested names and leaves missing IDs unresolved", async () => {
    expect(await handler(event)).toEqual({ names: { "123": "Example mod" } });
    expect(request).toHaveBeenCalledWith("test-key", "/mods", {
      body: { modIds: [123, 456] },
    });
  });

  it("deduplicates and batches IDs, supporting a legacy server key", async () => {
    apiKey = "";
    legacyKey = "legacy";
    body = { ids: [...Array.from({ length: 51 }, (_, index) => index + 1), 1] };
    request.mockResolvedValue({ data: [] });
    await handler(event);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[2].body.modIds).toHaveLength(50);
    expect(request.mock.calls[1]).toEqual([
      "legacy",
      "/mods",
      { body: { modIds: [51] } },
    ]);
  });

  it("rejects invalid IDs, other server types, and missing keys", async () => {
    body = { ids: [0] };
    await expect(handler(event)).rejects.toThrow();
    body = { ids: [123] };
    type = "FABRIC";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    type = "AUTO_CURSEFORGE";
    apiKey = "";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(request).not.toHaveBeenCalled();
  });

  it("reports invalid upstream metadata", async () => {
    request.mockResolvedValue({ data: [{ id: 123 }] });
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 502 });
  });
});
