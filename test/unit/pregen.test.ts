import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyChunkyProgress,
  chunkyContinue,
  chunkyPause,
  chunkyCancel,
  chunkyStart,
  findChunkyCompletion,
  parseChunkyProgress,
  reconcilePregenTask,
  pregenWorld,
  pregenRegionRoot,
  stripMinecraftFormatting,
} from "../../server/utils/pregen";
import type { PregenTask } from "../../server/utils/pregen";
import { demuxDockerLogs } from "../../server/utils/dockerLogs";
import * as v from "valibot";
import { pregenDimensionSchema } from "../../server/schema/pregen.schema";
import { parseBluemapDimensions } from "../../server/utils/bluemap";
import type { H3Event } from "h3";

vi.mock(
  "#shared/utils/pregenDimensions",
  () => import("../../shared/utils/pregenDimensions")
);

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

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(startedAt + 360_000);
  vi.clearAllMocks();
  store.task = {
    volume: "mc-test",
    dimension: "minecraft:overworld",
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
  vi.stubGlobal("stripMinecraftFormatting", stripMinecraftFormatting);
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
      config: { type: "PAPER", LEVEL: "world" },
    }),
    docker: { getContainer: () => ({ logs }) },
  }));
  withRcon.mockResolvedValue(noTasks());
  logs.mockResolvedValue(Buffer.alloc(0));
  await applyChunkyProgress(
    "mc-test",
    parseChunkyProgress(
      "[Chunky] Task running for world. Processed: 50 chunks (50.00%)"
    )
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Chunky reconciliation", () => {
  it("requires repeated no-task readings across the 30-second completion window", async () => {
    expect((await applyChunkyProgress("mc-test", noTasks()))?.state).toBe(
      "running"
    );
    vi.advanceTimersByTime(29_999);
    expect((await applyChunkyProgress("mc-test", noTasks()))?.state).toBe(
      "running"
    );
    expect(recordActivity).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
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

  it("waits for pending chunks to finish after Chunky removes its active task", async () => {
    vi.stubGlobal("useDocker", () => ({
      getServer: async () => ({
        running: true,
        volume: "mc-test",
        config: { type: "FORGE", LEVEL: "world" },
      }),
      docker: { getContainer: () => ({ logs }) },
    }));
    store.task!.percent = 100;
    store.task!.processedChunks = 35720;
    store.task!.totalChunks = 35721;
    expect((await reconcilePregenTask(undefined, "mc-test")).task?.state).toBe(
      "running"
    );
    expect(recordActivity).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);

    const body = Buffer.from(
      "2026-12-05T12:06:02.000000000Z [12:06:02] [Server thread/INFO] [minecraft/MinecraftServer]: [Chunky] Task finished for minecraft:overworld. Processed: 35721 chunks (100.00%), Total time: 0:16:33\n"
    );
    const header = Buffer.alloc(8);
    header[0] = 1;
    header.writeUInt32BE(body.length, 4);
    logs.mockResolvedValue(Buffer.concat([header, body]));
    expect(
      (await reconcilePregenTask(undefined, "mc-test")).task
    ).toMatchObject({
      state: "completed",
      processedChunks: 35721,
      percent: 100,
    });
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith(
      "mc-test",
      "pregen-completed",
      expect.any(String)
    );
  });

  it("does not declare rounded 100% complete without a final completion message", async () => {
    store.task!.percent = 100;
    store.task!.processedChunks = 35720;
    store.task!.totalChunks = 35721;
    await reconcilePregenTask(undefined, "mc-test");
    vi.advanceTimersByTime(30_000);
    expect((await reconcilePregenTask(undefined, "mc-test")).task?.state).toBe(
      "failed"
    );
    expect(recordActivity).not.toHaveBeenCalledWith(
      "mc-test",
      "pregen-completed",
      expect.any(String)
    );
  });

  it("resets the completion window when generation resumes", async () => {
    await applyChunkyProgress("mc-test", noTasks());
    vi.advanceTimersByTime(20_000);
    await applyChunkyProgress(
      "mc-test",
      parseChunkyProgress(
        "[Chunky] Task running for world. Processed: 75 chunks (75.00%)"
      )
    );
    vi.advanceTimersByTime(20_000);
    expect((await applyChunkyProgress("mc-test", noTasks()))?.state).toBe(
      "running"
    );
    expect(recordActivity).not.toHaveBeenCalled();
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
      getServer: async () => ({
        running: false,
        volume: "mc-test",
        config: { type: "PAPER", LEVEL: "world" },
      }),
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
      getServer: async () => ({
        running: false,
        volume: "mc-test",
        config: { type: "PAPER", LEVEL: "world" },
      }),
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
        "minecraft:overworld"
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
        {
          send: async (command) =>
            command.startsWith("chunky world ")
              ? "[Chunky] World changed to world."
              : response,
        },
        { centerX: 0, centerZ: 0, radiusBlocks: 100 }
      )
    ).toBe(response);
    expect(
      await chunkyContinue({
        send: async () => "[Chunky] Task continuing for world.",
      })
    ).toContain("continuing");
  });

  describe("pre-generation dimensions", () => {
    it.each([
      "minecraft:overworld",
      "minecraft:the_nether",
      "minecraft:the_end",
      "ad_astra:mars",
      "example:orbit/moon",
    ])("accepts dimension ID %s", (dimension) => {
      expect(v.parse(pregenDimensionSchema, dimension)).toBe(dimension);
    });

    describe("BlueMap dimension discovery", () => {
      async function discover(
        running: boolean,
        chunky: boolean,
        bluemap: boolean
      ) {
        vi.stubGlobal(
          "defineEventHandler",
          (handler: (event: H3Event) => unknown) => handler
        );
        vi.stubGlobal("getValidatedRouterParams", async () => ({
          id: "mc-test",
        }));
        vi.stubGlobal("serverTypeSupportsPregen", () => true);
        vi.stubGlobal("hasChunky", () => chunky);
        vi.stubGlobal("hasBluemap", () => bluemap);
        vi.stubGlobal("parseBluemapDimensions", parseBluemapDimensions);
        vi.stubGlobal("useDocker", () => ({
          getServer: async () => ({ running, config: { type: "FORGE" } }),
        }));
        const { default: handler } =
          await import("../../server/api/server/[id]/pregen/dimensions.get");
        return handler({} as H3Event);
      }

      it.each([
        [false, true, true],
        [true, false, true],
        [true, true, false],
      ])(
        "skips discovery without a running server and both integrations",
        async (running, chunky, bluemap) => {
          expect(await discover(running, chunky, bluemap)).toEqual({
            dimensions: [],
          });
          expect(withRcon).not.toHaveBeenCalled();
        }
      );

      it("queries the read-only BlueMap maps command when both integrations are present", async () => {
        const send = vi.fn(
          async () => "Maps loaded by BlueMap:\n   World: world#ad_astra:mars"
        );
        withRcon.mockImplementation(async (_event, _id, callback) =>
          callback({ send })
        );
        expect(await discover(true, true, true)).toEqual({
          dimensions: ["ad_astra:mars"],
        });
        expect(send).toHaveBeenCalledExactlyOnceWith("bluemap maps");
      });

      it("extracts, validates and deduplicates dimension IDs independently of map names", () => {
        expect(
          parseBluemapDimensions(
            "§aMaps loaded by BlueMap:§r\n" +
              " - renamed-map (Mars)\n\u00a0\u00a0\u00a0World: world#ad_astra:mars\n   Last Update: -\n" +
              " - custom-view (Another view)\n   World: world#ad_astra:mars\n" +
              " - default (Overworld)\n   World: world#minecraft:overworld\n" +
              " - orbit (Moon)\n   World: world#example:orbit/moon\n"
          )
        ).toEqual([
          "ad_astra:mars",
          "example:orbit/moon",
          "minecraft:overworld",
        ]);
      });

      it("accepts an explicitly empty map list", () => {
        expect(parseBluemapDimensions("Maps loaded by BlueMap:\n")).toEqual([]);
      });

      it.each([
        "Unknown command",
        "Maps loaded by BlueMap:\n - renamed-map (Mars)",
        "Maps loaded by BlueMap:\n   World: world#example:../outside",
        "Maps loaded by BlueMap:\n   World: unknown-world-format",
      ])(
        "rejects unsupported or invalid metadata instead of inventing dimension IDs",
        (response) => {
          expect(() => parseBluemapDimensions(response)).toThrow();
        }
      );
    });

    it.each([
      "",
      "custom",
      "minecraft:../world",
      "minecraft:foo/../../world",
      "minecraft:/world",
      "minecraft:foo\nchunky cancel",
      "minecraft:foo;reboot",
    ])("rejects unsafe or invalid dimension ID %s", (dimension) => {
      expect(() => v.parse(pregenDimensionSchema, dimension)).toThrow();
    });

    it("starts a selected dimension and refuses to start if world selection fails", async () => {
      const send = vi.fn(async (command: string) => {
        if (command === "chunky world ad_astra:mars")
          return "[Chunky] World changed to ad_astra:mars.";
        if (command === "chunky start")
          return "[Chunky] Task started in ad_astra:mars for the square region.";
        return "Selection updated.";
      });
      await chunkyStart(
        { send },
        { world: "ad_astra:mars", centerX: 0, centerZ: 0, radiusBlocks: 100 }
      );
      expect(send.mock.calls.map(([command]) => command)).toEqual([
        "chunky world ad_astra:mars",
        "chunky shape square",
        "chunky center 0 0",
        "chunky radius 100",
        "chunky start",
      ]);
      send.mockReset();
      send.mockResolvedValue("World ad_astra:mars not found.");
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(
        chunkyStart(
          { send },
          { world: "ad_astra:mars", centerX: 0, centerZ: 0, radiusBlocks: 100 }
        )
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(send).toHaveBeenCalledTimes(1);
      error.mockRestore();
    });

    it("targets pause, resume and cancel at the saved world only", async () => {
      const send = vi.fn(async (command: string) => {
        if (command.startsWith("chunky pause"))
          return "Task paused for ad_astra:mars.";
        if (command.startsWith("chunky continue"))
          return "Task continuing for ad_astra:mars.";
        if (command.startsWith("chunky cancel")) return "Type chunky confirm.";
        return "Task cancelled for ad_astra:mars.";
      });
      await chunkyPause({ send }, "ad_astra:mars");
      await chunkyContinue({ send }, "ad_astra:mars");
      await chunkyCancel({ send }, "ad_astra:mars");
      expect(send.mock.calls.map(([command]) => command)).toEqual([
        "chunky pause ad_astra:mars",
        "chunky continue ad_astra:mars",
        "chunky cancel ad_astra:mars",
        "chunky confirm",
      ]);
    });

    it("does not mix another dimension's completion with the selected task's progress", () => {
      const response =
        "[Chunky] Task finished for minecraft:overworld. Processed: 100 chunks (100.00%)\n" +
        "[Chunky] Task running for ad_astra:mars. Processed: 25 chunks (25.00%), ETA: 0:01:00, Rate: 2.5 cps, Current: 1, 2";
      expect(parseChunkyProgress(response, "ad_astra:mars")).toMatchObject({
        running: true,
        done: false,
        processed: 25,
        percent: 25,
      });
      expect(parseChunkyProgress(response, "minecraft:the_end")).toMatchObject({
        running: false,
        done: false,
        noTasks: true,
        processed: null,
        percent: null,
      });
    });

    it("checks saved custom-dimension progress instead of the overworld", async () => {
      store.task!.dimension = "ad_astra:mars";
      vi.stubGlobal("useDocker", () => ({
        getServer: async () => ({
          running: true,
          volume: "mc-test",
          config: { type: "FORGE" },
        }),
        docker: { getContainer: () => ({ logs }) },
      }));
      withRcon.mockImplementation(async (_event, _id, callback) =>
        callback({
          send: async () =>
            "[Chunky] Task running for minecraft:overworld. Processed: 100 chunks (100.00%)\n[Chunky] Task running for ad_astra:mars. Processed: 75 chunks (75.00%)",
        })
      );
      expect(
        (await reconcilePregenTask(undefined, "mc-test")).task
      ).toMatchObject({
        dimension: "ad_astra:mars",
        state: "running",
        percent: 75,
        processedChunks: 75,
      });
      const customLog = completedLog.replace(
        "for world.",
        "for ad_astra:mars."
      );
      expect(
        findChunkyCompletion(customLog, startedAt, "ad_astra:mars")?.done
      ).toBe(true);
      expect(
        findChunkyCompletion(customLog, startedAt, "minecraft:overworld")
      ).toBeNull();
    });

    it("maps standard dimensions to Paper world names and dimension-specific region directories", () => {
      expect(pregenWorld("minecraft:the_nether", "PAPER", "survival")).toBe(
        "survival_nether"
      );
      expect(pregenWorld("minecraft:the_end", "PAPER", "survival")).toBe(
        "survival_the_end"
      );
      expect(pregenWorld("ad_astra:mars", "FORGE")).toBe("ad_astra:mars");
      expect(pregenRegionRoot("minecraft:overworld", "FORGE")).toBe(
        "world/region"
      );
      expect(pregenRegionRoot("minecraft:the_nether", "FORGE")).toBe(
        "world/DIM-1/region"
      );
      expect(pregenRegionRoot("minecraft:the_end", "FORGE")).toBe(
        "world/DIM1/region"
      );
      expect(
        pregenRegionRoot("minecraft:the_nether", "PAPER", "survival")
      ).toBe("survival_nether/DIM-1/region");
      expect(pregenRegionRoot("ad_astra:mars", "FORGE")).toBe(
        "world/dimensions/ad_astra/mars/region"
      );
      expect(pregenRegionRoot("example:orbit/moon", "FABRIC")).toBe(
        "world/dimensions/example/orbit/moon/region"
      );
    });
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
