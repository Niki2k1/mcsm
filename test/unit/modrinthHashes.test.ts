import { afterEach, expect, it, vi } from "vitest";
import { identifyHashes } from "../../server/utils/minecraft/modrinth-api";

afterEach(() => vi.unstubAllGlobals());

it("identifies large packs in bounded batches without losing matches", async () => {
  const fetch = vi.fn(
    async (_url: string, options: { body: { hashes: string[] } }) =>
      Object.fromEntries(
        options.body.hashes.map((hash) => [hash, { id: hash }])
      )
  );
  vi.stubGlobal("$fetch", fetch);
  const hashes = Array.from({ length: 201 }, (_, index) => `hash-${index}`);
  const result = await identifyHashes([...hashes, hashes[0]!]);
  expect(
    fetch.mock.calls.map(([, options]) => options.body.hashes.length)
  ).toEqual([100, 100, 1]);
  expect(Object.keys(result)).toHaveLength(201);
});
