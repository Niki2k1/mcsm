import type { CreateForm } from "../composables/create-form";

export const levelTypeOptions: {
  label: string;
  value: CreateForm["LEVEL_TYPE"];
}[] = [
  { label: "Default", value: "minecraft:normal" },
  { label: "Superflat", value: "minecraft:flat" },
  { label: "Large Biomes", value: "minecraft:large_biomes" },
  { label: "Amplified", value: "minecraft:amplified" },
  { label: "Single Biome", value: "minecraft:single_biome_surface" },
];
