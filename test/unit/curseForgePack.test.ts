import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import {
  classifyCurseForgePack,
  readCurseForgePackManifest,
} from "../../server/utils/minecraft/curseForgePack";

const manifest = {
  manifestType: "minecraftModpack",
  name: "Example",
  version: "1",
  files: [
    { projectID: 1, fileID: 11 },
    { projectID: 2, fileID: 22 },
    { projectID: 3, fileID: 33 },
  ],
};

describe("CurseForge creation pack review", () => {
  it("reads client ZIPs and manifests, rejecting ZIPs without a manifest", () => {
    const json = strToU8(JSON.stringify(manifest));
    expect(readCurseForgePackManifest(json, "manifest.json")).toEqual(manifest);
    expect(
      readCurseForgePackManifest(
        zipSync({ "manifest.json": json }),
        "client.zip"
      )
    ).toEqual(manifest);
    expect(() =>
      readCurseForgePackManifest(
        zipSync({ "server.properties": json }),
        "server.zip"
      )
    ).toThrow();
  });

  it("only flags an exact file hash with explicitly unsupported server metadata", () => {
    const result = classifyCurseForgePack(
      manifest.files,
      [
        { id: 1, name: "Client" },
        { id: 2, name: "Optional" },
      ],
      [
        { id: 11, modId: 1, hashes: [{ algo: 1, value: "AAA" }] },
        { id: 22, modId: 2, hashes: [{ algo: 1, value: "bbb" }] },
        { id: 33, modId: 9, hashes: [{ algo: 1, value: "aaa" }] },
      ],
      {
        aaa: {
          id: "a",
          project_id: "client",
          name: "a",
          version_number: "a",
          files: [],
          dependencies: [],
        },
        bbb: {
          id: "b",
          project_id: "optional",
          name: "b",
          version_number: "b",
          files: [],
          dependencies: [],
        },
      },
      [
        {
          id: "client",
          slug: "client",
          title: "Client",
          icon_url: null,
          server_side: "unsupported",
        },
        {
          id: "optional",
          slug: "optional",
          title: "Optional",
          icon_url: null,
          server_side: "optional",
        },
      ]
    );
    expect(result).toEqual([
      { id: 1, name: "Client", serverSide: "unsupported", clientOnly: true },
      { id: 2, name: "Optional", serverSide: "optional", clientOnly: false },
      { id: 3, name: "Project 3", serverSide: "unknown", clientOnly: false },
    ]);
  });
});
