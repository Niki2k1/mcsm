import { fromBuffer, type Entry, type ZipFile } from "yauzl";

const MAX_ENTRIES = 100_000;
const MAX_EXPANDED = 512 * 1024 * 1024;
const MAX_NESTING = 3;

function openZip(bytes: Buffer): Promise<ZipFile> {
  return new Promise((resolve, reject) =>
    fromBuffer(bytes, { lazyEntries: true, autoClose: false }, (error, zip) => {
      if (error || !zip) reject(error ?? new Error("Cannot inspect mod JAR"));
      else resolve(zip);
    })
  );
}

function nextEntry(zip: ZipFile): Promise<Entry | null> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      zip.removeListener("entry", entry);
      zip.removeListener("end", end);
      zip.removeListener("error", fail);
    };
    const entry = (value: Entry) => {
      cleanup();
      resolve(value);
    };
    const end = () => {
      cleanup();
      resolve(null);
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    zip.once("entry", entry);
    zip.once("end", end);
    zip.once("error", fail);
    zip.readEntry();
  });
}

async function entryBytes(zip: ZipFile, entry: Entry, limit: number) {
  const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) =>
    zip.openReadStream(entry, (error, value) =>
      error || !value
        ? reject(error ?? new Error("Cannot read mod JAR"))
        : resolve(value)
    )
  );
  const chunks: Buffer[] = [];
  let retained = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk);
    if (retained < limit) {
      const part = bytes.subarray(0, limit - retained);
      chunks.push(part);
      retained += part.length;
    }
  }
  return Buffer.concat(chunks);
}

/** Check loadable class files, including embedded JARs and multi-release variants. */
export async function jarSupportsJava(bytes: Uint8Array, javaVersion: number) {
  const state = { entries: 0, expanded: 0, classes: 0 };
  async function check(data: Buffer, depth: number): Promise<boolean> {
    const zip = await openZip(data);
    try {
      for (
        let entry = await nextEntry(zip);
        entry;
        entry = await nextEntry(zip)
      ) {
        if (++state.entries > MAX_ENTRIES)
          throw new Error("Mod JAR contains too many entries");
        state.expanded += entry.uncompressedSize;
        if (state.expanded > MAX_EXPANDED)
          throw new Error("Mod JAR expands beyond inspection limit");
        const multiRelease = /^META-INF\/versions\/(\d+)\//i.exec(
          entry.fileName
        );
        if (multiRelease && Number(multiRelease[1]) > javaVersion) continue;
        if (entry.fileName.endsWith(".class")) {
          const header = await entryBytes(zip, entry, 8);
          if (header.length !== 8 || header.readUInt32BE(0) !== 0xcafebabe)
            throw new Error("Mod JAR contains an invalid class file");
          state.classes++;
          if (
            header.readUInt16BE(4) === 0xffff ||
            header.readUInt16BE(6) > javaVersion + 44
          )
            return false;
        } else if (entry.fileName.toLowerCase().endsWith(".jar")) {
          if (depth >= MAX_NESTING)
            throw new Error("Mod JAR nesting exceeds inspection limit");
          if (entry.uncompressedSize > 100 * 1024 * 1024)
            throw new Error("Embedded mod JAR exceeds inspection limit");
          const nested = await entryBytes(zip, entry, entry.uncompressedSize);
          if (!(await check(nested, depth + 1))) return false;
        }
      }
      return true;
    } finally {
      zip.close();
    }
  }
  return (await check(Buffer.from(bytes), 0)) && state.classes > 0;
}
