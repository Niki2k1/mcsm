import { eq } from "drizzle-orm";
// Imported explicitly (not via the `db` auto-import): the auto-import's type
// resolves to `any` under pnpm because it references the package by path,
// which bypasses the package's `exports` types.
import { db } from "@nuxthub/db";
import type { RconConnection } from "./rcon";
import type { H3Event } from "h3";
import { pregenTasks } from "../db/schema";
import { demuxDockerLogs } from "./dockerLogs";
import { worldRegionRoot } from "./minecraft/locations";
import {
  addModrinthProject,
  hasModrinthProject,
} from "../../shared/utils/modrinthProjects";
import {
  DEFAULT_PREGEN_DIMENSION,
  isPregenDimension,
} from "#shared/utils/pregenDimensions";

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

export type PregenTask = typeof pregenTasks.$inferSelect;
export type PregenTaskPatch = Partial<typeof pregenTasks.$inferInsert>;

export type PregenState =
  | "idle"
  | "running"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed";

// Chunky removes its active task before all pending chunk callbacks finish.
const COMPLETION_GRACE_MS = 30_000;

/**
 * Chunky's completion message as the console logger prints it, after Docker's
 * timestamp. The message has to follow the logger prefix directly: a chat line
 * quoting it sits behind the player name and must never end a task.
 */
const CHUNKY_FINISHED_LOG =
  /^\S+\s+(?:\[[^\]]*\]\s*)+:\s+\[Chunky\] Task finished for (.+?)\.(?:\s|$)/i;

/** Chunky's `format_start_confirm` prompt: a saved task exists for the world. */
const CHUNKY_START_CONFIRM = /a task was already started for this world/i;
const missingTasks = new Map<
  string,
  { since: number; startedAt: number | null }
>();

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

/** Paper uses world names; mod loaders use namespaced dimension IDs. */
export function pregenWorld(
  dimension: string,
  type?: string | null,
  level?: string | null
): string {
  if (!isPregenDimension(dimension)) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid dimension ID",
    });
  }
  if (type !== "PAPER") return dimension;
  const root = worldRegionRoot(level);
  if (!root) {
    throw createError({ statusCode: 400, statusMessage: "Invalid world name" });
  }
  const name = root.slice(0, -"/region".length);
  switch (dimension) {
    case "minecraft:overworld":
      return name;
    case "minecraft:the_nether":
      return `${name}_nether`;
    case "minecraft:the_end":
      return `${name}_the_end`;
    default:
      return dimension;
  }
}

export function pregenRegionRoot(
  dimension: string,
  type?: string | null,
  level?: string | null
): string {
  const world = pregenWorld(dimension, type, level);
  const root = worldRegionRoot(level);
  if (!root) {
    throw createError({ statusCode: 400, statusMessage: "Invalid world name" });
  }
  const name = root.slice(0, -"/region".length);
  switch (dimension) {
    case "minecraft:overworld":
      return root;
    case "minecraft:the_nether":
      return `${type === "PAPER" ? world : name}/DIM-1/region`;
    case "minecraft:the_end":
      return `${type === "PAPER" ? world : name}/DIM1/region`;
    default:
      return `${name}/dimensions/${dimension.replace(":", "/")}/region`;
  }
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
export function parseChunkyProgress(
  response: string,
  world?: string
): ChunkyProgress {
  const raw = stripMinecraftFormatting(response);
  const taskWorld =
    /task\s+(?:running|finished|paused|stopped)\s+for\s+(.+?)\.(?:\s|$)/i;
  // Mod loaders return a command's messages over RCON without a separator,
  // so two tasks arrive as one line; Chunky's prefix marks each message.
  const lines = raw.split(/\n|(?=\[Chunky\] )/);
  const matching = world
    ? lines.filter((line) => taskWorld.exec(line)?.[1] === world)
    : lines;
  const text = matching.join("\n");
  const otherTasksOnly =
    !!world &&
    matching.length === 0 &&
    lines.some((line) => taskWorld.test(line));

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
    noTasks: /\bno tasks (?:are )?running\b/i.test(raw) || otherTasksOnly,
    processed: processed ? Number(processed[1]!.replace(/,/g, "")) : null,
    percent: percent ? Number(percent[1]) : null,
    etaSeconds: eta ? parseEta(eta[1]!) : null,
    rate: rate ? Number(rate[1]) : null,
    current: current ? { x: Number(current[1]), z: Number(current[2]) } : null,
    raw: raw.trim(),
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
    const finished = CHUNKY_FINISHED_LOG.exec(text);
    if (!finished || finished[1] !== world) continue;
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
  opts: {
    centerX: number;
    centerZ: number;
    radiusBlocks: number;
    world?: string;
  }
) {
  const responseWorld = await rcon.send(
    `chunky world ${opts.world ?? DEFAULT_PREGEN_DIMENSION}`
  );
  requireChunkyResponse(responseWorld, /world changed to\b/i);
  await rcon.send("chunky shape square");
  await rcon.send(`chunky center ${opts.centerX} ${opts.centerZ}`);
  await rcon.send(`chunky radius ${opts.radiusBlocks}`);
  let response = await rcon.send("chunky start");

  // Chunky keeps the saved task of an interrupted run and asks before
  // replacing it. A start from MCSM always means a fresh run (resuming is its
  // own action), so only this prompt is confirmed; every other reply that is
  // not a started task stays an error.
  if (CHUNKY_START_CONFIRM.test(stripMinecraftFormatting(response))) {
    response = await rcon.send("chunky confirm");

    if (isSilentReply(response)) {
      const progress = await chunkyProgress(rcon, opts.world);
      if (progress.running) return response;
    }
  }

  requireChunkyResponse(response, /task started in\b/i);
  return response;
}

export async function chunkyPause(rcon: RconConnection, world?: string) {
  const response = await rcon.send(`chunky pause${world ? ` ${world}` : ""}`);
  requireChunkyResponse(response, /task paused for\b/i);
  return response;
}

export async function chunkyContinue(rcon: RconConnection, world?: string) {
  const response = await rcon.send(
    `chunky continue${world ? ` ${world}` : ""}`
  );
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

/**
 * On Paper the reply to `chunky confirm` only reaches the RCON connection that
 * received the prompt. The dev transport opens one connection per command, so
 * there the confirmed action runs but its reply comes back empty. An empty
 * reply therefore says nothing; the task list has to settle it.
 */
function isSilentReply(response: string) {
  return stripMinecraftFormatting(response).trim() === "";
}

/** Cancel discards saved progress, so Chunky asks for confirmation. */
export async function chunkyCancel(rcon: RconConnection, world?: string) {
  const response = await rcon.send(`chunky cancel${world ? ` ${world}` : ""}`);

  if (!/confirm/i.test(response)) {
    if (world) requireChunkyResponse(response, /task cancelled for\b/i);
    return response;
  }

  const confirmed = await rcon.send("chunky confirm");
  if (!world) return confirmed;

  if (isSilentReply(confirmed)) {
    const progress = await chunkyProgress(rcon, world);
    if (!progress.running) return confirmed;
  }

  requireChunkyResponse(confirmed, /task cancelled for\b/i);
  return confirmed;
}

export async function chunkyProgress(
  rcon: RconConnection,
  world?: string
): Promise<ChunkyProgress> {
  return parseChunkyProgress(await rcon.send("chunky progress"), world);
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
 * stored state. Repeated "No tasks running" readings interrupt a running task
 * only after allowing pending chunk callbacks to emit their completion;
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
    missingTasks.delete(volume);
    return null;
  }

  if (progress.noTasks && existing?.state === "running") {
    let missing = missingTasks.get(volume);
    if (!missing || missing.startedAt !== existing.startedAt) {
      missing = { since: Date.now(), startedAt: existing.startedAt };
      missingTasks.set(volume, missing);
    }
    if (Date.now() - missing.since < COMPLETION_GRACE_MS) return existing;
  } else {
    missingTasks.delete(volume);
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
    missingTasks.delete(volume);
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
      `Pre-generated ${updated.processedChunks.toLocaleString()} chunks in ${updated.dimension}` +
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
  const world = pregenWorld(
    existing?.dimension ?? DEFAULT_PREGEN_DIMENSION,
    server.config?.type,
    server.config?.LEVEL
  );
  let progress = server.running
    ? await withRcon(event, id, (rcon) => chunkyProgress(rcon, world))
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
          world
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
    missingTasks.delete(server.volume);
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
 * Selected dimension regions that already have a region file in the volume. Chunky only
 * reports its current chunk, so the files are the only record of where it has
 * been while nobody was watching (or before a page reload).
 */
export async function listGeneratedRegions(
  id: string,
  level: string | null | undefined,
  dimension = DEFAULT_PREGEN_DIMENSION,
  type?: string | null
): Promise<{ x: number; z: number }[]> {
  const root = pregenRegionRoot(dimension, type, level);
  // Empty files are placeholders Minecraft creates before writing any chunk.
  const out = await runInVolume(
    id,
    `find "/data/${root}" -maxdepth 1 -type f -name 'r.*.mca' -size +0 -printf '%f\\n' 2>/dev/null`
  );
  return parseRegionFileNames(out.replace(/\r/g, ""));
}
