import type { ServerConfig } from "../../schema/server.schema";
import { parseModrinthProjects } from "../../../shared/utils/modrinthProjects";
import { jarSupportsJava } from "./javaCompatibility";
import {
  downloadVersionJar,
  findCompatibleVersions,
  modrinthLoader,
} from "./modrinth-api";

/** Pin automatically managed BlueMap to a build the chosen JVM can load. */
export async function resolveBluemapVersion(data: ServerConfig) {
  const projects = parseModrinthProjects(data.MODRINTH_PROJECTS);
  const matching = projects
    .map((token, index) => ({ token, index }))
    .filter(({ token }) => token.split(":")[0]?.toLowerCase() === "bluemap");
  if (
    (!data.BLUEMAP && matching.length === 0) ||
    !["PAPER", "FABRIC", "FORGE", "NEOFORGE", "AUTO_CURSEFORGE"].includes(
      data.type ?? ""
    )
  )
    return data;
  if (
    matching.length > 1 ||
    (matching[0] && !/^bluemap(?::[\w.+-]+)?$/i.test(matching[0].token))
  ) {
    throw createError({
      statusCode: 409,
      statusMessage:
        "Specify BlueMap only once, as bluemap or bluemap:exact-version",
    });
  }
  const index = matching[0]?.index ?? -1;
  const requested = matching[0]?.token.split(":")[1];
  if (requested && /^(?:latest|release|beta|alpha)$/i.test(requested)) {
    throw createError({
      statusCode: 409,
      statusMessage: "Specify an exact BlueMap version, not a release channel",
    });
  }

  const loader = modrinthLoader(data.type);
  const gameVersion = data.VERSION?.label;
  if (!loader || !gameVersion) {
    if (requested) return data;
    throw createError({
      statusCode: 409,
      statusMessage:
        "Select a Minecraft version and supported loader, or specify an exact BlueMap version in Modrinth Projects",
    });
  }
  const javaVersion =
    data.JAVA_VERSION === "java8-multiarch"
      ? 8
      : data.JAVA_VERSION === "java11"
        ? 11
        : data.JAVA_VERSION === "java21"
          ? 21
          : 17;
  const versions = await findCompatibleVersions("bluemap", loader, gameVersion);
  const candidates = requested
    ? versions.filter(
        (version) =>
          version.version_number === requested || version.id === requested
      )
    : versions.slice(0, 20);
  for (const version of candidates) {
    if (!/^[\w.+-]+$/.test(version.version_number)) continue;
    const jar = await downloadVersionJar(version);
    if (await jarSupportsJava(jar.data, javaVersion)) {
      const selected = `bluemap:${version.version_number}`;
      if (index < 0) projects.push(selected);
      else projects[index] = selected;
      return { ...data, MODRINTH_PROJECTS: projects.join(",") };
    }
  }
  throw createError({
    statusCode: 409,
    statusMessage: `No compatible${requested ? ` BlueMap ${requested}` : " BlueMap"} build found for ${loader} ${gameVersion} and Java ${javaVersion}. Select another Java version or BlueMap build.`,
  });
}
