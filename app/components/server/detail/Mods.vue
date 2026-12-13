<template>
  <div class="space-y-6">
    <div class="grid gap-6 xl:grid-cols-2 xl:items-start">
      <div v-if="server?.config" class="space-y-6 min-w-0">
        <ServerDetailModSettingList
          v-model="modrinthProjects"
          v-model:pending="projectsPending"
          kind="projects"
          title="Added mods"
          description="Modrinth projects installed automatically on server start."
          icon="i-heroicons-plus-circle-20-solid"
          input-label="Modrinth project"
          placeholder="fabric-api or bluemap:5.3"
          empty-message="No automatic Modrinth projects added."
          note="Use a project slug or ID, optionally followed by :version. A compatible server type is required."
          :disabled="savingSettings"
          :reset-key="settingsResetKey"
        />
        <ServerDetailModSettingList
          v-if="isCurseForge"
          v-model="excludedMods"
          v-model:pending="exclusionsPending"
          kind="exclusions"
          title="Excluded mods"
          description="CurseForge projects excluded from pack installation."
          icon="i-heroicons-minus-circle-20-solid"
          input-label="CurseForge exclusion"
          placeholder="sodium or 123456"
          empty-message="No CurseForge projects excluded."
          note="Exclusions don't cover override files. Existing files may remain until the pack is force-synchronized; disable installed modpack files in the modpack list."
          :disabled="savingSettings"
          :reset-key="settingsResetKey"
          :labels="exclusionNames"
        >
          <template #actions>
            <UButton
              color="neutral"
              variant="soft"
              size="xs"
              icon="i-heroicons-magnifying-glass"
              :loading="resolvingExclusions"
              :disabled="savingSettings || !numericExclusions.length"
              @click="resolveExclusions"
            >
              Resolve names
            </UButton>
          </template>
        </ServerDetailModSettingList>
        <UAlert
          v-if="settingsConflict"
          color="warning"
          variant="soft"
          description="These settings changed elsewhere while you were editing. Discard your changes and review the current values before saving."
        />
        <UCard v-if="settingsDirty || settingsPending">
          <p class="mb-3 text-sm text-muted">
            Saving recreates the container and restarts the server; world data
            is kept.
            <template v-if="settingsPending"
              >Add, update or cancel the pending entry first.</template
            >
          </p>
          <div class="flex flex-wrap gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="savingSettings"
              @click="resetModSettings"
            >
              Discard
            </UButton>
            <UButton
              :loading="savingSettings"
              :disabled="settingsConflict || settingsPending || !settingsDirty"
              @click="saveModSettings"
            >
              Save & Apply
            </UButton>
          </div>
        </UCard>
      </div>

      <div class="space-y-6 min-w-0">
        <!-- Unsupported server type -->
        <UCard v-if="!supported">
          <div class="text-sm text-muted py-10 text-center space-y-2">
            <UIcon
              name="i-heroicons-puzzle-piece"
              class="size-8 mx-auto opacity-60"
            />
            <p class="font-medium text-highlighted">
              {{
                server?.config?.type === "FTBA"
                  ? "FTB modpacks manage their own mods"
                  : "This server type can't load mods or plugins"
              }}
            </p>
            <p class="max-w-md mx-auto">
              {{
                server?.config?.type === "FTBA"
                  ? "The Feed The Beast installer owns the mods folder and re-syncs it on every start — manually added files would be removed again."
                  : "Vanilla servers have no plugin or mod loader. Use a Paper, Fabric, Forge, NeoForge or CurseForge modpack server to install plugins or mods."
              }}
            </p>
          </div>
        </UCard>

        <template v-else>
          <!-- Jar manager -->
          <UCard>
            <template #header>
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 class="font-semibold">
                    {{
                      isCurseForge
                        ? "Modpack mods"
                        : `Installed ${kindLabel.toLowerCase()}`
                    }}
                  </h3>
                  <p class="text-sm text-muted">
                    {{
                      isCurseForge
                        ? "Installed files tracked by the pack; other files are listed separately."
                        : "Manage installed files and upload custom jars."
                    }}
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-3">
                  <UButton
                    icon="i-heroicons-arrow-path-20-solid"
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    :loading="refreshingModList"
                    @click="refreshModList"
                  >
                    Refresh
                  </UButton>
                  <UButton
                    v-if="isCurseForge"
                    color="neutral"
                    variant="soft"
                    size="sm"
                    :loading="scanningClientMods"
                    @click="scanClientMods"
                  >
                    Check client-only mods
                  </UButton>
                  <UButton
                    v-if="clientOnlyNames.length"
                    color="warning"
                    variant="soft"
                    size="sm"
                    @click="selectedJars = clientOnlyNames"
                  >
                    Select {{ clientOnlyNames.length }} client-only
                  </UButton>
                  <UButton
                    v-if="canDisableSelection"
                    color="warning"
                    variant="soft"
                    size="sm"
                    @click="disableOpen = true"
                  >
                    Disable selected
                  </UButton>
                  <UButton
                    v-if="selectedJars.length"
                    icon="i-heroicons-trash-20-solid"
                    color="error"
                    variant="soft"
                    size="sm"
                    @click="batchDeleteOpen = true"
                  >
                    Delete {{ selectedJars.length }}
                  </UButton>
                  <UButton
                    v-if="updatableJars.length"
                    icon="i-heroicons-arrow-path-20-solid"
                    color="warning"
                    variant="soft"
                    size="sm"
                    :loading="updating"
                    @click="runUpdate(updatableJars.map((u) => u.filename))"
                  >
                    Update all ({{ updatableJars.length }})
                  </UButton>
                  <UInput
                    v-model="jarSearch"
                    icon="i-heroicons-magnifying-glass-20-solid"
                    placeholder="Search..."
                    size="sm"
                    class="w-40"
                  />
                  <UButton
                    icon="i-heroicons-globe-alt-20-solid"
                    variant="soft"
                    size="sm"
                    @click="modrinthOpen = true"
                  >
                    Browse Modrinth
                  </UButton>
                  <div class="flex items-center gap-2">
                    <USwitch v-model="restartAfter" size="sm" />
                    <span class="text-xs text-muted whitespace-nowrap">
                      Restart after changes
                    </span>
                  </div>
                </div>
              </div>
            </template>
            <div class="space-y-5">
              <UAlert
                v-if="isCurseForge && modpackError"
                color="error"
                variant="soft"
                :description="`${modpackError} Showing all installed files without pack grouping.`"
              />
              <UAlert
                v-else-if="isCurseForge && modpackMissing"
                color="info"
                variant="soft"
                description="The pack installation manifest is not available yet. Start the server and refresh; all installed files are shown below meanwhile."
              />
              <p
                v-else-if="isCurseForge && loadingModpack"
                class="text-sm text-muted"
              >
                Loading modpack file list…
              </p>
              <UAlert
                v-if="jarsError"
                color="error"
                variant="soft"
                :description="
                  errorMessage(jarsError, 'Could not load installed files.')
                "
              />
              <UAlert
                v-if="isCurseForge && clientMods"
                color="info"
                variant="soft"
                :description="`Checked ${clientMods.length} installed modpack mods. Modrinth metadata can be incomplete or incorrect; review results before disabling. Unknown mods are not selected automatically.`"
              />
              <DefineJarRows v-slot="{ items }">
                <div class="flex flex-col gap-2">
                  <div
                    v-for="jar in items"
                    :key="`${jar.name}:${jar.disabled ? 'disabled' : 'enabled'}`"
                    class="flex items-center gap-2 rounded-lg ring-2 ring-transparent hover:ring-primary/50 cursor-pointer transition-all duration-150 px-3 py-2 bg-elevated/50"
                    @click="!jar.disabled && toggleJarSelection(jar.name)"
                  >
                    <UCheckbox
                      :disabled="jar.disabled"
                      :model-value="selectedJars.includes(jar.name)"
                      :aria-label="`Select ${jar.name}`"
                      @update:model-value="toggleJarSelection(jar.name)"
                      @click.stop
                    />
                    <UIcon
                      name="i-heroicons-puzzle-piece-20-solid"
                      class="size-5 text-muted shrink-0"
                    />
                    <div
                      class="flex-1 min-w-0 flex flex-wrap items-center gap-2"
                    >
                      <p class="text-sm font-medium font-mono break-all">
                        {{ jar.name }}
                      </p>
                      <UBadge
                        v-if="jar.disabled"
                        color="warning"
                        variant="soft"
                      >
                        disabled
                      </UBadge>
                      <UBadge
                        v-else-if="clientModFor(jar.name)?.clientOnly"
                        color="warning"
                        variant="soft"
                      >
                        client-only (Modrinth)
                      </UBadge>
                      <UBadge
                        v-else-if="
                          clientModFor(jar.name)?.serverSide === 'unknown'
                        "
                        color="neutral"
                        variant="soft"
                      >
                        side unknown
                      </UBadge>
                      <UBadge
                        v-else-if="clientModFor(jar.name)"
                        color="neutral"
                        variant="soft"
                      >
                        modpack
                      </UBadge>
                      <UBadge
                        v-if="!jar.disabled && updateFor(jar.name)"
                        color="warning"
                        variant="soft"
                        size="sm"
                        class="shrink-0"
                      >
                        Update: {{ updateFor(jar.name)!.latestVersion }}
                      </UBadge>
                      <UBadge
                        v-else-if="
                          !jar.disabled && projectInfoFor(jar.name)?.managed
                        "
                        color="neutral"
                        variant="soft"
                        size="sm"
                        class="shrink-0"
                      >
                        auto-install
                      </UBadge>
                    </div>
                    <div
                      class="hidden sm:block shrink-0 text-right text-xs text-muted"
                    >
                      {{ formatSize(jar.size) }}
                    </div>
                    <div class="shrink-0 flex justify-end">
                      <UButton
                        v-if="jar.disabled"
                        size="xs"
                        variant="soft"
                        :loading="changingClientMods"
                        @click.stop="changeClientMods([jar.name], 'enable')"
                      >
                        Restore
                      </UButton>
                      <UDropdownMenu
                        v-else
                        :items="jarMenuItems(jar)"
                        :ui="{ content: 'w-48' }"
                      >
                        <UButton
                          icon="i-heroicons-ellipsis-vertical-20-solid"
                          size="xs"
                          variant="ghost"
                          color="neutral"
                          aria-label="Jar actions"
                          @click.stop
                        />
                      </UDropdownMenu>
                    </div>
                  </div>
                </div>
              </DefineJarRows>

              <div v-if="filteredJars.length" class="space-y-4">
                <div
                  class="flex items-center gap-2 border-b border-default pb-2"
                >
                  <UCheckbox
                    :model-value="allJarsSelected"
                    :indeterminate="selectedJars.length > 0 && !allJarsSelected"
                    aria-label="Select all visible files"
                    @update:model-value="toggleSelectAll"
                  />
                  <span class="text-xs text-muted"
                    >Select all visible files</span
                  >
                </div>
                <template v-if="modpackNames">
                  <div>
                    <h4 class="mb-2 text-sm font-semibold">
                      Installed modpack mods ({{ packJars.length }})
                    </h4>
                    <div
                      v-if="packJars.length"
                      class="max-h-96 overflow-y-auto"
                    >
                      <ReuseJarRows :items="packJars" />
                    </div>
                    <p v-else class="text-sm text-muted">
                      No installed modpack files match.
                    </p>
                  </div>
                  <div v-if="otherJars.length">
                    <h4 class="mb-2 text-sm font-semibold">
                      Other installed files ({{ otherJars.length }})
                    </h4>
                    <div class="max-h-96 overflow-y-auto">
                      <ReuseJarRows :items="otherJars" />
                    </div>
                  </div>
                </template>
                <template v-else>
                  <h4 v-if="isCurseForge" class="text-sm font-semibold">
                    All installed files
                  </h4>
                  <div class="max-h-96 overflow-y-auto">
                    <ReuseJarRows :items="filteredJars" />
                  </div>
                </template>
              </div>

              <div
                v-else-if="jarsStatus !== 'pending' && !jarsError"
                class="text-sm text-muted py-8 text-center"
              >
                {{
                  jarSearch
                    ? "No matches."
                    : `No ${kindLabel.toLowerCase()} installed yet.`
                }}
              </div>

              <UFileUpload
                v-model="uploadFiles"
                accept=".jar,.zip"
                multiple
                variant="area"
                layout="list"
                position="outside"
                :file-image="false"
                file-icon="i-heroicons-puzzle-piece-20-solid"
                icon="i-heroicons-arrow-up-tray-20-solid"
                :label="`Drop ${kindLabel.toLowerCase()} here`"
                description=".jar files or .zip bundles, max 100 MB"
                :disabled="uploading"
                class="min-h-24"
              >
                <template #files-bottom="{ files }">
                  <UButton
                    v-if="files?.length"
                    icon="i-heroicons-arrow-up-tray-20-solid"
                    :loading="uploading"
                    class="self-start"
                    @click="upload"
                  >
                    Upload {{ files.length }}
                    {{ files.length === 1 ? "file" : "files" }}
                  </UButton>
                </template>
              </UFileUpload>

              <!-- Integration jars hint -->
              <UAlert
                icon="i-heroicons-information-circle"
                color="info"
                variant="soft"
                :description="integrationHint"
              />
            </div>
          </UCard>
        </template>
      </div>
    </div>

    <UModal
      v-model:open="disableOpen"
      title="Disable selected modpack mods"
      :description="`Disable ${selectedJars.length} selected mods? Review Modrinth's classifications first; mistakes can break the server. Mods are renamed rather than deleted, so they can be restored. An itzg image with disabled-file support is required; pack updates may install new filenames.`"
    >
      <template #body>
        <ul class="text-sm font-mono text-muted space-y-1">
          <li v-for="name in selectedJars" :key="name">{{ name }}</li>
        </ul>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton color="neutral" variant="ghost" @click="disableOpen = false">
            Cancel
          </UButton>
          <UButton
            color="warning"
            :loading="changingClientMods"
            @click="changeClientMods(selectedJars, 'disable')"
          >
            Disable selected
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Single jar delete confirmation -->
    <UModal
      v-model:open="deleteOpen"
      title="Delete jar"
      :description="`Delete ${pendingDelete}? ${restartAfter && server?.running ? 'The server restarts afterwards.' : 'The change applies on the next restart.'}`"
    >
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="deleting"
            @click="deleteOpen = false"
          >
            Cancel
          </UButton>
          <UButton color="error" :loading="deleting" @click="runDelete">
            Delete
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Batch delete confirmation -->
    <UModal
      v-model:open="batchDeleteOpen"
      title="Delete selected jars"
      :description="`Delete ${selectedJars.length} ${selectedJars.length === 1 ? 'jar' : 'jars'}? ${restartAfter && server?.running ? 'The server restarts once afterwards.' : 'The change applies on the next restart.'}`"
    >
      <template #body>
        <ul class="text-sm font-mono text-muted space-y-1">
          <li v-for="name in selectedJars" :key="name">{{ name }}</li>
        </ul>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="deleting"
            @click="batchDeleteOpen = false"
          >
            Cancel
          </UButton>
          <UButton color="error" :loading="deleting" @click="runBatchDelete">
            Delete {{ selectedJars.length }}
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Modrinth browser -->
    <ServerDetailModrinthBrowser
      v-model:open="modrinthOpen"
      :installed-project-ids="installedProjectIds"
      :restart="restartAfter"
      :kind-label="kindLabel"
      @installed="onModrinthInstalled"
    />
  </div>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { parseModrinthProjects } from "#shared/utils/modrinthProjects";
import { errorMessage } from "~/utils/errors";
import {
  applyModSettings,
  modSettingsConflict,
  readModSettings,
} from "~/utils/modSettings";

type JarInfo = { name: string; size: number; disabled?: boolean };
type ClientMod = {
  name: string;
  project: string | null;
  clientOnly: boolean;
  serverSide: "required" | "optional" | "unsupported" | "unknown";
};

const { id, server, refresh: refreshServer } = useServerDetail();
const toast = useToast();

// --- Type gating ----------------------------------------------------------------

const SUPPORTED = ["PAPER", "FABRIC", "FORGE", "NEOFORGE", "AUTO_CURSEFORGE"];
const supported = computed(() =>
  SUPPORTED.includes(server.value?.config?.type ?? "")
);
const isCurseForge = computed(
  () => server.value?.config?.type === "AUTO_CURSEFORGE"
);
const kindLabel = computed(() =>
  server.value?.config?.type === "PAPER" ? "Plugins" : "Mods"
);

const modrinthProjects = ref("");
const excludedMods = ref("");
const exclusionNames = ref<Record<string, string>>({});
const resolvingExclusions = ref(false);
const numericExclusions = computed(() =>
  [...new Set(parseModrinthProjects(excludedMods.value))].filter((entry) =>
    /^\d+$/.test(entry)
  )
);
async function resolveExclusions() {
  const serverId = id.value;
  const entries = numericExclusions.value;
  const valid = entries.filter((entry) => {
    const number = Number(entry);
    return Number.isSafeInteger(number) && number > 0;
  });
  const ids = [...new Set(valid.map(Number))];
  resolvingExclusions.value = true;
  try {
    const result = ids.length
      ? await $fetch<{ names: Record<string, string> }>(
          `/api/server/${serverId}/curseforge-mod-names`,
          { method: "POST", body: { ids } }
        )
      : { names: {} };
    if (serverId !== id.value) return;
    for (const entry of valid) {
      const name = result.names[String(Number(entry))];
      if (name) exclusionNames.value[entry] = name;
      else delete exclusionNames.value[entry];
    }
    const unresolved =
      entries.length -
      valid.filter((entry) => result.names[String(Number(entry))]).length;
    toast.add({
      title: unresolved
        ? "Some mod names could not be resolved"
        : "Mod names resolved",
      description: unresolved
        ? `${unresolved} numeric ${unresolved === 1 ? "entry was" : "entries were"} not found or invalid.`
        : undefined,
      color: unresolved ? "warning" : "success",
    });
  } catch (error) {
    if (serverId !== id.value) return;
    toast.add({
      title: "Could not resolve CurseForge mod names",
      description: errorMessage(error, "Try again later."),
      color: "error",
    });
  } finally {
    resolvingExclusions.value = false;
  }
}
const originalProjects = ref("");
const originalExclusions = ref("");
const savingSettings = ref(false);
const projectsPending = ref(false);
const exclusionsPending = ref(false);
const settingsResetKey = ref(0);
const settingsPending = computed(
  () => projectsPending.value || (isCurseForge.value && exclusionsPending.value)
);
const projectsDirty = computed(
  () => modrinthProjects.value !== originalProjects.value
);
const exclusionsDirty = computed(
  () => isCurseForge.value && excludedMods.value !== originalExclusions.value
);
const settingsDirty = computed(
  () => projectsDirty.value || exclusionsDirty.value
);
const settingsConflict = computed(() => {
  const config = server.value?.config;
  if (!config) return false;
  return modSettingsConflict(
    config,
    { projects: originalProjects.value, exclusions: originalExclusions.value },
    { projects: modrinthProjects.value, exclusions: excludedMods.value }
  );
});
function resetModSettings() {
  const settings = readModSettings(server.value?.config);
  modrinthProjects.value = settings.projects;
  excludedMods.value = settings.exclusions;
  originalProjects.value = modrinthProjects.value;
  originalExclusions.value = excludedMods.value;
  settingsResetKey.value++;
  projectsPending.value = false;
  exclusionsPending.value = false;
}
watch(
  [
    () => server.value?.config?.MODRINTH_PROJECTS,
    () => server.value?.config?.CF_EXCLUDE_MODS,
  ],
  ([projects, exclusions]) => {
    if (!projectsDirty.value) {
      modrinthProjects.value = projects ?? "";
      originalProjects.value = modrinthProjects.value;
    }
    if (!exclusionsDirty.value) {
      excludedMods.value = exclusions ?? "";
      originalExclusions.value = excludedMods.value;
    }
  },
  { immediate: true }
);
watch(
  () => server.value?.id,
  (current, previous) => {
    if (previous && current && current !== previous) {
      exclusionNames.value = {};
      resetModSettings();
    }
  }
);
function confirmLeaveModSettings() {
  if (!settingsDirty.value && !settingsPending.value) return true;
  return confirm("You have unsaved mod installation settings. Leave anyway?");
}
onBeforeRouteLeave(confirmLeaveModSettings);
onBeforeRouteUpdate((to, from) =>
  to.params.id !== from.params.id ? confirmLeaveModSettings() : true
);
async function saveModSettings() {
  const config = server.value?.config;
  if (
    !config ||
    !settingsDirty.value ||
    settingsConflict.value ||
    settingsPending.value
  )
    return;
  savingSettings.value = true;
  try {
    await $fetch(`/api/server/${id.value}`, {
      method: "PUT",
      body: applyModSettings(
        { ...defaultCreateForm(), ...config },
        {
          projects: originalProjects.value,
          exclusions: originalExclusions.value,
        },
        { projects: modrinthProjects.value, exclusions: excludedMods.value }
      ),
    });
    originalProjects.value = modrinthProjects.value;
    originalExclusions.value = excludedMods.value;
    toast.add({
      title: "Mod installation settings saved",
      description: "The container was recreated with the new configuration.",
      color: "success",
    });
    await Promise.all([refreshServer(), refreshNuxtData("servers")]);
  } catch (error) {
    toast.add({
      title: "Could not save mod installation settings",
      description: errorMessage(error, "Failed to save the configuration."),
      color: "error",
    });
  } finally {
    savingSettings.value = false;
  }
}

const integrationHint = computed(() => {
  const base =
    "Jars installed by integrations (BlueMap, Chunky) are managed through MODRINTH_PROJECTS and re-download on the next start if deleted here.";
  return server.value?.config?.type === "AUTO_CURSEFORGE"
    ? `${base} Mods that belong to the CurseForge modpack also re-sync on the next start.`
    : base;
});

// --- Data -----------------------------------------------------------------------

const {
  data: jars,
  refresh: refreshJars,
  status: jarsStatus,
  error: jarsError,
} = useFetch<JarInfo[]>(() => `/api/server/${id.value}/jars`, {
  default: () => [],
  retry: false,
  immediate: true,
});

const jarSearch = ref("");

const filteredJars = computed(() =>
  (jars.value ?? []).filter((jar) =>
    jar.name.toLowerCase().includes(jarSearch.value.toLowerCase())
  )
);
const [DefineJarRows, ReuseJarRows] = createReusableTemplate<{
  items: JarInfo[];
}>();
const modpackNames = ref<Set<string> | null>(null);
const modpackMissing = ref(false);
const modpackError = ref("");
const loadingModpack = ref(false);
const refreshingModList = ref(false);
const packJars = computed(() =>
  filteredJars.value.filter((jar) => modpackNames.value?.has(jar.name))
);
const otherJars = computed(() =>
  filteredJars.value.filter((jar) => !modpackNames.value?.has(jar.name))
);
let modpackRequest = 0;
async function loadModpackFiles() {
  const request = ++modpackRequest;
  const serverId = id.value;
  modpackNames.value = null;
  modpackMissing.value = false;
  modpackError.value = "";
  if (!isCurseForge.value) {
    loadingModpack.value = false;
    return;
  }
  loadingModpack.value = true;
  try {
    const result = await $fetch<{ files: string[] | null }>(
      `/api/server/${serverId}/modpack-files`
    );
    if (request !== modpackRequest) return;
    modpackMissing.value = result.files === null;
    modpackNames.value = result.files === null ? null : new Set(result.files);
  } catch (error) {
    if (request === modpackRequest)
      modpackError.value = errorMessage(
        error,
        "Could not load the modpack file list."
      );
  } finally {
    if (request === modpackRequest) loadingModpack.value = false;
  }
}
watch([id, isCurseForge], loadModpackFiles, { immediate: true });
onUnmounted(() => {
  modpackRequest++;
});
async function refreshModList() {
  refreshingModList.value = true;
  clientMods.value = null;
  selectedJars.value = [];
  try {
    await Promise.all([refreshJars(), loadModpackFiles(), refreshUpdates()]);
  } finally {
    refreshingModList.value = false;
  }
}
// --- Selection -------------------------------------------------------------------

const selectedJars = ref<string[]>([]);

const allJarsSelected = computed(
  () =>
    filteredJars.value.some((jar) => !jar.disabled) &&
    filteredJars.value
      .filter((jar) => !jar.disabled)
      .every((jar) => selectedJars.value.includes(jar.name))
);

function toggleJarSelection(name: string) {
  selectedJars.value = selectedJars.value.includes(name)
    ? selectedJars.value.filter((selected) => selected !== name)
    : [...selectedJars.value, name];
}

function toggleSelectAll() {
  selectedJars.value = allJarsSelected.value
    ? []
    : filteredJars.value.filter((jar) => !jar.disabled).map((jar) => jar.name);
}

// --- CurseForge client-only detection --------------------------------------------

const clientMods = ref<ClientMod[] | null>(null);
const scanningClientMods = ref(false);
const changingClientMods = ref(false);
const disableOpen = ref(false);
const clientOnlyNames = computed(() =>
  (clientMods.value ?? [])
    .filter((mod) => mod.clientOnly)
    .map((mod) => mod.name)
);
const canDisableSelection = computed(
  () =>
    isCurseForge.value &&
    selectedJars.value.length > 0 &&
    selectedJars.value.every((name) =>
      clientMods.value?.some((mod) => mod.name === name)
    )
);
function clientModFor(name: string) {
  return clientMods.value?.find((mod) => mod.name === name);
}
async function scanClientMods() {
  scanningClientMods.value = true;
  try {
    clientMods.value = await $fetch<ClientMod[]>(
      `/api/server/${id.value}/modrinth/client-mods`
    );
  } catch (error) {
    clientMods.value = null;
    toast.add({
      title: "Client-only check failed",
      description: errorMessage(error, "Could not check modpack mods."),
      color: "error",
    });
  } finally {
    scanningClientMods.value = false;
  }
}
async function changeClientMods(names: string[], action: "disable" | "enable") {
  changingClientMods.value = true;
  try {
    await $fetch(`/api/server/${id.value}/modrinth/client-mods`, {
      method: "POST",
      body: { names, action },
    });
    disableOpen.value = false;
    selectedJars.value = [];
    clientMods.value = null;
    await refreshJars();
    if (restartAfter.value && server.value?.running) {
      await $fetch(`/api/server/${id.value}/restart`, { method: "POST" });
      await refreshServer();
    }
    toast.add({
      title: `${names.length} mod${names.length === 1 ? "" : "s"} ${action === "disable" ? "disabled" : "restored"}`,
      description: "The change takes effect on the next server start.",
      color: "success",
    });
  } catch (error) {
    disableOpen.value = false;
    selectedJars.value = [];
    clientMods.value = null;
    await refreshJars();
    toast.add({
      title: "Could not change mods",
      description: errorMessage(
        error,
        "Some mods may already have changed or a restart may have failed; check the list."
      ),
      color: "error",
    });
  } finally {
    changingClientMods.value = false;
  }
}

// --- Upload ----------------------------------------------------------------------

const uploadFiles = ref<File[]>([]);
const uploading = ref(false);
const restartAfter = ref(true);

async function upload() {
  if (!uploadFiles.value.length) return;
  uploading.value = true;
  try {
    const body = new FormData();
    for (const file of uploadFiles.value) body.append("files", file);

    const result = await $fetch<{ added: string[]; restarted: boolean }>(
      `/api/server/${id.value}/jars`,
      {
        method: "POST",
        query: { restart: String(restartAfter.value) },
        body,
      }
    );

    toast.add({
      title: `${result.added.length} ${result.added.length === 1 ? "jar" : "jars"} uploaded`,
      description: result.restarted
        ? "The server is restarting to load them."
        : "They load on the next server start.",
      color: "success",
    });
    uploadFiles.value = [];
    await refreshJars();
    if (result.restarted) await refreshServer();
  } catch (error) {
    toast.add({
      title: "Upload failed",
      description: errorMessage(error, "Could not upload the files."),
      color: "error",
    });
  } finally {
    uploading.value = false;
  }
}

// --- Modrinth (browse / updates) ---------------------------------------------------

type JarUpdate = {
  filename: string;
  projectId: string;
  latestVersion: string;
  latestFilename: string;
  managed: boolean;
};

const modrinthOpen = ref(false);
const updating = ref(false);

// Hash-based update check — cached server-side, so this is cheap to refetch.
const { data: modrinthInfo, refresh: refreshUpdates } = useFetch<{
  projects: Record<string, { projectId: string; managed: boolean }>;
  updates: JarUpdate[];
}>(() => `/api/server/${id.value}/modrinth/updates`, {
  retry: false,
  immediate: true,
  // Update info is a nice-to-have; never block the tab on Modrinth being slow.
  lazy: true,
  default: () => ({ projects: {}, updates: [] }),
});

function updateFor(filename: string): JarUpdate | undefined {
  return modrinthInfo.value?.updates.find(
    (update) => update.filename === filename
  );
}

function projectInfoFor(filename: string) {
  return modrinthInfo.value?.projects[filename];
}

/** Jars with updates the user can actually apply (auto-installed ones re-sync on boot). */
const updatableJars = computed(() =>
  (modrinthInfo.value?.updates ?? []).filter((update) => !update.managed)
);

/** Project ids already present on the server — powers "Installed" in the browser. */
const installedProjectIds = computed(
  () =>
    new Set(
      Object.values(modrinthInfo.value?.projects ?? {}).map(
        (project) => project.projectId
      )
    )
);

async function runUpdate(filenames: string[]) {
  if (!filenames.length) return;
  updating.value = true;
  try {
    const result = await $fetch<{
      updated: { from: string; to: string; version: string }[];
      failed: { filename: string; reason: string }[];
      restarted: boolean;
    }>(`/api/server/${id.value}/modrinth/update`, {
      method: "POST",
      body: { filenames, restart: restartAfter.value },
    });

    if (result.updated.length) {
      toast.add({
        title: `${result.updated.length} ${result.updated.length === 1 ? "jar" : "jars"} updated`,
        description: result.restarted
          ? "The server is restarting to load them."
          : "Updates load on the next server start.",
        color: "success",
      });
    }
    for (const failure of result.failed) {
      toast.add({
        title: `${failure.filename} not updated`,
        description: failure.reason,
        color: "warning",
      });
    }

    await refreshJars();
    await refreshUpdates({ dedupe: "cancel" });
    if (result.restarted) await refreshServer();
  } catch (error) {
    toast.add({
      title: "Update failed",
      description: errorMessage(error, "Could not update the jars."),
      color: "error",
    });
  } finally {
    updating.value = false;
  }
}

async function onModrinthInstalled() {
  await refreshJars();
  await refreshUpdates({ dedupe: "cancel" });
}

// --- Delete ----------------------------------------------------------------------

const deleteOpen = ref(false);
const batchDeleteOpen = ref(false);
const deleting = ref(false);
const pendingDelete = ref("");

function jarMenuItems(jar: JarInfo): DropdownMenuItem[] {
  const items: DropdownMenuItem[] = [];

  const update = updateFor(jar.name);
  if (update && !update.managed) {
    items.push({
      label: `Update to ${update.latestVersion}`,
      icon: "i-heroicons-arrow-path-20-solid",
      onSelect: () => runUpdate([jar.name]),
    });
  }

  items.push(
    {
      label: "Download",
      icon: "i-heroicons-arrow-down-tray-20-solid",
      onSelect: () => {
        window.open(
          `/api/server/${id.value}/jars/${encodeURIComponent(jar.name)}`,
          "_blank"
        );
      },
    },
    {
      label: "Delete",
      icon: "i-heroicons-trash-20-solid",
      color: "error",
      onSelect: () => {
        pendingDelete.value = jar.name;
        deleteOpen.value = true;
      },
    }
  );

  return items;
}

async function deleteOne(name: string, restart: boolean) {
  await $fetch(`/api/server/${id.value}/jars/${encodeURIComponent(name)}`, {
    method: "DELETE",
    query: { restart: String(restart) },
  });
}

async function runDelete() {
  if (!pendingDelete.value) return;
  deleting.value = true;
  try {
    await deleteOne(pendingDelete.value, restartAfter.value);
    toast.add({ title: `${pendingDelete.value} deleted`, color: "success" });
    deleteOpen.value = false;
    selectedJars.value = selectedJars.value.filter(
      (name) => name !== pendingDelete.value
    );
    await refreshJars();
  } catch (error) {
    toast.add({
      title: "Delete failed",
      description: errorMessage(error, "Could not delete the jar."),
      color: "error",
    });
  } finally {
    deleting.value = false;
  }
}

async function runBatchDelete() {
  if (!selectedJars.value.length) return;
  deleting.value = true;
  try {
    // Delete without restarting, then restart once at the end if requested.
    for (const name of selectedJars.value) {
      await deleteOne(name, false);
    }
    if (restartAfter.value && server.value?.running) {
      await $fetch(`/api/server/${id.value}/restart`, { method: "POST" });
    }
    toast.add({
      title: `${selectedJars.value.length} jars deleted`,
      color: "success",
    });
    batchDeleteOpen.value = false;
    selectedJars.value = [];
    await refreshJars();
  } catch (error) {
    toast.add({
      title: "Delete failed",
      description: errorMessage(error, "Could not delete all jars."),
      color: "error",
    });
    await refreshJars();
  } finally {
    deleting.value = false;
  }
}

// --- Display helpers ----------------------------------------------------------------

function formatSize(bytes: number) {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(1)} KiB`;
  return `${(kib / 1024).toFixed(2)} MiB`;
}

// --- Container identity changes (config edits recreate the container) ---------------

watch(id, () => {
  selectedJars.value = [];
  clientMods.value = null;
  uploadFiles.value = [];
  modrinthOpen.value = false;
  refreshJars();
  refreshUpdates();
});
</script>
