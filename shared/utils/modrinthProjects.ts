export function parseModrinthProjects(projects: string | null | undefined) {
  return (projects ?? "")
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

export function hasModrinthProject(
  projects: string | null | undefined,
  slug: string
) {
  return parseModrinthProjects(projects).some(
    (token) => token.split(":")[0]?.toLowerCase() === slug.toLowerCase()
  );
}

export function addModrinthProject(
  projects: string | null | undefined,
  slug: string
) {
  if (hasModrinthProject(projects, slug)) return projects ?? slug;
  return [...parseModrinthProjects(projects), slug].join(",");
}

export function removeModrinthProject(
  projects: string | null | undefined,
  slug: string
) {
  return parseModrinthProjects(projects)
    .filter(
      (token) => token.split(":")[0]?.toLowerCase() !== slug.toLowerCase()
    )
    .join(",");
}
