export const DEFAULT_PREGEN_DIMENSION = "minecraft:overworld";

export const PREGEN_DIMENSIONS = [
  { label: "Overworld", value: DEFAULT_PREGEN_DIMENSION },
  { label: "Nether", value: "minecraft:the_nether" },
  { label: "End", value: "minecraft:the_end" },
];

export function isPregenDimension(value: string): boolean {
  return (
    value.length <= 256 &&
    /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value) &&
    value
      .split(/[:/]/)
      .every((part) => part !== "." && part !== ".." && part !== "")
  );
}
