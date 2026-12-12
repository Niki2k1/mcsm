/**
 * How a server type is run. Most types are run by the itzg image, which
 * downloads and configures the server from env vars; Calcite is a native
 * server (no JVM) in MCSM's own image (docker/calcite), which speaks the same
 * env names for the settings it supports.
 *
 * Feature gates that depend on the mod/plugin loader (Modrinth, BlueMap,
 * pre-generation, voice chat) stay per type; this covers what depends on the
 * runtime itself.
 */
export type ServerRuntime = "itzg" | "calcite";

/**
 * Calcite build baked into the MCSM Calcite image, which is published under
 * this tag. Must match CALCITE_TAG in docker/calcite/Dockerfile.
 */
export const CALCITE_IMAGE_TAG = "nightly-2026-12-12";
export const CALCITE_IMAGE = `ghcr.io/niki2k1/mcsm-calcite:${CALCITE_IMAGE_TAG}`;
/** The one Minecraft version that Calcite build serves. */
export const CALCITE_MINECRAFT_VERSION = "26.4";

export type RuntimeFeatures = {
  /** Version picker: off when the image ships exactly one version. */
  versionSelect: boolean;
  /** JVM settings: Java version, Aikar flags. */
  java: boolean;
  /** Auto-pause / auto-stop when nobody plays (itzg's watchdogs). */
  idleBehavior: boolean;
  /** Free-form env vars only mean something to the itzg image. */
  customEnv: boolean;
  /** Seconds `docker stop` waits for the world to be saved. */
  stopTimeout: number;
};

const FEATURES: Record<ServerRuntime, RuntimeFeatures> = {
  itzg: {
    versionSelect: true,
    java: true,
    idleBehavior: true,
    customEnv: true,
    stopTimeout: 10,
  },
  calcite: {
    versionSelect: false,
    java: false,
    idleBehavior: false,
    customEnv: false,
    // Calcite's docs recommend it: the default 10 s can cut off saving a
    // large world.
    stopTimeout: 60,
  },
};

export function serverRuntime(type: string | null | undefined): ServerRuntime {
  return type === "CALCITE" ? "calcite" : "itzg";
}

export function runtimeFeatures(
  type: string | null | undefined
): RuntimeFeatures {
  return FEATURES[serverRuntime(type)];
}
