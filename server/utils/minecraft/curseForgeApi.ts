import * as v from "valibot";

const API = "https://api.curseforge.com/v1";
const DOWNLOAD_HOSTS = new Set([
  "edge.forgecdn.net",
  "media.forgecdn.net",
  "mediafilez.forgecdn.net",
]);
const MAX_PACK_BYTES = 100 * 1024 * 1024;
const id = v.pipe(v.number(), v.integer(), v.safeInteger(), v.minValue(1));
const packFile = v.object({
  id,
  modId: id,
  fileName: v.string(),
  isServerPack: v.nullish(v.boolean(), false),
  downloadUrl: v.nullish(v.string(), null),
});

export async function curseForgeRequest<T>(
  key: string,
  path: string,
  options: {
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {}
): Promise<T> {
  try {
    return await $fetch<T>(`${API}${path}`, {
      method: options.body ? "POST" : "GET",
      query: options.query,
      body: options.body,
      headers: {
        "x-api-key": key,
        "User-Agent": "mcsm (github.com/Niki2k1/mcsm)",
      },
      timeout: 10000,
      retry: 0,
      redirect: "error",
    });
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    throw createError({
      statusCode: status === 404 ? 404 : 502,
      statusMessage:
        status === 404
          ? "CurseForge could not find the requested modpack or file"
          : status === 429
            ? "CurseForge rate limit reached; try again later"
            : "CurseForge request failed; check the API key and try again",
    });
  }
}

function parseResponse<
  T extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>,
>(schema: T, value: unknown): v.InferOutput<T> {
  const result = v.safeParse(schema, value);
  if (!result.success)
    throw createError({
      statusCode: 502,
      statusMessage: "CurseForge returned invalid modpack metadata",
    });
  return result.output;
}

export async function resolveCurseForgePack(
  key: string,
  slug: string,
  fileId?: number
) {
  const categories = parseResponse(
    v.object({ data: v.array(v.object({ id, slug: v.string() })) }),
    await curseForgeRequest(key, "/categories", {
      query: { gameId: "432", classesOnly: "true" },
    })
  );
  const classId = categories.data.find(
    (category) => category.slug === "modpacks"
  )?.id;
  if (!classId)
    throw createError({
      statusCode: 502,
      statusMessage: "CurseForge did not return its modpack category",
    });

  const search = parseResponse(
    v.object({ data: v.array(v.object({ id, slug: v.string() })) }),
    await curseForgeRequest(key, "/mods/search", {
      query: { gameId: "432", classId: String(classId), slug },
    })
  );
  if (
    search.data.length !== 1 ||
    search.data[0]?.slug.toLowerCase() !== slug.toLowerCase()
  )
    throw createError({
      statusCode: 404,
      statusMessage: "Could not uniquely find the CurseForge modpack slug",
    });
  const modId = search.data[0]!.id;
  let file: v.InferOutput<typeof packFile>;
  if (fileId) {
    const response = parseResponse(
      v.object({ data: packFile }),
      await curseForgeRequest(key, `/mods/${modId}/files/${fileId}`)
    );
    file = response.data;
  } else {
    const response = parseResponse(
      v.object({ data: v.array(packFile) }),
      await curseForgeRequest(key, `/mods/${modId}/files`)
    );
    const latest = response.data.find((item) => !item.isServerPack);
    if (!latest)
      throw createError({
        statusCode: 404,
        statusMessage: "No client modpack file found on CurseForge",
      });
    file = latest;
  }
  if (
    file.modId !== modId ||
    (fileId && file.id !== fileId) ||
    file.isServerPack
  )
    throw createError({
      statusCode: 400,
      statusMessage:
        "Select a client modpack file belonging to this CurseForge project",
    });
  return file;
}

function downloadUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw createError({
      statusCode: 502,
      statusMessage: "CurseForge returned an invalid download URL",
    });
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !DOWNLOAD_HOSTS.has(url.hostname.toLowerCase())
  )
    throw createError({
      statusCode: 502,
      statusMessage: "CurseForge returned an untrusted download URL",
    });
  url.pathname = url.pathname.replaceAll("[", "%5B").replaceAll("]", "%5D");
  return url;
}

export async function downloadCurseForgePack(
  value: string | null,
  key: string
): Promise<Uint8Array> {
  if (!value)
    throw createError({
      statusCode: 409,
      statusMessage:
        "This pack does not allow automatic download. Upload its client ZIP or manifest instead.",
    });
  let url = downloadUrl(value);
  for (let redirects = 0; redirects <= 3; redirects++) {
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(60000),
        headers:
          url.hostname === "edge.forgecdn.net" ? { "x-api-key": key } : {},
      });
    } catch {
      throw createError({
        statusCode: 502,
        statusMessage: "Could not download the CurseForge client pack",
      });
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location || redirects === 3)
        throw createError({
          statusCode: 502,
          statusMessage: "Invalid CurseForge download redirect",
        });
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        throw createError({
          statusCode: 502,
          statusMessage: "Invalid CurseForge download redirect",
        });
      }
      url = downloadUrl(next.href);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      if (response.status === 401)
        throw createError({
          statusCode: 502,
          statusMessage:
            "CurseForge rejected the API key for the pack download; check the key in Admin → Secrets.",
        });
      throw createError({
        statusCode:
          response.status === 403 || response.status === 404 ? 409 : 502,
        statusMessage:
          "Could not download the client pack. Upload its client ZIP or manifest instead.",
      });
    }
    const length = Number(response.headers.get("content-length"));
    if (length > MAX_PACK_BYTES) {
      await response.body.cancel();
      throw createError({
        statusCode: 413,
        statusMessage: "Client pack exceeds the 100 MB scan limit",
      });
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        total += chunk.byteLength;
        if (total > MAX_PACK_BYTES) {
          await reader.cancel();
          throw createError({
            statusCode: 413,
            statusMessage: "Client pack exceeds the 100 MB scan limit",
          });
        }
        chunks.push(chunk);
      }
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 413) throw error;
      throw createError({
        statusCode: 502,
        statusMessage: "Could not download the CurseForge client pack",
      });
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, total);
  }
  throw createError({
    statusCode: 502,
    statusMessage: "Invalid CurseForge download redirect",
  });
}
