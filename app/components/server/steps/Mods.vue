<template>
  <div class="space-y-4">
    <p class="text-sm text-muted">
      Choose optional Modrinth projects to install when the server starts.
      Modpacks may already include these mods; avoid installing duplicates.
    </p>
    <template v-if="supported">
      <UFormField
        label="BlueMap (3D web map)"
        help="Installs BlueMap and enables the MCSM map integration. Builds are checked against the selected Java version; Latest is checked as Java 17."
      >
        <UCheckbox
          :model-value="form.BLUEMAP"
          @update:model-value="setBluemap"
        />
      </UFormField>
      <UFormField label="Chunky" help="Pre-generate world chunks from MCSM.">
        <UCheckbox
          :model-value="hasModrinthProject(form.MODRINTH_PROJECTS, 'chunky')"
          @update:model-value="setProject('chunky', $event)"
        />
      </UFormField>
      <UFormField
        v-if="form.type !== 'PAPER'"
        label="Distant Horizons"
        help="Install the server component for distant terrain."
      >
        <UCheckbox
          :model-value="
            hasModrinthProject(form.MODRINTH_PROJECTS, 'distanthorizons')
          "
          @update:model-value="setProject('distanthorizons', $event)"
        />
      </UFormField>

      <UAlert
        v-if="form.BLUEMAP && (!loader || !form.VERSION)"
        color="warning"
        variant="soft"
        description="Automatic BlueMap selection needs an explicit Minecraft version and loader. Otherwise enter an exact bluemap:version below."
      />
      <UFormField
        label="Modrinth projects"
        help="Comma-separated project slugs or slug:version. For modpacks without a known loader or game version, check explicit BlueMap versions yourself. Other mods are not checked for Java compatibility."
      >
        <UInput
          v-model="projects"
          placeholder="chunky, bluemap:5.3-forge-1.20"
          class="w-full font-mono"
        />
      </UFormField>

      <UFormField
        label="Search Modrinth"
        help="Results match the selected loader and Minecraft version; verify their Java requirements."
      >
        <UInput
          v-model="query"
          :disabled="!loader || !form.VERSION"
          placeholder="Search for another mod or plugin"
          icon="i-heroicons-magnifying-glass-20-solid"
          class="w-full"
        />
      </UFormField>
      <p v-if="!loader || !form.VERSION" class="text-xs text-muted">
        Choose an explicit Minecraft version and supported loader to search.
      </p>
      <p v-if="searching" class="text-sm text-muted">Searching Modrinth…</p>
      <UAlert
        v-if="searchError"
        color="error"
        variant="soft"
        :description="searchError"
      />
      <p
        v-if="searched && !searching && !results.length && !searchError"
        class="text-sm text-muted"
      >
        No compatible projects found.
      </p>
      <div
        v-for="hit in results"
        :key="hit.project_id"
        class="flex items-center gap-3 rounded-lg bg-elevated p-3"
      >
        <div class="min-w-0 flex-1">
          <p class="font-semibold">{{ hit.title }}</p>
          <p class="text-xs text-muted">{{ hit.description }}</p>
        </div>
        <UButton
          size="xs"
          :disabled="hasModrinthProject(form.MODRINTH_PROJECTS, hit.slug)"
          @click="addResult(hit.slug)"
        >
          {{
            hasModrinthProject(form.MODRINTH_PROJECTS, hit.slug)
              ? "Added"
              : "Add"
          }}
        </UButton>
      </div>
    </template>
    <p v-else class="text-sm text-muted">
      This server type does not support Modrinth project installation here.
    </p>
  </div>
</template>

<script setup lang="ts">
import {
  addModrinthProject,
  hasModrinthProject,
  removeModrinthProject,
} from "#shared/utils/modrinthProjects";
import { errorMessage } from "~/utils/errors";

type SearchHit = {
  project_id: string;
  slug: string;
  title: string;
  description: string;
};

const form = useCreateForm();
const supported = computed(() =>
  ["PAPER", "FABRIC", "FORGE", "NEOFORGE", "AUTO_CURSEFORGE"].includes(
    form.value.type ?? ""
  )
);
const loader = computed(() => {
  switch (form.value.type) {
    case "PAPER":
      return "paper";
    case "FORGE":
      return "forge";
    case "FABRIC":
      return "fabric";
    case "NEOFORGE":
      return "neoforge";
    default:
      return null;
  }
});
const projects = computed({
  get: () => form.value.MODRINTH_PROJECTS ?? "",
  set: (value: string) => {
    form.value.MODRINTH_PROJECTS = value;
    form.value.BLUEMAP = hasModrinthProject(value, "bluemap");
  },
});

function setProject(slug: string, checked: boolean | "indeterminate") {
  projects.value =
    checked === true
      ? addModrinthProject(projects.value, slug)
      : removeModrinthProject(projects.value, slug);
}
function setBluemap(checked: boolean | "indeterminate") {
  form.value.BLUEMAP = checked === true;
  setProject("bluemap", checked);
}
function addResult(slug: string) {
  if (slug.toLowerCase() === "bluemap") setBluemap(true);
  else setProject(slug, true);
}

const query = ref("");
const results = ref<SearchHit[]>([]);
const searching = ref(false);
const searched = ref(false);
const searchError = ref("");
let searchId = 0;
async function search() {
  const id = ++searchId;
  const text = query.value.trim();
  const currentLoader = loader.value;
  const version = form.value.VERSION?.label;
  results.value = [];
  searched.value = false;
  searchError.value = "";
  if (!text || !currentLoader || !version) {
    searching.value = false;
    return;
  }
  searching.value = true;
  try {
    const response = await $fetch<{ hits: SearchHit[] }>(
      "/api/admin/modrinth-search",
      {
        query: { query: text, loader: currentLoader, version },
      }
    );
    if (id !== searchId) return;
    results.value = response.hits;
    searched.value = true;
  } catch (error) {
    if (id === searchId)
      searchError.value = errorMessage(error, "Search failed.");
  } finally {
    if (id === searchId) searching.value = false;
  }
}
watchDebounced([query, loader, () => form.value.VERSION?.label], search, {
  debounce: 300,
});
</script>
