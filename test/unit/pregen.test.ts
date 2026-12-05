import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyChunkyProgress,
  chunkyContinue,
  chunkyStart,
  findChunkyCompletion,
  parseChunkyProgress,
  reconcilePregenTask,
} from "../../server/utils/pregen";
import type { PregenTask } from "../../server/utils/pregen";
import { demuxDockerLogs } from "../../server/utils/dockerLogs";

const store = vi.hoisted(() => ({ task: null as PregenTask | null }));
vi.mock("@nuxthub/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (store.task ? [{ ...store.task }] : []),
        }),
      }),
    }),
    insert: () => ({
      values: (values: Partial<PregenTask>) => ({
        onConflictDoUpdate: async ({ set }: { set: Partial<PregenTask> }) => {
          store.task = { ...store.task, ...values, ...set } as PregenTask;
        },
      }),
    }),
  },
}));

const startedAt = Date.parse("2026-12-05T12:00:00Z");
const completedLog =
  "2026-12-05T12:05:00.000000000Z [12:05:00 INFO]: [Chunky] Task finished for world. Processed: 100 chunks (100.00%), Total time: 0:05:00\n";
const noTasks = () => parseChunkyProgress("[Chunky] No tasks running.");
const recordActivity = vi.fn();
const logs = vi.fn();
const withRcon = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  store.task = {
    volume: "mc-test",
    state: "running",
    radius: 100,
    centerX: 0,
    centerZ: 0,
    processedChunks: 50,
    totalChunks: 100,
    percent: 50,
    rate: 12,
    etaSeconds: 30,
    currentX: 1,
    currentZ: 2,
    startedAt,
    updatedAt: startedAt,
    completedAt: null,
  };
  vi.stubGlobal("recordActivity", recordActivity);
  vi.stubGlobal("updateBluemapAfterPregen", vi.fn());
  vi.stubGlobal(
    "createError",
    (opts: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(opts.statusMessage), opts)
  );
  vi.stubGlobal("withRcon", withRcon);
  vi.stubGlobal("useDocker", () => ({
    getServer: async () => ({
      running: true,
      volume: "mc-test",
      config: { LEVEL: "world" },
    }),
    docker: { getContainer: () => ({ logs }) },
  }));
  withRcon.mockResolvedValue(noTasks());
  logs.mockResolvedValue(Buffer.alloc(0));
});
afterEach(() => vi.unstubAllGlobals());

describe("Chunky reconciliation", () => {
  it("ends a stale running task on an explicit no-task response", async () => {
    const task = await applyChunkyProgress("mc-test", noTasks());
    expect(task).toMatchObject({
      state: "failed",
      percent: 50,
      processedChunks: 50,
      rate: null,
      etaSeconds: null,
      currentX: null,
      currentZ: null,
    });
    expect(recordActivity).toHaveBeenCalledWith(
      "mc-test",
      "pregen-failed",
      expect.any(String)
    );
  });

  it("preserves deliberately paused and terminal tasks when Chunky lists no tasks", async () => {
    for (const state of ["paused", "completed", "cancelled", "failed"]) {
      store.task!.state = state;
      expect((await applyChunkyProgress("mc-test", noTasks()))?.state).toBe(
        state
      );
    }
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("does not create a task for an idle server", async () => {
    store.task = null;
    expect(await applyChunkyProgress("mc-test", noTasks())).toBeNull();
  });

  it("rejects unknown responses without overwriting known progress", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      applyChunkyProgress("mc-test", parseChunkyProgress("Unknown command"))
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(store.task?.state).toBe("running");
    error.mockRestore();
  });

  it("recovers live progress after an interrupted run resumes", async () => {
    store.task!.state = "failed";
    const progress = parseChunkyProgress(
      "[Chunky] Task running for world. Processed: 75 chunks (75.00%), ETA: 0:00:10, Rate: 2.5 cps, Current: -2, 3"
    );
    expect(await applyChunkyProgress("mc-test", progress)).toMatchObject({
      state: "running",
      percent: 75,
      currentX: -2,
      currentZ: 3,
    });
  });

  it("recovers a missed completion from timestamped Docker logs exactly once", async () => {
    const body = Buffer.from(completedLog);
    const header = Buffer.alloc(8);
    header[0] = 1;
    header.writeUInt32BE(body.length, 4);
    logs.mockResolvedValue(Buffer.concat([header, body]));
    expect(
      (await reconcilePregenTask(undefined, "mc-test")).task
    ).toMatchObject({
      state: "completed",
      percent: 100,
      processedChunks: 100,
      etaSeconds: 0,
    });
    await reconcilePregenTask(undefined, "mc-test");
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith(
      "mc-test",
      "pregen-completed",
      expect.any(String)
    );
  });

  it("marks an offline running task interrupted without attempting RCON", async () => {
    vi.stubGlobal("useDocker", () => ({
      getServer: async () => ({ running: false, volume: "mc-test" }),
      docker: { getContainer: () => ({ logs }) },
    }));
    expect((await reconcilePregenTask(undefined, "mc-test")).task?.state).toBe(
      "failed"
    );
    expect(withRcon).not.toHaveBeenCalled();
  });

  it("recovers completion even if the server stopped before the next poll", async () => {
    const body = Buffer.from(completedLog);
    const header = Buffer.alloc(8);
    header[0] = 1;
    header.writeUInt32BE(body.length, 4);
    logs.mockResolvedValue(Buffer.concat([header, body]));
    vi.stubGlobal("useDocker", () => ({
      getServer: async () => ({ running: false, volume: "mc-test" }),
      docker: { getContainer: () => ({ logs }) },
    }));
    expect((await reconcilePregenTask(undefined, "mc-test")).task?.state).toBe(
      "completed"
    );
    expect(withRcon).not.toHaveBeenCalled();
  });

  it("keeps the task unchanged on a transient RCON failure", async () => {
    withRcon.mockRejectedValue(new Error("Connection refused"));
    await expect(reconcilePregenTask(undefined, "mc-test")).rejects.toThrow(
      "Connection refused"
    );
    expect(store.task?.state).toBe("running");
    expect(recordActivity).not.toHaveBeenCalled();
  });

  it("ignores completion messages from older runs and other dimensions", () => {
    expect(
      findChunkyCompletion(completedLog, startedAt + 600_000, "world")
    ).toBeNull();
    expect(
      findChunkyCompletion(
        completedLog.replace("for world.", "for world_nether."),
        startedAt,
        "world"
      )
    ).toBeNull();
    expect(
      findChunkyCompletion(
        completedLog.replace("for world.", "for minecraft:overworld."),
        startedAt,
        "world"
      )?.done
    ).toBe(true);
  });

  it("does not turn a rejected continue or start into a running task", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      chunkyContinue({ send: async () => "No tasks to continue." })
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      chunkyStart(
        {
          send: async () =>
            "Your host has limited the maximum pre-generation radius.",
        },
        { centerX: 0, centerZ: 0, radiusBlocks: 100 }
      )
    ).rejects.toMatchObject({ statusCode: 409 });
    error.mockRestore();
  });

  it("accepts confirmed starts and resumes", async () => {
    const response =
      "[Chunky] Task started in world for the square region centered at 0, 0 with radius 100.";
    expect(
      await chunkyStart(
        { send: async () => response },
        { centerX: 0, centerZ: 0, radiusBlocks: 100 }
      )
    ).toBe(response);
    expect(
      await chunkyContinue({
        send: async () => "[Chunky] Task continuing for world.",
      })
    ).toContain("continuing");
  });

  it("decodes Docker log frames by byte lengths, not decoded header characters", () => {
    const body = Buffer.from(completedLog.padEnd(0xc3a9, " "));
    const header = Buffer.alloc(8);
    header[0] = 1;
    header.writeUInt32BE(body.length, 4);
    expect(demuxDockerLogs(Buffer.concat([header, body]))).toBe(
      body.toString("utf8")
    );
  });
});
