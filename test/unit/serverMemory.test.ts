import { afterEach, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { defaultCreateForm } from "../../app/composables/create-form";
import { serverConfigSchema } from "../../server/schema/server.schema";
import { buildServerSpec, parseMemory } from "../../server/utils/serverSpec";

vi.mock(
  "#shared/utils/voiceChat",
  () => import("../../shared/utils/voiceChat")
);
vi.mock(
  "#shared/utils/serverRuntimes",
  () => import("../../shared/utils/serverRuntimes")
);

const GiB = 1024 ** 3;

function config(overrides: Record<string, unknown> = {}) {
  return v.parse(serverConfigSchema, {
    ...defaultCreateForm(),
    type: "VANILLA",
    name: "Memory test",
    domain: "example.com",
    ...overrides,
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("server memory", () => {
  it("preserves the default cap for configs stored before these settings existed", () => {
    const legacy = config({
      memoryOverhead: undefined,
      unlimitedMemory: undefined,
    });
    expect(legacy.memoryOverhead).toBe(1);
    expect(legacy.unlimitedMemory).toBe(false);
    expect(parseMemory(legacy.memory)).toEqual({
      heap: "2G",
      limitBytes: 3 * GiB,
    });
  });

  it.each([0, 2.5, 8])(
    "adds %s GiB of overhead without enlarging the heap",
    (overhead) => {
      expect(parseMemory("16GB", overhead)).toEqual({
        heap: "16G",
        limitBytes: (16 + overhead) * GiB,
      });
    }
  );

  it("overrides overhead with an explicit uncapped Docker limit, keeping the heap", () => {
    expect(parseMemory("16GB", 8, true)).toEqual({
      heap: "16G",
      limitBytes: 0,
    });
    expect(parseMemory("16GB", 8, false).limitBytes).toBe(24 * GiB);
  });

  it.each([-1, 64.5, 1e10, 1e300, NaN, Infinity, "2", null])(
    "rejects invalid overhead %s",
    (memoryOverhead) => {
      expect(() => config({ memoryOverhead })).toThrow();
    }
  );

  it("accepts overhead up to the cap", () => {
    expect(config({ memoryOverhead: 64 }).memoryOverhead).toBe(64);
  });

  it("rejects a heap size whose container limit Docker could not represent", () => {
    expect(config({ memory: "9999GB" }).memory).toBe("9999GB");
    expect(() => config({ memory: "99999999999GB" })).toThrow();
  });

  it("rejects a non-boolean uncapped override", () => {
    expect(() => config({ unlimitedMemory: "true" })).toThrow();
  });

  it.each([false, true])(
    "builds and persists a container spec with uncapped=%s",
    async (unlimitedMemory) => {
      vi.stubGlobal("useRuntimeConfig", () => ({ docker: {}, rcon: {} }));
      vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
      const data = config({
        memory: "16GB",
        memoryOverhead: 2.5,
        unlimitedMemory,
      });
      const spec = await buildServerSpec(data);
      expect(spec.env.MEMORY).toBe("16G");
      expect(spec.memoryBytes).toBe(unlimitedMemory ? 0 : 18.5 * GiB);
      expect(JSON.parse(spec.labels["mcsm.config"]!)).toMatchObject({
        memoryOverhead: 2.5,
        unlimitedMemory,
      });
    }
  );
});
