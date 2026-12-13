import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { zipSync, strToU8 } from "fflate";

const mocks = vi.hoisted(() => ({
  identifyHashes: vi.fn(),
  getProjects: vi.fn(),
}));
vi.mock("../../server/utils/minecraft/modrinth-api", () => mocks);

const manifest = {
  manifestType: "minecraftModpack",
  name: "Pack",
  version: "1",
  minecraft: {
    version: "1.20.1",
    modLoaders: [{ id: "forge-47.4.10", primary: true }],
  },
  files: [{ projectID: 1, fileID: 11 }],
};
let handler: (event: H3Event) => Promise<unknown>;
const event = {} as H3Event;
const apiFetch = vi.fn();
const download = vi.fn();
let apiKey = "test-key";
let formData: { name: string; filename?: string; data: Buffer }[];

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: typeof handler) => fn);
  vi.stubGlobal("readMultipartFormData", async () => formData);
  vi.stubGlobal(
    "createError",
    (error: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(error.statusMessage), error)
  );
  vi.stubGlobal("useSecrets", () => ({
    getAll: async () => ({ CURSEFORGE_API_KEY: apiKey }),
  }));
  vi.stubGlobal("$fetch", apiFetch);
  vi.stubGlobal("fetch", download);
  handler = (await import("../../server/api/admin/curseforge-pack-scan.post"))
    .default;
});

beforeEach(() => {
  vi.clearAllMocks();
  apiKey = "test-key";
  formData = [
    {
      name: "manifest",
      filename: "manifest.json",
      data: Buffer.from(JSON.stringify(manifest)),
    },
  ];
  const packFile = {
    id: 45,
    modId: 10,
    fileName: "pack.zip",
    isServerPack: null,
    downloadUrl: "https://edge.forgecdn.net/files/pack.zip",
  };
  apiFetch.mockImplementation(async (url: string) => {
    if (url.endsWith("/categories"))
      return { data: [{ id: 4471, slug: "modpacks" }] };
    if (url.endsWith("/mods/search"))
      return { data: [{ id: 10, slug: "pack" }] };
    if (url.endsWith("/mods/10/files"))
      return { data: [{ ...packFile, id: 44, isServerPack: true }, packFile] };
    if (url.endsWith("/mods/10/files/45")) return { data: packFile };
    if (url.endsWith("/mods")) return { data: [{ id: 1, name: "Client mod" }] };
    if (url.endsWith("/mods/files"))
      return {
        data: [{ id: 11, modId: 1, hashes: [{ algo: 1, value: "abcd" }] }],
      };
    throw new Error(`Unexpected API request: ${url}`);
  });
  download.mockResolvedValue(
    new Response(
      Uint8Array.from(
        zipSync({
          "manifest.json": strToU8(JSON.stringify(manifest)),
        })
      )
    )
  );
  mocks.identifyHashes.mockResolvedValue({ abcd: { project_id: "project" } });
  mocks.getProjects.mockResolvedValue([
    { id: "project", server_side: "unsupported" },
  ]);
});

describe("CurseForge creation scan API", () => {
  it("uses CurseForge hashes and returns reviewable suggestions", async () => {
    expect(await handler(event)).toEqual({
      name: "Pack",
      version: "1",
      source: null,
      minecraftVersion: "1.20.1",
      loader: "forge",
      mods: [
        {
          id: 1,
          name: "Client mod",
          serverSide: "unsupported",
          clientOnly: true,
        },
      ],
    });
    expect(mocks.identifyHashes).toHaveBeenCalledWith(["abcd"]);
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(download).not.toHaveBeenCalled();
  });

  it("reports missing API keys without sending requests", async () => {
    apiKey = "";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("resolves and downloads the latest client file for the selected slug", async () => {
    formData = [{ name: "slug", data: Buffer.from("pack") }];
    const result = await handler(event);
    expect(result).toMatchObject({
      source: {
        slug: "pack",
        fileId: 45,
        fileName: "pack.zip",
        unpinned: true,
      },
      mods: [{ id: 1, clientOnly: true }],
    });
    expect(apiFetch).toHaveBeenCalledWith(
      expect.stringContaining("/mods/search"),
      expect.objectContaining({
        query: { gameId: "432", classId: "4471", slug: "pack" },
      })
    );
    expect(download).toHaveBeenCalledWith(
      new URL("https://edge.forgecdn.net/files/pack.zip"),
      expect.objectContaining({ headers: { "x-api-key": "test-key" } })
    );
  });

  it("resolves an explicitly selected file without using the latest list", async () => {
    formData = [
      { name: "slug", data: Buffer.from("pack") },
      { name: "fileId", data: Buffer.from("45") },
    ];
    expect(await handler(event)).toMatchObject({
      source: { fileId: 45, unpinned: false },
    });
    expect(apiFetch).toHaveBeenCalledWith(
      expect.stringContaining("/mods/10/files/45"),
      expect.anything()
    );
    expect(apiFetch).not.toHaveBeenCalledWith(
      expect.stringMatching(/\/mods\/10\/files$/),
      expect.anything()
    );
  });

  it("rejects invalid file IDs before making requests", async () => {
    formData = [
      { name: "slug", data: Buffer.from("pack") },
      { name: "fileId", data: Buffer.from("1e2") },
    ];
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
