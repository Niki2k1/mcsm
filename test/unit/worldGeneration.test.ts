import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { defaultCreateForm } from "../../app/composables/create-form";
import { levelTypeOptions } from "../../app/utils/world-generation";
import { serverConfigSchema } from "../../server/schema/server.schema";
import { buildServerSpec } from "../../server/utils/serverSpec";

vi.mock("#shared/utils/voiceChat", async () => {
  return import("../../shared/utils/voiceChat");
});
vi.mock("#shared/utils/serverRuntimes", async () => {
  return import("../../shared/utils/serverRuntimes");
});

function input(overrides: Record<string, unknown> = {}) {
  return {
    ...defaultCreateForm(),
    type: "VANILLA",
    name: "World test",
    domain: "mc.example.com",
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal("useRuntimeConfig", () => ({}));
  vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
});

afterEach(() => vi.unstubAllGlobals());

describe("world generation configuration", () => {
  it.each([
    "9223372036854775807",
    "-9223372036854775808",
    "9007199254740993",
    "0",
    "00042",
    "Mój świat",
    "  text seed  ",
    " ",
  ])(
    "preserves seed %j through JSON, validation, labels and env",
    async (seed) => {
      const request = JSON.parse(JSON.stringify(input({ SEED: seed })));
      const config = v.parse(serverConfigSchema, request);
      const spec = await buildServerSpec(config);

      expect(config.SEED).toBe(seed);
      expect(spec.env.SEED).toBe(seed);
      expect(JSON.parse(spec.labels["mcsm.config"]!).SEED).toBe(seed);
    }
  );

  it.each([null, "", undefined])(
    "omits an unset seed %j from env",
    async (seed) => {
      const config = v.parse(serverConfigSchema, input({ SEED: seed }));
      const spec = await buildServerSpec(config);
      expect(spec.env).not.toHaveProperty("SEED");
    }
  );

  it.each([0, 42, "x".repeat(101)])("rejects invalid seed %j", (seed) => {
    expect(v.safeParse(serverConfigSchema, input({ SEED: seed })).success).toBe(
      false
    );
  });

  it("accepts a seed at the existing length limit", () => {
    expect(
      v.parse(serverConfigSchema, input({ SEED: "x".repeat(100) })).SEED
    ).toHaveLength(100);
  });

  it("retains defaults for a new form and legacy configs", async () => {
    expect(defaultCreateForm()).toMatchObject({
      SEED: null,
      LEVEL_TYPE: "minecraft:normal",
      GENERATE_STRUCTURES: true,
    });
    const legacy = input();
    Reflect.deleteProperty(legacy, "SEED");
    Reflect.deleteProperty(legacy, "LEVEL_TYPE");
    Reflect.deleteProperty(legacy, "GENERATE_STRUCTURES");
    const config = v.parse(serverConfigSchema, legacy);
    expect(config).toMatchObject({
      SEED: null,
      LEVEL_TYPE: "minecraft:normal",
      GENERATE_STRUCTURES: true,
    });
    const spec = await buildServerSpec(config);
    expect(spec.env).not.toHaveProperty("LEVEL_TYPE");
    expect(spec.env.GENERATE_STRUCTURES).toBe("true");
  });

  it.each(levelTypeOptions)(
    "supports the $label option in the backend",
    async ({ value }) => {
      const config = v.parse(serverConfigSchema, input({ LEVEL_TYPE: value }));
      const spec = await buildServerSpec(config);
      expect(JSON.parse(spec.labels["mcsm.config"]!).LEVEL_TYPE).toBe(value);
      expect(spec.env.LEVEL_TYPE).toBe(
        value === "minecraft:normal" ? undefined : value
      );
    }
  );

  it.each(serverConfigSchema.entries.type.options)(
    "passes generation settings for %s without changing world identity",
    async (type) => {
      const config = v.parse(
        serverConfigSchema,
        input({ type, SEED: "0", GENERATE_STRUCTURES: false })
      );
      const spec = await buildServerSpec(config, undefined, { newWorld: true });
      const edited = await buildServerSpec({ ...config, SEED: "another seed" });
      expect(spec.env.SEED).toBe("0");
      expect(spec.env.GENERATE_STRUCTURES).toBe("false");
      expect(JSON.parse(spec.labels["mcsm.config"]!).GENERATE_STRUCTURES).toBe(
        false
      );
      expect(edited.volume).toBe(spec.volume);
      expect(edited.name).toBe(spec.name);
      expect(edited.env.LEVEL).toBe(spec.env.LEVEL);
    }
  );
});
