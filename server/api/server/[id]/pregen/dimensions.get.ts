import * as v from "valibot";

export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );
  const server = await useDocker(event).getServer(id);
  const projects = server.config?.MODRINTH_PROJECTS;
  if (
    !server.running ||
    !serverTypeSupportsPregen(server.config?.type) ||
    !hasChunky(projects) ||
    !(server.config?.BLUEMAP || hasBluemap(projects))
  ) {
    return { dimensions: [] };
  }

  const dimensions = await withRcon(event, id, async (rcon) =>
    parseBluemapDimensions(await rcon.send("bluemap maps"))
  );
  return { dimensions };
});
