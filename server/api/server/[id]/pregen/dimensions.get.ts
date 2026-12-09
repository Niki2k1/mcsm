import * as v from "valibot";

/**
 * Extra dimensions to offer for pre-generation, taken from the maps BlueMap
 * is configured for. Empty when BlueMap or Chunky is not part of the server.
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

  const projects = server.config?.MODRINTH_PROJECTS;
  if (
    !server.volume ||
    !serverTypeSupportsPregen(server.config?.type) ||
    !hasChunky(projects) ||
    !(server.config?.BLUEMAP || hasBluemap(projects))
  ) {
    return { dimensions: [] };
  }

  return {
    dimensions: await listBluemapDimensions(id, server.config?.type),
  };
});
