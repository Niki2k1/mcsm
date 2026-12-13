import {
  readCurseForgePackManifest,
  classifyCurseForgePack,
} from "../../utils/minecraft/curseForgePack";
import type {
  CurseForgeFile,
  CurseForgeMod,
} from "../../utils/minecraft/curseForgePack";
import {
  getProjects,
  identifyHashes,
} from "../../utils/minecraft/modrinth-api";
import {
  downloadCurseForgePack,
  resolveCurseForgePack,
} from "../../utils/minecraft/curseForgeApi";

export default defineEventHandler(async (event) => {
  const files = await readMultipartFormData(event);
  const upload = files?.find(
    (file) => file.name === "manifest" && file.filename
  );
  if (upload && upload.data.length > 100 * 1024 * 1024)
    throw createError({
      statusCode: 400,
      statusMessage:
        "Upload a client modpack ZIP or manifest.json (max 100 MB)",
    });

  const key = (await useSecrets().getAll()).CURSEFORGE_API_KEY;
  if (!key)
    throw createError({
      statusCode: 409,
      statusMessage:
        "Set a CurseForge API key in Admin → Secrets to inspect the pack",
    });
  const apiKey: string = key;

  let data: Uint8Array;
  let filename: string;
  let source: {
    slug: string;
    fileId: number;
    fileName: string;
    unpinned: boolean;
  } | null = null;
  if (upload) {
    data = upload.data;
    filename = upload.filename!;
  } else {
    const slug =
      files
        ?.find((file) => file.name === "slug" && !file.filename)
        ?.data.toString("utf8")
        .trim() ?? "";
    const fileIdText =
      files
        ?.find((file) => file.name === "fileId" && !file.filename)
        ?.data.toString("utf8")
        .trim() ?? "";
    const fileId = fileIdText ? Number(fileIdText) : undefined;
    if (
      !/^[a-z0-9_-]{1,100}$/i.test(slug) ||
      (fileIdText &&
        (!/^\d+$/.test(fileIdText) ||
          !Number.isSafeInteger(fileId) ||
          fileId! < 1))
    )
      throw createError({
        statusCode: 400,
        statusMessage:
          "Enter a valid CurseForge modpack slug and optional numeric file ID",
      });
    const file = await resolveCurseForgePack(key, slug, fileId);
    data = await downloadCurseForgePack(file.downloadUrl, key);
    filename = "client-pack.zip";
    source = {
      slug,
      fileId: file.id,
      fileName: file.fileName,
      unpinned: !fileId,
    };
  }
  let manifest: ReturnType<typeof readCurseForgePackManifest>;
  try {
    manifest = readCurseForgePackManifest(data, filename);
  } catch {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid CurseForge client pack manifest or ZIP",
    });
  }

  async function fetchBatch<T>(path: string, field: string, ids: number[]) {
    const results: T[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      try {
        const response = await $fetch<{ data: T[] }>(
          `https://api.curseforge.com/v1/${path}`,
          {
            method: "POST",
            headers: {
              "x-api-key": apiKey,
              "User-Agent": "mcsm (github.com/Niki2k1/mcsm)",
            },
            body: { [field]: ids.slice(i, i + 50) },
            timeout: 10000,
            retry: 0,
            redirect: "error",
          }
        );
        results.push(...response.data);
      } catch {
        throw createError({
          statusCode: 502,
          statusMessage:
            "CurseForge could not provide mod metadata; check the API key and try again",
        });
      }
    }
    return results;
  }
  const [mods, packFiles] = await Promise.all([
    fetchBatch<CurseForgeMod>("mods", "modIds", [
      ...new Set(manifest.files.map((ref) => ref.projectID)),
    ]),
    fetchBatch<CurseForgeFile>("mods/files", "fileIds", [
      ...new Set(manifest.files.map((ref) => ref.fileID)),
    ]),
  ]);
  const hashes = [
    ...new Set(
      packFiles.flatMap(
        (file) =>
          file.hashes
            ?.filter((hash) => hash.algo === 1)
            .map((hash) => hash.value.toLowerCase()) ?? []
      )
    ),
  ];
  const versions = await identifyHashes(hashes);
  const projects = await getProjects(
    Object.values(versions).map((version) => version.project_id)
  );
  const modLoaders = manifest.minecraft?.modLoaders ?? [];
  const primary = modLoaders.find((loader) => loader.primary) ?? modLoaders[0];
  const loader = /^(forge|fabric|neoforge)-/i
    .exec(primary?.id ?? "")?.[1]
    ?.toLowerCase();
  return {
    name: manifest.name,
    version: manifest.version,
    source,
    minecraftVersion: manifest.minecraft?.version ?? null,
    loader: loader ?? null,
    mods: classifyCurseForgePack(
      manifest.files,
      mods,
      packFiles,
      versions,
      projects
    ),
  };
});
