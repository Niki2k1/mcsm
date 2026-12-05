import { eq } from "drizzle-orm";
// Imported explicitly (not via the `db` auto-import): the auto-import's type
// resolves to `any` under pnpm because it references the package by path,
// which bypasses the package's `exports` types.
import { db } from "@nuxthub/db";
import type { RconConnection } from "./rcon";
import type { H3Event } from "h3";
import { pregenTasks } from "../db/schema";
import { demuxDockerLogs } from "./dockerLogs";

/**
 * World pre-generation via the Chunky plugin/mod.
 *
 * Chunky (https://modrinth.com/mod/chunky) is installed through the itzg
 * image's MODRINTH_PROJECTS auto-install and driven entirely over RCON. All
 * Chunky knowledge — command sequences, console-output parsing and the task
 * state stored per world volume — lives in this module.
 */

/** Modrinth slug installed via MODRINTH_PROJECTS. */
export const CHUNKY_SLUG = "chunky";

/**
 * Server types that can load Chunky. Matches the loaders Chunky publishes on
 * Modrinth (paper/fabric/forge/neoforge). AUTO_CURSEFORGE works because the
 * itzg image resolves the modpack's loader before the Modrinth install step
 * runs. VANILLA has no loader and FTBA's installer manages its own files.
 */
export const PREGEN_SUPPORTED_TYPES = [
  "PAPER",
  "FABRIC",
  "FORGE",
  "NEOFORGE",
  "AUTO_CURSEFORGE",
] as const;

/** Chunky pre-generates the overworld only in MCSM v1. */
const PREGEN_WORLD = "minecraft:overworld";

export type PregenTask = typeof pregenTasks.$inferSelect;
export type PregenTaskPatch = Partial<typeof pregenTasks.$inferInsert>;

export type PregenState =
  | "idle"
  | "running"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed";

// ---------------------------------------------------------------------------
// Pure helpers (no I/O)
// ---------------------------------------------------------------------------

export function serverTypeSupportsPregen(type: string | null | undefined) {
  return (PREGEN_SUPPORTED_TYPES as readonly string[]).includes(type ?? "");
}

/**
 * Whether Chunky is already in a MODRINTH_PROJECTS value. Tolerates the
 * version/loader suffixes itzg supports (e.g. `chunky:beta`, `chunky:1.4.40`).
 */
export function hasChunky(projects: string | null | undefined): boolean {
  return hasModrinthProject(projects, CHUNKY_SLUG);
}

/** Append Chunky to a MODRINTH_PROJECTS value (no-op when already present). */
export function addChunky(projects: string | null | undefined): string {
  return addModrinthProject(projects, CHUNKY_SLUG);
}

/**
 * Chunk-grid dimensions of a square pre-generation area. Chunky generates a
 * square of `2 * ceil(radius / 16) + 1` chunks per side, centered on the
 * starting chunk.
 */
export function radiusToChunkCount(radiusBlocks: number) {
  const chunkRadius = Math.ceil(radiusBlocks / 16);
  const sideChunks = 2 * chunkRadius + 1;
  return { sideChunks, totalChunks: sideChunks * sideChunks };
}

export type ChunkyProgress = {
  /** A task is actively generating chunks. */
  running: boolean;
  /** A task exists but is paused. */
  paused: boolean;
  /** The task finished (100%). */
  done: boolean;
  /** Chunky explicitly reports that no tasks are active (also true when paused). */
  noTasks: boolean;
  processed: number | null;
  percent: number | null;
  etaSeconds: number | null;
  /** Generation rate in chunks per second. */
  rate: number | null;
  /** Chunk position Chunky is currently working on. */
  current: { x: number; z: number } | null;
  /** Cleaned response text, for logging/debugging. */
  raw: string;
};

/** Strip Minecraft § formatting codes from console/RCON output. */
export function stripMinecraftFormatting(text: string): string {
  return text.replace(/§[0-9a-fk-or]/gi, "");
}

/** Parse a Chunky ETA like "1:02:34" or "12:34" into seconds. */
export function parseEta(eta: string): number | null {
  const parts = eta.split(":").map((part) => Number.parseInt(part, 10));
  if (parts.length < 2 || parts.some(Number.isNaN)) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

/**
 * Parse `chunky progress` / periodic update output, e.g.:
 *
 *   "[Chunky] Task running for minecraft:overworld. Processed: 14256 chunks
 *    (28.46%), ETA: 0:05:18, Rate: 224.5 cps, Current: 35, -41"
 *   "[Chunky] Task finished for minecraft:overworld. Processed: 50097 chunks
 *    (100.00%), Total time: 0:03:43"
 *
 * Every field is matched independently so wording changes between Chunky
 * versions degrade gracefully instead of breaking the whole reading.
 */
export function parseChunkyProgress(response: string): ChunkyProgress {
  const text = stripMinecraftFormatting(response);

  const processed = /processed:\s*([\d,]+)\s*chunks/i.exec(text);
  const percent = /\(([\d.]+)\s*%\)/.exec(text);
  const eta = /eta:\s*([\d:]+)/i.exec(text);
  const rate = /rate:\s*([\d.]+)\s*cps/i.exec(text);
  const current = /current:\s*(-?\d+),\s*(-?\d+)/i.exec(text);

  const done = /task\s+finished/i.test(text);
  const running = !done && /task\s+running/i.test(text);
  const paused = !done && !running && /task\s+(paused|stopped)/i.test(text);

  return {
    running,
    paused,
    done,
    noTasks: /\bno tasks (?:are )?running\b/i.test(text),
    processed: processed ? Number(processed[1]!.replace(/,/g, "")) : null,
    percent: percent ? Number(percent[1]) : null,
    etaSeconds: eta ? parseEta(eta[1]!) : null,
    rate: rate ? Number(rate[1]) : null,
    current: current ? { x: Number(current[1]), z: Number(current[2]) } : null,
    raw: text.trim(),
  };
}

/** Find a missed completion for this run, not an older run or another dimension. */
export function findChunkyCompletion(
  logs: string,
  startedAt: number,
  world: string
): ChunkyProgress | null {
  for (const line of logs.split("\n").reverse()) {
    const timestamp = /^(\d{4}-\d{2}-\d{2}T\S+)/.exec(line);
    if (!timestamp || !(Date.parse(timestamp[1]!) >= startedAt)) continue;
    const text = stripMinecraftFormatting(line);
    const finished = /\[Chunky\].*Task finished for ([^\s.]+)\./i.exec(text);
    if (!finished || ![world, PREGEN_WORLD].includes(finished[1]!)) continue;
    return parseChunkyProgress(text);
  }
  return null;
}

/**
 * Region coordinates from region file names (`r.<x>.<z>.mca`, one per line).
 * Anything that isn't a region file is ignored.
 */
export function parseRegionFileNames(
  listing: string
): { x: number; z: number }[] {
  const regions: { x: number; z: number }[] = [];
  for (const line of listing.split("\n")) {
    const match = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(line.trim());
    if (match) regions.push({ x: Number(match[1]), z: Number(match[2]) });
  }
  return regions;
}

// ---------------------------------------------------------------------------
// Chunky RCON commands (run inside a withRcon callback)
// ---------------------------------------------------------------------------

export async function chunkyStart(
  rcon: RconConnection,
  opts: { centerX: number; centerZ: number; radiusBlocks: number }
) {
  await rcon.send(`chunky world ${PREGEN_WORLD}`);
  await rcon.send("chunky shape square");
  await rcon.send(`chunky center ${opts.centerX} ${opts.centerZ}`);
  await rcon.send(`chunky radius ${opts.radiusBlocks}`);
  const response = await rcon.send("chunky start");
  requireChunkyResponse(response, /task started in\b/i);
  return response;
}

export async function chunkyPause(rcon: RconConnection) {
  const response = await rcon.send("chunky pause");
  requireChunkyResponse(response, /task paused for\b/i);
  return response;
}

export async function chunkyContinue(rcon: RconConnection) {
  const response = await rcon.send("chunky continue");
  requireChunkyResponse(
    response,
    /task (?:continuing for|already started for)\b/i
  );
  return response;
}

function requireChunkyResponse(response: string, accepted: RegExp) {
  const text = stripMinecraftFormatting(response).trim();
  if (accepted.test(text)) return;
  console.error("[mcsm] Chunky did not accept the command:", text);
  throw createError({
    statusCode: 409,
    statusMessage: text || "Chunky did not confirm the command",
  });
}

/** Cancel discards saved progress, so Chunky asks for confirmation. */
export async function chunkyCancel(rcon: RconConnection) {
  const response = await rcon.send("chunky cancel");
  if (/confirm/i.test(response)) return rcon.send("chunky confirm");
  return response;
}

export async function chunkyProgress(
  rcon: RconConnection
): Promise<ChunkyProgress> {
  return parseChunkyProgress(await rcon.send("chunky progress"));
}

// ---------------------------------------------------------------------------
// Stored task state (one row per world volume)
// ---------------------------------------------------------------------------

export async function getPregenTask(
  volume: string
): Promise<PregenTask | null> {
  const rows = await db
    .select()
    .from(pregenTasks)
    .where(eq(pregenTasks.volume, volume))
    .limit(1);
  return rows[0] ?? null;
}

export async function upsertPregenTask(
  volume: string,
  patch: PregenTaskPatch
): Promise<PregenTask> {
  const updatedAt = Date.now();
  await db
    .insert(pregenTasks)
    .values({ volume, updatedAt, ...patch })
    .onConflictDoUpdate({
      target: pregenTasks.volume,
      set: { ...patch, updatedAt },
    });
  return (await getPregenTask(volume))!;
}

/**
 * Merge a live Chunky reading into the stored task and return the updated row.
 *
 * Reconciliation rules: a finished task always wins (and records a one-time
 * "pregen-completed" activity event); live running/paused win over stale
 * stored state. An explicit "No tasks running" interrupts a running task;
 * paused tasks are preserved because Chunky excludes them from progress.
 * Unknown responses are errors, not evidence that a task has disappeared.
 */
export async function applyChunkyProgress(
  volume: string,
  progress: ChunkyProgress
): Promise<PregenTask | null> {
  const existing = await getPregenTask(volume);

  if (
    !progress.running &&
    !progress.paused &&
    !progress.done &&
    !progress.noTasks
  ) {
    console.error(
      "[mcsm] Unrecognized Chunky progress response:",
      progress.raw
    );
    throw createError({
      statusCode: 502,
      statusMessage: "Chunky returned an unrecognized progress response",
    });
  }

  // Nothing stored and nothing live — don't create ghost rows.
  if (!existing && !progress.running && !progress.paused && !progress.done) {
    return null;
  }

  const patch: PregenTaskPatch = {};
  if (progress.processed !== null) patch.processedChunks = progress.processed;
  if (progress.percent !== null) patch.percent = progress.percent;
  if (progress.rate !== null) patch.rate = progress.rate;
  if (progress.etaSeconds !== null) patch.etaSeconds = progress.etaSeconds;
  if (progress.current) {
    patch.currentX = progress.current.x;
    patch.currentZ = progress.current.z;
  }

  if (progress.done) {
    patch.state = "completed";
    patch.percent = 100;
    patch.etaSeconds = 0;
    if (!existing?.completedAt) patch.completedAt = Date.now();
  } else if (progress.running) {
    patch.state = "running";
  } else if (progress.paused) {
    patch.state = "paused";
  } else if (progress.noTasks && existing?.state === "running") {
    patch.state = "failed";
  }

  if (patch.state && patch.state !== "running") {
    patch.rate = null;
    patch.etaSeconds = patch.state === "completed" ? 0 : null;
    patch.currentX = null;
    patch.currentZ = null;
  }

  const updated = await upsertPregenTask(volume, patch);

  // Record completion exactly once (guarded by the previously stored state).
  if (progress.done && existing?.state !== "completed") {
    await recordActivity(
      volume,
      "pregen-completed",
      `Pre-generated ${updated.processedChunks.toLocaleString()} chunks` +
        (updated.radius ? ` (radius ${updated.radius})` : "")
    );

    // The freshly generated chunks aren't on the BlueMap yet — flush them to
    // disk and kick a render update (no-op when BlueMap isn't enabled).
    void updateBluemapAfterPregen(volume);
  }

  if (patch.state === "failed" && existing?.state !== "failed") {
    await recordActivity(
      volume,
      "pregen-failed",
      "Chunky reports no running task; completion could not be confirmed."
    );
  }

  return updated;
}

/**
 * Shared reconciliation for status, SSE and background sampling. Transport
 * failures are allowed to propagate; only confirmed inactivity ends a run.
 */
export async function reconcilePregenTask(
  event: H3Event | undefined,
  id: string
): Promise<{ task: PregenTask | null; progress: ChunkyProgress | null }> {
  const { getServer, docker } = useDocker(event);
  const server = await getServer(id);
  if (!server.volume) return { task: null, progress: null };
  const existing = await getPregenTask(server.volume);
  let progress = server.running
    ? await withRcon(event, id, chunkyProgress)
    : null;

  // `chunky progress` only lists active tasks. Completion is normally printed
  // once to the console, then disappears before the next poll.
  if (
    (!progress || progress.noTasks) &&
    existing?.startedAt != null &&
    ["running", "paused", "failed"].includes(existing.state)
  ) {
    try {
      const logs = await docker.getContainer(id).logs({
        stdout: true,
        stderr: true,
        timestamps: true,
        since: Math.floor(existing.startedAt / 1000),
        tail: 1000,
      });
      progress =
        findChunkyCompletion(
          demuxDockerLogs(logs),
          existing.startedAt,
          server.config?.LEVEL || "world"
        ) ?? progress;
    } catch (error) {
      console.error("[mcsm] Could not check Chunky completion logs:", error);
    }
  }

  if (progress) {
    return {
      task: await applyChunkyProgress(server.volume, progress),
      progress,
    };
  }
  if (existing?.state === "running") {
    const task = await upsertPregenTask(server.volume, {
      state: "failed",
      rate: null,
      etaSeconds: null,
      currentX: null,
      currentZ: null,
    });
    await recordActivity(
      server.volume,
      "pregen-failed",
      "The server stopped before pre-generation completion could be confirmed."
    );
    return { task, progress: null };
  }
  return { task: existing, progress: null };
}

// ---------------------------------------------------------------------------
// Generated regions on disk
// ---------------------------------------------------------------------------

/**
 * Overworld regions that already have a region file in the volume. Chunky only
 * reports its current chunk, so the files are the only record of where it has
 * been while nobody was watching (or before a page reload).
 */
export async function listGeneratedRegions(
  id: string,
  level: string | null | undefined
): Promise<{ x: number; z: number }[]> {
  const root = worldRegionRoot(level);
  if (!root) return [];
  // Empty files are placeholders Minecraft creates before writing any chunk.
  const out = await runInVolume(
    id,
    `find "/data/${root}" -maxdepth 1 -type f -name 'r.*.mca' -size +0 -printf '%f\\n' 2>/dev/null`
  );
  return parseRegionFileNames(out.replace(/\r/g, ""));
}
