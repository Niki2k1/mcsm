import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { defaultCreateForm } from "../../app/composables/create-form";
import { serverConfigSchema } from "../../server/schema/server.schema";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildServerSpec,
  CALCITE_ENV_KEYS,
} from "../../server/utils/serverSpec";
import { offlineUuid } from "../../server/utils/minecraft/player-lists";
import {
  CALCITE_IMAGE,
  CALCITE_IMAGE_TAG,
} from "../../shared/utils/serverRuntimes";
import * as bluemap from "../../server/utils/bluemap";
import * as modrinth from "../../server/utils/modrinth";

vi.mock(
  "#shared/utils/voiceChat",
  () => import("../../shared/utils/voiceChat")
);
vi.mock(
  "#shared/utils/serverRuntimes",
  () => import("../../shared/utils/serverRuntimes")
);
vi.mock(
  "#shared/utils/pregenDimensions",
  () => import("../../shared/utils/pregenDimensions")
);

function config(overrides: Record<string, unknown> = {}) {
  return v.parse(serverConfigSchema, {
    ...defaultCreateForm(),
    name: "Spec test",
    domain: "example.com",
    VERSION: { label: "1.21.4", value: "1.21.4" },
    memory: "4GB",
    ...overrides,
  });
}

beforeEach(() => {
  vi.stubGlobal("useRuntimeConfig", () => ({ docker: {}, rcon: {} }));
  vi.stubGlobal("useSecrets", () => ({ getAll: async () => ({}) }));
  // Nitro auto-imports these at runtime; the test has no auto-import layer.
  vi.stubGlobal("serverTypeSupportsBluemap", bluemap.serverTypeSupportsBluemap);
  vi.stubGlobal("BLUEMAP_SLUG", bluemap.BLUEMAP_SLUG);
  vi.stubGlobal("addModrinthProject", modrinth.addModrinthProject);
});
afterEach(() => vi.unstubAllGlobals());

// Locks the itzg contract: extracting runtimes must not change what existing
// servers are recreated with.
describe("buildServerSpec (itzg)", () => {
  it.each(["VANILLA", "PAPER", "FABRIC", "FORGE", "NEOFORGE", "FTBA"])(
    "builds the container spec for %s",
    async (type) => {
      const spec = await buildServerSpec(
        config({
          type,
          operators: [{ name: "Alice", uuid: "a" }],
          whitelist: [{ name: "Bob", uuid: "b" }],
          IDLE_BEHAVIOR: "pause",
          BLUEMAP: true,
        }),
        undefined,
        { newWorld: true }
      );
      expect(spec).toMatchSnapshot();
    }
  );

  it("selects the Java variant tag", async () => {
    const spec = await buildServerSpec(
      config({ type: "FORGE", JAVA_VERSION: "java17" })
    );
    expect(spec.image).toBe("itzg/minecraft-server:java17");
  });
});

describe("buildServerSpec (Calcite)", () => {
  const calcite = (overrides: Record<string, unknown> = {}) =>
    config({ type: "CALCITE", VERSION: null, ...overrides });

  it("runs the pinned Calcite image with a longer stop timeout", async () => {
    const spec = await buildServerSpec(calcite());
    expect(spec.image).toBe(CALCITE_IMAGE);
    expect(spec.stopTimeout).toBe(60);
  });

  it("passes only the settings the Calcite entrypoint applies", async () => {
    const spec = await buildServerSpec(
      calcite({
        BLUEMAP: true,
        USE_AIKAR_FLAGS: true,
        customEnv: [{ key: "FOO", value: "bar" }],
      })
    );
    for (const key of Object.keys(spec.env)) {
      expect(CALCITE_ENV_KEYS).toContain(key);
    }
    expect(spec.env).toMatchObject({ EULA: "true", ENABLE_RCON: "true" });
    expect(spec.env.TYPE).toBeUndefined();
    expect(spec.env.MODRINTH_PROJECTS).toBeUndefined();
  });

  it("ignores idle auto-stop, which only the itzg image implements", async () => {
    const spec = await buildServerSpec(calcite({ IDLE_BEHAVIOR: "stop" }));
    expect(spec.restartPolicy).toBe("unless-stopped");
    expect(spec.env.ENABLE_AUTOSTOP).toBeUndefined();
  });

  it("seeds ops and whitelist as files with UUIDs for a new world", async () => {
    const spec = await buildServerSpec(
      calcite({
        operators: [
          { name: "Notch", uuid: "069a79f444e94726a5befca90e38aaf5" },
        ],
        whitelist: [
          { name: "Notch", uuid: "069a79f4-44e9-4726-a5be-fca90e38aaf5" },
        ],
      }),
      undefined,
      { newWorld: true }
    );
    expect(JSON.parse(spec.env.MCSM_OPS_JSON!)).toEqual([
      {
        uuid: "069a79f4-44e9-4726-a5be-fca90e38aaf5",
        name: "Notch",
        level: 4,
        bypassesPlayerLimit: false,
      },
    ]);
    expect(JSON.parse(spec.env.MCSM_WHITELIST_JSON!)).toEqual([
      { uuid: "069a79f4-44e9-4726-a5be-fca90e38aaf5", name: "Notch" },
    ]);
    expect(spec.env.ENABLE_WHITELIST).toBe("true");
    expect(spec.env.ENFORCE_WHITELIST).toBe("true");
  });

  it("keys offline-mode players by their offline UUID", async () => {
    const spec = await buildServerSpec(
      calcite({
        ONLINE_MODE: false,
        operators: [{ name: "Notch", uuid: "ignored" }],
      }),
      undefined,
      { newWorld: true }
    );
    expect(JSON.parse(spec.env.MCSM_OPS_JSON!)[0].uuid).toBe(
      offlineUuid("Notch")
    );
  });

  it("escapes a two-line MOTD for server.properties", async () => {
    const spec = await buildServerSpec(calcite({ MOTD: "§aLine 1\n§bC:\\x" }));
    expect(spec.env.MOTD).toBe("§aLine 1\\n§bC:\\\\x");
  });

  it("sends switched-off settings explicitly so they don't stick", async () => {
    const spec = await buildServerSpec(calcite({ HARDCORE: false }));
    expect(spec.env).toMatchObject({
      HARDCORE: "false",
      ENABLE_COMMAND_BLOCK: "false",
      RESOURCE_PACK: "",
    });
  });

  it("leaves existing worlds' player lists alone", async () => {
    const spec = await buildServerSpec(
      calcite({ operators: [{ name: "Notch", uuid: "a" }] })
    );
    expect(spec.env.MCSM_OPS_JSON).toBeUndefined();
    expect(spec.env.ENABLE_WHITELIST).toBeUndefined();
  });
});

describe("Calcite image", () => {
  const root = resolve(__dirname, "../../docker/calcite");

  it("pins the same Calcite build MCSM expects", () => {
    const dockerfile = readFileSync(resolve(root, "Dockerfile"), "utf8");
    expect(dockerfile).toContain(`ARG CALCITE_TAG=${CALCITE_IMAGE_TAG}\n`);
  });

  it("has an entrypoint that handles every variable MCSM passes", () => {
    const entrypoint = readFileSync(resolve(root, "entrypoint.sh"), "utf8");
    for (const key of CALCITE_ENV_KEYS) {
      if (key === "TZ") continue; // read by libc, not the entrypoint
      expect(entrypoint, key).toMatch(new RegExp(`\\b${key}\\b`));
    }
  });
});
