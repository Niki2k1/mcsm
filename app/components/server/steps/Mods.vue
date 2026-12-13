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
      <template v-if="form.BLUEMAP">
        <div
          v-if="form.type === 'AUTO_CURSEFORGE'"
          class="grid gap-3 sm:grid-cols-2"
        >
          <UFormField
            label="Modpack loader"
            help="Choose the loader used by this CurseForge pack."
          >
            <USelectMenu
              v-model="packLoader"
              :items="loaderOptions"
              value-key="value"
              class="w-full"
              placeholder="Choose loader"
            />
          </UFormField>
          <UFormField
            label="Modpack Minecraft version"
            help="Choose the version used by this pack."
          >
            <USelectMenu
              v-model="packGameVersion"
              :items="minecraftVersions"
              value-key="label"
              class="w-full"
              placeholder="Choose Minecraft version"
            />
          </UFormField>
        </div>
        <UFormField
          label="BlueMap version"
          help="The newest compatible build is selected by default. Minecraft versions are shown for each build."
        >
          <USelectMenu
            :model-value="selectedBluemap"
            :items="bluemapOptions"
            value-key="value"
            :loading="loadingBluemap"
            :disabled="
              !bluemapLoader ||
              !bluemapGameVersion ||
              loadingBluemap ||
              !!bluemapError
            "
            :placeholder="
              loadingBluemap
                ? 'Checking Java compatibility…'
                : 'Choose a BlueMap version'
            "
            class="w-full"
            @update:model-value="selectBluemap"
          />
        </UFormField>
        <p
          v-if="!bluemapLoader || !bluemapGameVersion"
          class="text-xs text-muted"
        >
          Choose a Minecraft version and loader to see compatible BlueMap
          builds.
        </p>
        <p v-else-if="bluemapTruncated" class="text-xs text-muted">
          Showing the newest 20 compatible builds and the current selection.
        </p>
        <UAlert
          v-if="bluemapError"
          color="error"
          variant="soft"
          :description="bluemapError"
        />
        <UAlert
          v-else-if="bluemapLoaded && !bluemapOptions.length"
          color="warning"
          variant="soft"
          description="No BlueMap builds match this loader, Minecraft version and Java version."
        />
      </template>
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

      <template v-if="form.type === 'AUTO_CURSEFORGE'">
        <UFormField
          label="Exclude CurseForge mods"
          help="Project slugs or IDs, separated by commas. Exclusions are retained if you change packs; files bundled in overrides are not covered."
        >
          <UInput
            v-model="excludedMods"
            placeholder="sodium, 123456"
            class="w-full font-mono"
          />
        </UFormField>
        <UFormField
          label="Review client-pack mods"
          help="Scan the selected CurseForge pack to identify possible client-only mods. Requires the CurseForge API key in Admin → Secrets."
        >
          <UButton
            :disabled="scanningPack || !form.CF_SLUG"
            :loading="scanningPack"
            @click="scanSelectedPack"
          >
            Scan selected modpack
          </UButton>
        </UFormField>
        <UFormField
          label="Or upload a client pack"
          help="If automatic download is unavailable, upload the matching client-pack ZIP or manifest.json."
        >
          <UInput
            type="file"
            accept=".zip,.json,application/zip,application/json"
            :disabled="scanningPack"
            @change="scanUploadedPack"
          />
        </UFormField>
        <p v-if="scanningPack" class="text-sm text-muted">
          Checking pack mods…
        </p>
        <UAlert
          v-if="packError"
          color="error"
          variant="soft"
          :description="packError"
        />
        <template v-if="packScan">
          <UAlert
            color="info"
            variant="soft"
            :description="
              packScan.source
                ? `Review ${packScan.name} ${packScan.version} (${packScan.source.fileName}, file ID ${packScan.source.fileId}). Modrinth metadata may be incomplete or incorrect; unknown mods are never selected automatically.`
                : `Review ${packScan.name} ${packScan.version}. Match this to the pack and file chosen above. Modrinth metadata may be incomplete or incorrect; unknown mods are never selected automatically.`
            "
          />
          <UAlert
            v-if="packScan.source?.unpinned"
            color="warning"
            variant="soft"
            description="The latest file can change before installation or on a later update. Set this file ID in the pack settings to keep the analyzed version."
          />
          <UButton
            v-if="suggestedPackMods.length"
            size="sm"
            color="warning"
            variant="soft"
            @click="selectSuggestedPackMods"
          >
            Select {{ suggestedPackMods.length }} suggested client-only mods
          </UButton>
          <div class="max-h-64 overflow-y-auto space-y-2">
            <div
              v-for="mod in packScan.mods"
              :key="`${mod.id}:${mod.name}`"
              class="flex items-center gap-2"
            >
              <UCheckbox
                :model-value="excludedIds.has(String(mod.id))"
                :aria-label="`Exclude ${mod.name}`"
                @update:model-value="setPackMod(mod.id, $event)"
              />
              <span class="text-sm flex-1">{{ mod.name }} ({{ mod.id }})</span>
              <UBadge v-if="mod.clientOnly" color="warning" variant="soft"
                >client-only (Modrinth)</UBadge
              >
              <UBadge
                v-else-if="mod.serverSide === 'unknown'"
                color="neutral"
                variant="soft"
                >side unknown</UBadge
              >
            </div>
          </div>
        </template>
      </template>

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
  parseModrinthProjects,
} from "#shared/utils/modrinthProjects";
import { errorMessage } from "~/utils/errors";

type SearchHit = {
  project_id: string;
  slug: string;
  title: string;
  description: string;
};

const form = useCreateForm();
const { data: minecraftVersions } = useFetch<VersionOption[]>(
  "/api/minecraft/versions",
  { default: () => [] }
);
const loaderOptions = [
  { label: "Forge", value: "forge" },
  { label: "NeoForge", value: "neoforge" },
  { label: "Fabric", value: "fabric" },
];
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
const packLoader = computed({
  get: () => form.value.BLUEMAP_LOADER ?? undefined,
  set: (value: CreateForm["BLUEMAP_LOADER"] | undefined) => {
    form.value.BLUEMAP_LOADER = value ?? null;
  },
});
const packGameVersion = computed({
  get: () => form.value.BLUEMAP_GAME_VERSION ?? undefined,
  set: (value: string | undefined) => {
    form.value.BLUEMAP_GAME_VERSION = value ?? null;
  },
});
const bluemapLoader = computed(() =>
  form.value.type === "AUTO_CURSEFORGE" ? packLoader.value : loader.value
);
const bluemapGameVersion = computed(() =>
  form.value.type === "AUTO_CURSEFORGE"
    ? packGameVersion.value
    : form.value.VERSION?.label
);
const selectedBluemap = computed(
  () =>
    parseModrinthProjects(projects.value)
      .find((token) => token.split(":")[0]?.toLowerCase() === "bluemap")
      ?.split(":")[1]
);
type BluemapVersion = { id: string; version: string; gameVersions: string[] };
const bluemapVersions = ref<BluemapVersion[]>([]);
const bluemapOptions = computed(() =>
  bluemapVersions.value.map((version, index) => ({
    label: `${version.version}${index === 0 ? " (latest compatible)" : ""} — Minecraft ${version.gameVersions.join(", ")}`,
    value: version.version,
  }))
);
const bluemapError = ref("");
const bluemapLoaded = ref(false);
const bluemapTruncated = ref(false);
const loadingBluemap = ref(false);
let bluemapRequest = 0;
function selectBluemap(version: string | undefined) {
  if (!version) return;
  projects.value = addModrinthProject(
    removeModrinthProject(projects.value, "bluemap"),
    `bluemap:${version}`
  );
}
async function loadBluemapVersions() {
  const request = ++bluemapRequest;
  const loader = bluemapLoader.value;
  const version = bluemapGameVersion.value;
  bluemapVersions.value = [];
  bluemapLoaded.value = false;
  bluemapError.value = "";
  bluemapTruncated.value = false;
  if (!form.value.BLUEMAP || !loader || !version) {
    loadingBluemap.value = false;
    return;
  }
  loadingBluemap.value = true;
  try {
    const result = await $fetch<{
      versions: BluemapVersion[];
      truncated: boolean;
    }>("/api/admin/bluemap-versions", {
      query: {
        loader,
        version,
        java: form.value.JAVA_VERSION,
        pinned: selectedBluemap.value,
      },
    });
    if (request !== bluemapRequest) return;
    bluemapVersions.value = result.versions;
    bluemapTruncated.value = result.truncated;
    bluemapLoaded.value = true;
    if (!result.versions.some((item) => item.version === selectedBluemap.value))
      selectBluemap(result.versions[0]?.version);
  } catch (error) {
    if (request === bluemapRequest)
      bluemapError.value = errorMessage(
        error,
        "Could not check BlueMap versions."
      );
  } finally {
    if (request === bluemapRequest) loadingBluemap.value = false;
  }
}
watch(
  [
    () => form.value.BLUEMAP,
    bluemapLoader,
    bluemapGameVersion,
    () => form.value.JAVA_VERSION,
  ],
  loadBluemapVersions,
  { immediate: true }
);

type PackMod = {
  id: number;
  name: string;
  clientOnly: boolean;
  serverSide: string;
};
type PackScan = {
  name: string;
  version: string;
  mods: PackMod[];
  minecraftVersion: string | null;
  loader: "forge" | "fabric" | "neoforge" | null;
  source: {
    slug: string;
    fileId: number;
    fileName: string;
    unpinned: boolean;
  } | null;
};
const packScan = ref<PackScan | null>(null);
const packError = ref("");
const scanningPack = ref(false);
let packRequest = 0;
watch(
  [
    () => form.value.type,
    () => form.value.CF_SLUG,
    () => form.value.CF_FILE_ID,
  ],
  () => {
    packRequest++;
    packScan.value = null;
    packError.value = "";
    scanningPack.value = false;
  },
  { flush: "sync" }
);
onUnmounted(() => {
  packRequest++;
});
const excludedMods = computed({
  get: () => form.value.CF_EXCLUDE_MODS ?? "",
  set: (value: string) => {
    form.value.CF_EXCLUDE_MODS = value || null;
  },
});
const excludedIds = computed(
  () => new Set(excludedMods.value.split(/[\s,]+/).filter(Boolean))
);
const suggestedPackMods = computed(() =>
  (packScan.value?.mods ?? []).filter((mod) => mod.clientOnly)
);
function setPackMod(id: number, checked: boolean | "indeterminate") {
  const ids = new Set(excludedIds.value);
  if (checked === true) ids.add(String(id));
  else ids.delete(String(id));
  excludedMods.value = [...ids].join(",");
}
function selectSuggestedPackMods() {
  const ids = new Set(excludedIds.value);
  for (const mod of suggestedPackMods.value) ids.add(String(mod.id));
  excludedMods.value = [...ids].join(",");
}
async function scanSelectedPack() {
  const body = new FormData();
  body.append("slug", form.value.CF_SLUG ?? "");
  body.append("fileId", form.value.CF_FILE_ID ?? "");
  await scanPack(body);
}
async function scanUploadedPack(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const body = new FormData();
  body.append("manifest", file);
  try {
    await scanPack(body);
  } finally {
    input.value = "";
  }
}
async function scanPack(body: FormData) {
  const request = ++packRequest;
  scanningPack.value = true;
  packScan.value = null;
  packError.value = "";
  try {
    const result = await $fetch<PackScan>("/api/admin/curseforge-pack-scan", {
      method: "POST",
      body,
    });
    if (request !== packRequest) return;
    packScan.value = result;
    if (!form.value.BLUEMAP_LOADER && result.loader)
      form.value.BLUEMAP_LOADER = result.loader;
    if (!form.value.BLUEMAP_GAME_VERSION && result.minecraftVersion)
      form.value.BLUEMAP_GAME_VERSION = result.minecraftVersion;
  } catch (error) {
    if (request === packRequest)
      packError.value = errorMessage(
        error,
        "Could not inspect the client pack."
      );
  } finally {
    if (request === packRequest) scanningPack.value = false;
  }
}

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
