import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import * as v from "valibot";
import { defaultCreateForm } from "../../app/composables/create-form";
import { serverConfigSchema } from "../../server/schema/server.schema";
import type { ServerConfig } from "../../server/schema/server.schema";

const event = {} as H3Event;
let current: ServerConfig;
let body: unknown;
let saved: ServerConfig | undefined;
let handler: (event: H3Event) => Promise<unknown>;
const recreate = vi.fn(
  async (
    _event: H3Event,
    _id: string,
    update: (config: ServerConfig) => ServerConfig
  ) => {
    saved = update(current);
    return { id: "server", name: saved.name, domain: saved.domain };
  }
);

beforeAll(async () => {
  vi.stubGlobal("defineEventHandler", (fn: typeof handler) => fn);
  vi.stubGlobal("getValidatedRouterParams", async () => ({ id: "server" }));
  vi.stubGlobal(
    "readValidatedBody",
    async (_event: H3Event, validate: (input: unknown) => unknown) =>
      validate(body)
  );
  vi.stubGlobal(
    "createError",
    (error: { statusCode: number; statusMessage: string }) =>
      Object.assign(new Error(error.statusMessage), error)
  );
  vi.stubGlobal("recreateServer", recreate);
  handler = (await import("../../server/api/server/[id]/mod-settings.put"))
    .default;
});

beforeEach(() => {
  vi.clearAllMocks();
  current = v.parse(serverConfigSchema, {
    ...defaultCreateForm(),
    type: "AUTO_CURSEFORGE",
    name: "Test",
    domain: "example.test",
    memory: "8GB",
    MODRINTH_PROJECTS: "chunky",
    CF_EXCLUDE_MODS: "123,456",
  });
  body = {
    type: "AUTO_CURSEFORGE",
    original: { projects: "chunky", exclusions: "123" },
    draft: { projects: "", exclusions: "123" },
  };
  saved = undefined;
});

describe("mod settings update", () => {
  it("merges edited fields into the latest config and preserves empty projects", async () => {
    await handler(event);
    expect(saved).toMatchObject({
      memory: "8GB",
      MODRINTH_PROJECTS: "",
      CF_EXCLUDE_MODS: "123,456",
    });
  });

  it("rejects a conflicting change to a field being edited", async () => {
    current.MODRINTH_PROJECTS = "lithium";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(saved).toBeUndefined();
  });

  it("rejects a concurrent variant change", async () => {
    current.type = "FABRIC";
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(saved).toBeUndefined();
  });
});
