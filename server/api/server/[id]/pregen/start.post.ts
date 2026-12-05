import * as v from "valibot";
import { pregenDimensionSchema } from "../../../../schema/pregen.schema";
import { DEFAULT_PREGEN_DIMENSION } from "#shared/utils/pregenDimensions";

/**
 * Start a pre-generation task: select the dimension, set center/radius, and
 * kick off Chunky. The stored task row is reset to a fresh running state.
 */
export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(
    event,
    v.parser(v.object({ id: v.string() }))
  );
  const { radius, centerX, centerZ, dimension } = await readValidatedBody(
    event,
    v.parser(
      v.object({
        dimension: v.optional(pregenDimensionSchema, DEFAULT_PREGEN_DIMENSION),
        radius: v.pipe(
          v.number(),
          v.integer(),
          v.minValue(100),
          v.maxValue(100_000)
        ),
        centerX: v.optional(
          v.pipe(
            v.number(),
            v.integer(),
            v.minValue(-30_000_000),
            v.maxValue(30_000_000)
          ),
          0
        ),
        centerZ: v.optional(
          v.pipe(
            v.number(),
            v.integer(),
            v.minValue(-30_000_000),
            v.maxValue(30_000_000)
          ),
          0
        ),
      })
    )
  );

  const { getServer } = useDocker(event);
  let server: Awaited<ReturnType<typeof getServer>>;
  try {
    server = await getServer(id);
  } catch {
    throw createError({ statusCode: 404, statusMessage: "Server not found" });
  }

  if (
    !serverTypeSupportsPregen(server.config?.type) ||
    !hasChunky(server.config?.MODRINTH_PROJECTS)
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: "Pre-generation is not enabled for this server",
    });
  }
  if (!server.volume) {
    throw createError({ statusCode: 404, statusMessage: "Server not found" });
  }

  const startedAt = Date.now();
  const world = pregenWorld(
    dimension,
    server.config?.type,
    server.config?.LEVEL
  );
  const response = await withRcon(event, id, (rcon) =>
    chunkyStart(rcon, { centerX, centerZ, radiusBlocks: radius, world })
  );

  const { totalChunks } = radiusToChunkCount(radius);
  const task = await upsertPregenTask(server.volume, {
    state: "running",
    dimension,
    radius,
    centerX,
    centerZ,
    totalChunks,
    processedChunks: 0,
    percent: 0,
    rate: null,
    etaSeconds: null,
    currentX: null,
    currentZ: null,
    startedAt,
    completedAt: null,
  });

  await recordActivity(
    server.volume,
    "pregen-started",
    `${dimension}: radius ${radius.toLocaleString()} blocks around ${centerX}, ${centerZ}`
  );

  return { response, task };
});
