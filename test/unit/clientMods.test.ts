import { describe, expect, it } from "vitest";
import {
  classifyClientMods,
  curseForgeModNames,
} from "../../server/utils/minecraft/clientMods";
import type {
  ModrinthProject,
  ModrinthVersion,
} from "../../server/utils/minecraft/modrinth-api";

function version(projectId: string): ModrinthVersion {
  return {
    id: "version",
    project_id: projectId,
    name: "version",
    version_number: "1",
    files: [],
    dependencies: [],
  };
}

function project(
  id: string,
  side?: ModrinthProject["server_side"]
): ModrinthProject {
  return { id, slug: id, title: id, icon_url: null, server_side: side };
}

describe("CurseForge client mod inspection", () => {
  it("uses only root mod jars listed in the installed pack manifest", () => {
    expect([
      ...curseForgeModNames(
        Buffer.from(
          JSON.stringify({
            files: [
              "mods/client.jar",
              "mods/sub/nested.jar",
              "config/a.jar",
              "mods/folder/../other.jar",
            ],
          })
        )
      ),
    ]).toEqual(["client.jar"]);
    expect(() => curseForgeModNames(Buffer.from("{}"))).toThrow();
  });

  it("only flags identified modpack jars explicitly marked client-only", () => {
    const result = classifyClientMods(
      {
        "client.jar": "a",
        "server.jar": "b",
        "unknown.jar": "c",
        "extra.jar": "d",
      },
      new Set(["client.jar", "server.jar", "unknown.jar"]),
      { a: version("client"), b: version("server") },
      [project("client", "unsupported"), project("server", "required")]
    );
    expect(result).toEqual([
      {
        name: "client.jar",
        project: "client",
        clientOnly: true,
        serverSide: "unsupported",
      },
      {
        name: "server.jar",
        project: "server",
        clientOnly: false,
        serverSide: "required",
      },
      {
        name: "unknown.jar",
        project: null,
        clientOnly: false,
        serverSide: "unknown",
      },
    ]);
  });

  it("does not flag optional or missing side metadata", () => {
    expect(
      classifyClientMods(
        { "optional.jar": "a", "missing.jar": "b" },
        new Set(["optional.jar", "missing.jar"]),
        { a: version("optional"), b: version("missing") },
        [project("optional", "optional"), project("missing")]
      ).map(({ name, clientOnly, serverSide }) => ({
        name,
        clientOnly,
        serverSide,
      }))
    ).toEqual([
      { name: "missing.jar", clientOnly: false, serverSide: "unknown" },
      { name: "optional.jar", clientOnly: false, serverSide: "optional" },
    ]);
  });
});
