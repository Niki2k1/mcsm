import * as v from "valibot";

/**
 * Pre-generation status for a server: whether the type supports it, whether
 * Chunky is installed, and the current task (stored row merged with a live
 * RCON reading when the server is up).
 */
export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );

  const { getServer } = useDocker(event);
  let server: Awaited<ReturnType<typeof getServer>>;
  try {
    server = await getServer(id);
  } catch {
    throw createError({ statusCode: 404, statusMessage: "Server not found" });
  }

  const supported = serverTypeSupportsPregen(server.config?.type);
  const chunkyInstalled =
    supported && hasChunky(server.config?.MODRINTH_PROJECTS);

  let task = server.volume ? await getPregenTask(server.volume) : null;
  let live = false;

  // Best-effort live reading — RCON may be down (server booting, Chunky still
  // downloading, local dev). The stored row is the fallback.
  if (chunkyInstalled && server.volume) {
    try {
      const result = await reconcilePregenTask(event, id);
      task = result.task;
      live = !!(
        result.progress?.running ||
        result.progress?.paused ||
        result.progress?.done
      );
    } catch (error) {
      console.error("[mcsm] Could not refresh pre-generation status:", error);
    }
  }

  return {
    supported,
    chunkyInstalled,
    running: server.running,
    live,
    task,
  };
});
