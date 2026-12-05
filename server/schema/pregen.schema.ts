import * as v from "valibot";
import { isPregenDimension } from "#shared/utils/pregenDimensions";

export const pregenDimensionSchema = v.pipe(
  v.string(),
  v.check(
    isPregenDimension,
    "Use a dimension ID such as minecraft:the_nether or ad_astra:mars"
  )
);
