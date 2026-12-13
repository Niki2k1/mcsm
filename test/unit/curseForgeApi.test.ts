import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  downloadCurseForgePack,
  resolveCurseForgePack,
} from "../../server/utils/minecraft/curseForgeApi";

const apiFetch = vi.fn();
const download = vi.fn();
const file = {
  id: 45,
  modId: 10,
  fileName: "pack.zip",
  downloadUrl: "https://edge.forgecdn.net/files/pack.zip",
};

beforeAll(() => {
  vi.stubGlobal(
    "createError",
    (error: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(error.statusMessage), error)
  );
  vi.stubGlobal("$fetch", apiFetch);
  vi.stubGlobal("fetch", download);
});

beforeEach(() => {
  vi.resetAllMocks();
  apiFetch.mockImplementation(async (url: string) => {
    if (url.endsWith("/categories"))
      return { data: [{ id: 4471, slug: "modpacks" }] };
    if (url.endsWith("/mods/search"))
      return { data: [{ id: 10, slug: "pack" }] };
    if (url.endsWith("/mods/10/files/45")) return { data: file };
    throw new Error(`Unexpected API request: ${url}`);
  });
});

describe("CurseForge pack resolution", () => {
  it("rejects a selected server pack", async () => {
    apiFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/categories"))
        return { data: [{ id: 4471, slug: "modpacks" }] };
      if (url.endsWith("/mods/search"))
        return { data: [{ id: 10, slug: "pack" }] };
      return { data: { ...file, isServerPack: true } };
    });
    await expect(
      resolveCurseForgePack("key", "pack", 45)
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects a file belonging to a different project", async () => {
    apiFetch.mockImplementation(async (url: string) => {
      if (url.endsWith("/categories"))
        return { data: [{ id: 4471, slug: "modpacks" }] };
      if (url.endsWith("/mods/search"))
        return { data: [{ id: 10, slug: "pack" }] };
      return { data: { ...file, modId: 11 } };
    });
    await expect(
      resolveCurseForgePack("key", "pack", 45)
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects ambiguous slug results rather than choosing a different pack", async () => {
    apiFetch.mockImplementation(async (url: string) =>
      url.endsWith("/categories")
        ? { data: [{ id: 4471, slug: "modpacks" }] }
        : {
            data: [
              { id: 10, slug: "pack" },
              { id: 11, slug: "other" },
            ],
          }
    );
    await expect(resolveCurseForgePack("key", "pack")).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe("CurseForge client pack download", () => {
  it("offers manual upload when distribution is disabled", async () => {
    await expect(
      downloadCurseForgePack(null, "test-key")
    ).rejects.toMatchObject({
      statusCode: 409,
      statusMessage: expect.stringContaining("Upload"),
    });
    expect(download).not.toHaveBeenCalled();
  });

  it.each([
    "http://edge.forgecdn.net/files/pack.zip",
    "https://edge.forgecdn.net.example.com/files/pack.zip",
    "https://user@edge.forgecdn.net/files/pack.zip",
    "https://edge.forgecdn.net:8443/files/pack.zip",
    "http://127.0.0.1/",
  ])("rejects an untrusted URL before making a request: %s", async (url) => {
    await expect(downloadCurseForgePack(url, "test-key")).rejects.toMatchObject(
      {
        statusCode: 502,
      }
    );
    expect(download).not.toHaveBeenCalled();
  });

  it("validates redirect targets before following them", async () => {
    download.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/" },
      })
    );
    await expect(
      downloadCurseForgePack(file.downloadUrl, "test-key")
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("reports rejected download credentials without exposing the key", async () => {
    download.mockResolvedValue(new Response(null, { status: 401 }));
    await expect(
      downloadCurseForgePack(file.downloadUrl, "test-key")
    ).rejects.toMatchObject({
      statusCode: 502,
      statusMessage: expect.stringContaining("API key"),
    });
  });

  it("follows a trusted redirect without forwarding credentials", async () => {
    download
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location: "https://mediafilez.forgecdn.net/files/pack.zip",
          },
        })
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));
    expect(await downloadCurseForgePack(file.downloadUrl, "test-key")).toEqual(
      Buffer.from([1, 2, 3])
    );
    expect(download).toHaveBeenCalledTimes(2);
    expect(download.mock.calls[0]?.[1].headers).toEqual({
      "x-api-key": "test-key",
    });
    expect(download.mock.calls[1]?.[1].headers).toEqual({});
  });

  it("rejects oversized content-length and streamed responses", async () => {
    download.mockResolvedValueOnce(
      new Response(new Uint8Array([0]), {
        headers: { "content-length": String(101 * 1024 * 1024) },
      })
    );
    await expect(
      downloadCurseForgePack(file.downloadUrl, "test-key")
    ).rejects.toMatchObject({ statusCode: 413 });

    const chunk = new Uint8Array(1024 * 1024);
    let count = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (count++ < 101) controller.enqueue(chunk);
        else controller.close();
      },
    });
    download.mockResolvedValueOnce(new Response(body));
    await expect(
      downloadCurseForgePack(file.downloadUrl, "test-key")
    ).rejects.toMatchObject({ statusCode: 413 });
  });
});
