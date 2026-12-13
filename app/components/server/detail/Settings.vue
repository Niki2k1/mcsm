<template>
  <div v-if="server" class="space-y-6">
    <!-- General -->
    <UCard>
      <template #header>
        <div>
          <h3 class="font-semibold">General</h3>
          <p class="text-sm text-muted">
            Server identity. Saving recreates the container — the world is kept.
          </p>
        </div>
      </template>

      <div v-if="server.config" class="space-y-4 max-w-lg">
        <UFormField label="Server Name" name="name">
          <UInput v-model="general.name" class="w-full" />
        </UFormField>

        <UFormField
          label="Domain"
          name="domain"
          help="Players connect via subdomain.domain — changing it updates the proxy routing."
        >
          <div class="grid grid-cols-3 gap-2">
            <UInput
              v-model="general.subdomain"
              class="col-span-2"
              placeholder="my-server"
            />
            <USelectMenu
              v-model="general.domain"
              :items="domainOptions"
              value-key="value"
              placeholder="Domain"
            />
          </div>
        </UFormField>

        <UFormField
          label="Host Port"
          name="hostPort"
          help="Optionally publish the server on a host port, reachable at <server-ip>:<port>. Leave empty to route through the proxy only."
        >
          <UInput
            v-model.number="hostPort"
            type="number"
            :min="1"
            :max="65535"
            placeholder="25566"
            autocomplete="off"
            class="w-full"
          />
        </UFormField>

        <template v-if="voiceChatSupported">
          <UFormField
            label="Voice chat"
            name="VOICE_CHAT"
            help="Installs Simple Voice Chat and publishes its UDP port directly on the host (the proxy only forwards TCP)."
          >
            <USwitch v-model="general.VOICE_CHAT" />
          </UFormField>

          <UFormField
            v-if="general.VOICE_CHAT"
            label="Voice chat port (UDP)"
            name="voicePort"
            :help="`Leave empty to pick the next free port from ${VOICE_CHAT_DEFAULT_PORT}. Open it in the host's firewall.`"
          >
            <UInput
              v-model.number="voicePort"
              type="number"
              :min="1"
              :max="65535"
              :placeholder="`Auto (${VOICE_CHAT_DEFAULT_PORT}+)`"
              autocomplete="off"
              class="w-full"
            />
          </UFormField>
        </template>
      </div>

      <p v-else class="text-sm text-muted">
        This server has no stored configuration, so its identity can't be edited
        here.
      </p>

      <template v-if="server.config" #footer>
        <div class="flex justify-end">
          <UButton
            :disabled="!generalDirty"
            :loading="saving"
            @click="saveGeneral"
          >
            Save
          </UButton>
        </div>
      </template>
    </UCard>

    <!-- Duplicate (creates a new server, so admin only) -->
    <UCard v-if="server.config && can('admin')">
      <template #header>
        <div>
          <h3 class="font-semibold">Duplicate</h3>
          <p class="text-sm text-muted">
            Create an independent copy of this server — handy for testing
            changes without touching the original.
          </p>
        </div>
      </template>

      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="min-w-0">
          <p class="text-sm font-medium">Duplicate server</p>
          <p class="text-xs text-muted">
            The new server gets the same configuration and (optionally) a copy
            of the world. It runs under its own subdomain; a published host port
            is not copied.
          </p>
        </div>
        <UButton variant="soft" @click="openDuplicate">Duplicate</UButton>
      </div>
    </UCard>

    <!-- Storage: only when the world lives outside the configured data root -->
    <UCard v-if="server.config && can('admin') && storageMoved">
      <template #header>
        <div>
          <h3 class="font-semibold">Storage</h3>
          <p class="text-sm text-muted">
            This world was created before the data root
            (<code>NUXT_DOCKER_DATA_ROOT</code>) changed and still lives in the
            old location.
          </p>
        </div>
      </template>

      <div class="flex flex-wrap items-center justify-between gap-4">
        <dl class="min-w-0 text-xs space-y-1">
          <div>
            <dt class="text-muted inline">Current:</dt>
            <dd class="font-mono inline ms-1 break-all">
              {{ server.volumeSource }}
            </dd>
          </div>
          <div>
            <dt class="text-muted inline">Configured:</dt>
            <dd class="font-mono inline ms-1 break-all">
              {{ server.targetSource }}
            </dd>
          </div>
        </dl>
        <UButton variant="soft" @click="relocateOpen = true">
          Move world
        </UButton>
      </div>
    </UCard>

    <!-- Danger Zone -->
    <UCard class="ring-error/40" :ui="{ header: 'bg-error/5 rounded-t-lg' }">
      <template #header>
        <div>
          <h3 class="font-semibold text-error">Danger Zone</h3>
          <p class="text-sm text-muted">Careful — these can't be undone.</p>
        </div>
      </template>

      <div class="divide-y divide-default">
        <div
          class="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
        >
          <div class="min-w-0">
            <p class="text-sm font-medium">Reset world</p>
            <p class="text-xs text-muted">
              Backs up the current world, then starts a fresh one. Earlier
              worlds stay restorable from Backups.
            </p>
          </div>
          <UButton
            color="error"
            variant="soft"
            :loading="resetting"
            @click="resetOpen = true"
          >
            Reset world
          </UButton>
        </div>

        <div
          v-if="server.config && serverRuntime(server.config.type) === 'itzg'"
          class="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
        >
          <div class="min-w-0">
            <p class="text-sm font-medium">Change server variant</p>
            <p class="text-xs text-muted">
              Switch the server software (e.g. Vanilla → Paper) to use plugins
              or mods. The world is kept and a backup is created first.
            </p>
          </div>
          <UButton color="error" variant="soft" @click="openMigrate">
            Change variant
          </UButton>
        </div>

        <div
          v-if="can('admin')"
          class="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
        >
          <div class="min-w-0">
            <p class="text-sm font-medium">Delete server</p>
            <p class="text-xs text-muted">
              Removes the container. The world volume is kept, so a new server
              with the same name can pick the world up again.
            </p>
          </div>
          <UButton color="error" variant="soft" @click="openDelete(false)">
            Delete server
          </UButton>
        </div>

        <div
          v-if="can('admin')"
          class="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
        >
          <div class="min-w-0">
            <p class="text-sm font-medium">Delete server and world</p>
            <p class="text-xs text-muted">
              Removes the container <strong>and</strong> the world volume. All
              world data is permanently lost.
            </p>
          </div>
          <UButton color="error" @click="openDelete(true)">
            Delete everything
          </UButton>
        </div>
      </div>
    </UCard>

    <!-- World reset confirmation -->
    <UModal
      v-model:open="resetOpen"
      title="Reset world"
      description="The current world is backed up first, then deleted. The server boots a brand-new world."
    >
      <template #body>
        <UAlert
          icon="i-heroicons-archive-box"
          color="info"
          variant="soft"
          title="Nothing is lost"
          :description="`A backup is created automatically before the reset. Restore it anytime from Backups.${server?.running ? ' The server restarts during the reset.' : ''}`"
        />
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="resetting"
            @click="resetOpen = false"
          >
            Keep current world
          </UButton>
          <UButton color="error" :loading="resetting" @click="resetWorld">
            Back up &amp; reset
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Delete confirmation -->
    <UModal
      v-model:open="deleteOpen"
      :title="deleteWithVolume ? 'Delete server and world' : 'Delete server'"
      :description="
        deleteWithVolume
          ? 'The container and the world volume will be permanently deleted.'
          : `The container will be removed. The world volume “${server.volume}” is kept.`
      "
    >
      <template #body>
        <div class="space-y-3">
          <UAlert
            v-if="deleteWithVolume"
            icon="i-heroicons-exclamation-triangle"
            color="error"
            variant="soft"
            title="This deletes the world"
            description="There is no way to recover the world data after this."
          />
          <template v-if="deleteWithVolume">
            <p class="text-sm">
              Type
              <span class="font-mono font-semibold">{{ server.name }}</span>
              to confirm.
            </p>
            <UInput
              v-model="confirmName"
              class="w-full"
              :placeholder="server.name"
              autocomplete="off"
            />
          </template>
        </div>
      </template>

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
          <UButton
            color="error"
            :disabled="deleteWithVolume && confirmName !== server.name"
            :loading="deleting"
            @click="runDelete"
          >
            {{ deleteWithVolume ? "Delete everything" : "Delete server" }}
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Duplicate -->
    <UModal
      v-model:open="duplicateOpen"
      title="Duplicate server"
      description="Creates a new server with the same configuration. Copying a large world can take a while."
    >
      <template #body>
        <div class="space-y-4">
          <UFormField label="Name" name="duplicateName">
            <UInput
              v-model="duplicateName"
              class="w-full"
              placeholder="My Server Copy"
              autocomplete="off"
            />
          </UFormField>

          <UFormField
            label="Copy world data"
            name="duplicateCopyWorld"
            help="Copies the entire world volume (worlds, plugins/mods, configs). Turn off to start the copy with a fresh world."
          >
            <USwitch v-model="duplicateCopyWorld" />
          </UFormField>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="duplicating"
            @click="duplicateOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            :disabled="!duplicateName.trim()"
            :loading="duplicating"
            @click="runDuplicate"
          >
            Duplicate
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Relocate -->
    <UModal
      v-model:open="relocateOpen"
      title="Move world"
      description="The server stops, its world moves to the configured data root and the container is recreated there."
    >
      <template #body>
        <div class="space-y-3 text-sm">
          <p>
            If the new location already shows the same files (e.g. Unraid's
            <code>/mnt/user</code> and <code>/mnt/cache</code> paths of one
            share), only the mount switches. Otherwise the world is copied,
            which can take a while for large worlds.
          </p>
          <p class="text-muted">
            The old copy is never deleted automatically. After a copy, remove
            <span class="font-mono break-all">{{ server.volumeSource }}</span>
            yourself once the server runs fine.
          </p>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="relocating"
            @click="relocateOpen = false"
          >
            Cancel
          </UButton>
          <UButton :loading="relocating" @click="runRelocate">
            Move world
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Variant migration -->
    <UModal
      v-model:open="migrateOpen"
      title="Change server variant"
      :description="`Currently running ${currentVariantName}. The world is kept — a backup is created before anything changes.`"
    >
      <template #body>
        <div class="space-y-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              v-for="variant in variantOptions"
              :key="variant.value"
              type="button"
              class="text-left rounded-lg ring-1 ring-default p-3 flex gap-3 items-center transition-all hover:ring-primary cursor-pointer"
              :class="{
                'ring-2 ring-primary': migrateTarget === variant.value,
              }"
              @click="migrateTarget = variant.value"
            >
              <img
                :src="variant.icon"
                :alt="variant.name"
                class="size-8 shrink-0"
              />
              <div class="min-w-0">
                <p class="text-sm font-semibold">{{ variant.name }}</p>
                <p class="text-xs text-muted">{{ variant.description }}</p>
              </div>
            </button>
          </div>

          <UAlert
            icon="i-heroicons-exclamation-triangle"
            color="warning"
            variant="soft"
            title="Plugins and mods don't carry over"
            description="Files only the old variant can load (its plugins/mods and loader files) are removed, and world features added by mods stop working. Everything is backed up first, so the old setup stays restorable from Backups. The server starts after the migration to install the new software."
          />

          <p class="text-sm">
            Type
            <span class="font-mono font-semibold">{{ server.name }}</span>
            to confirm.
          </p>
          <UInput
            v-model="migrateConfirmName"
            class="w-full"
            :placeholder="server.name"
            autocomplete="off"
          />
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="migrating"
            @click="migrateOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            color="error"
            :disabled="!migrateTarget || migrateConfirmName !== server.name"
            :loading="migrating"
            @click="runMigrate"
          >
            {{
              migrateTarget
                ? `Migrate to ${variantName(migrateTarget)}`
                : "Migrate"
            }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import vanilla from "~/assets/vanilla.webp";
import paper from "~/assets/paper.svg";
import fabric from "~/assets/fabric.png";
import forge from "~/assets/forge.svg";
import neoforge from "~/assets/neoforge.svg";
import {
  serverTypeSupportsVoiceChat,
  VOICE_CHAT_DEFAULT_PORT,
} from "#shared/utils/voiceChat";
import { serverRuntime } from "#shared/utils/serverRuntimes";

const { id, server, can, refresh: refreshServer } = useServerDetail();
const toast = useToast();

// --- General (name / domain) --------------------------------------------------

const general = reactive({
  name: "",
  subdomain: "",
  domain: "",
  hostPort: null as number | null,
  VOICE_CHAT: false,
  voicePort: null as number | null,
});

function resetGeneral() {
  const config = server.value?.config;
  general.name = config?.name ?? server.value?.name ?? "";
  general.subdomain = config?.subdomain ?? "";
  general.domain = config?.domain ?? "";
  general.hostPort = config?.hostPort ?? null;
  general.VOICE_CHAT = config?.VOICE_CHAT ?? false;
  general.voicePort = config?.voicePort ?? null;
}

// A cleared number input yields "" (not null), which the server's schema
// rejects — coerce anything non-numeric back to null.
const hostPort = computed({
  get: () => general.hostPort,
  set(value: number | string | null) {
    general.hostPort = typeof value === "number" ? value : null;
  },
});

const voicePort = computed({
  get: () => general.voicePort,
  set(value: number | string | null) {
    general.voicePort = typeof value === "number" ? value : null;
  },
});

const voiceChatSupported = computed(() =>
  serverTypeSupportsVoiceChat(server.value?.config?.type)
);

watch(server, resetGeneral, { immediate: true });

const generalDirty = computed(() => {
  const config = server.value?.config;
  if (!config) return false;
  return (
    general.name !== (config.name ?? "") ||
    general.subdomain !== (config.subdomain ?? "") ||
    general.domain !== (config.domain ?? "") ||
    general.hostPort !== (config.hostPort ?? null) ||
    general.VOICE_CHAT !== (config.VOICE_CHAT ?? false) ||
    general.voicePort !== (config.voicePort ?? null)
  );
});

const { data: domains } = useFetch<string[]>("/api/domains", {
  default: () => [],
});

const domainOptions = computed(() =>
  domains.value.map((domain) => ({ label: `.${domain}`, value: domain }))
);

const saving = ref(false);

async function saveGeneral() {
  const config = server.value?.config;
  if (!config) return;
  saving.value = true;
  try {
    await $fetch(`/api/server/${id.value}`, {
      method: "PUT",
      body: {
        ...config,
        name: general.name,
        subdomain: general.subdomain || null,
        domain: general.domain,
        hostPort: general.hostPort,
        VOICE_CHAT: general.VOICE_CHAT,
        voicePort: general.voicePort,
      },
    });

    toast.add({ title: "Server updated", color: "success" });
    await Promise.all([refreshServer(), refreshNuxtData("servers")]);
  } catch (error) {
    toast.add({
      title: "Error",
      description: errorMessage(error, "Failed to update the server."),
      color: "error",
    });
  } finally {
    saving.value = false;
  }
}

// --- Duplicate ------------------------------------------------------------------

const duplicateOpen = ref(false);
const duplicating = ref(false);
const duplicateName = ref("");
const duplicateCopyWorld = ref(true);

function openDuplicate() {
  duplicateName.value = `${server.value?.name ?? "Server"} Copy`;
  duplicateCopyWorld.value = true;
  duplicateOpen.value = true;
}

async function runDuplicate() {
  duplicating.value = true;
  try {
    const result = await $fetch<{ id: string; name: string }>(
      `/api/server/${id.value}/duplicate`,
      {
        method: "POST",
        body: {
          name: duplicateName.value.trim(),
          copyWorld: duplicateCopyWorld.value,
        },
      }
    );

    toast.add({
      title: "Server duplicated",
      description: `“${duplicateName.value.trim()}” is starting.`,
      color: "success",
    });

    duplicateOpen.value = false;
    await refreshNuxtData("servers");
    await navigateTo(`/server/${result.id}`);
  } catch (error) {
    toast.add({
      title: "Error",
      description: errorMessage(error, "Failed to duplicate the server."),
      color: "error",
    });
  } finally {
    duplicating.value = false;
  }
}

// --- Storage relocation ---------------------------------------------------------

const storageMoved = computed(
  () =>
    !!server.value?.targetSource &&
    server.value.volumeSource !== server.value.targetSource
);

const relocateOpen = ref(false);
const relocating = ref(false);

async function runRelocate() {
  relocating.value = true;
  try {
    const result = await $fetch<{
      id: string;
      mode: "same" | "copied";
      from: string;
    }>(`/api/server/${id.value}/relocate`, { method: "POST" });

    toast.add({
      title: "World moved",
      description:
        result.mode === "copied"
          ? `The world was copied. The old copy at ${result.from} is still there; delete it once everything works.`
          : "The server now uses the configured data root.",
      color: "success",
    });

    relocateOpen.value = false;
    await Promise.all([refreshServer(), refreshNuxtData("servers")]);
  } catch (error) {
    toast.add({
      title: "Error",
      description: errorMessage(error, "Failed to move the world."),
      color: "error",
    });
  } finally {
    relocating.value = false;
  }
}

// --- World reset ---------------------------------------------------------------

const resetOpen = ref(false);
const resetting = ref(false);

async function resetWorld() {
  resetting.value = true;
  try {
    const result = await $fetch<{ backupId: number; restarted: boolean }>(
      `/api/server/${id.value}/world/reset`,
      { method: "POST" }
    );
    resetOpen.value = false;
    toast.add({
      title: "World reset",
      description: `The previous world was saved as backup #${result.backupId}. ${
        result.restarted
          ? "A fresh world is generating."
          : "A fresh world generates on the next start."
      }`,
      color: "success",
    });
    await refreshServer();
  } catch (error) {
    toast.add({
      title: "World reset failed",
      description: errorMessage(error, "Could not reset the world."),
      color: "error",
    });
  } finally {
    resetting.value = false;
  }
}

// --- Danger zone: variant migration ----------------------------------------------

/**
 * Variants a server can migrate to. Modpack types are not offered — see the
 * matching MIGRATION_TARGETS list in the variant endpoint.
 */
const VARIANTS = [
  {
    value: "VANILLA",
    name: "Vanilla",
    icon: vanilla,
    description: "Plain Minecraft, no plugins or mods.",
  },
  {
    value: "PAPER",
    name: "Paper",
    icon: paper,
    description: "High-performance server with plugin support.",
  },
  {
    value: "FABRIC",
    name: "Fabric",
    icon: fabric,
    description: "Modular, lightweight mod loader.",
  },
  {
    value: "FORGE",
    name: "Forge",
    icon: forge,
    description: "The classic mod loader.",
  },
  {
    value: "NEOFORGE",
    name: "NeoForge",
    icon: neoforge,
    description: "A modding API for Minecraft: Java Edition, based on Forge.",
  },
];

const migrateOpen = ref(false);
const migrating = ref(false);
const migrateTarget = ref<string | null>(null);
const migrateConfirmName = ref("");

const variantOptions = computed(() =>
  VARIANTS.filter((variant) => variant.value !== server.value?.config?.type)
);

function variantName(value: string) {
  return VARIANTS.find((variant) => variant.value === value)?.name ?? value;
}

const currentVariantName = computed(() =>
  variantName(server.value?.config?.type ?? "")
);

function openMigrate() {
  migrateTarget.value = null;
  migrateConfirmName.value = "";
  migrateOpen.value = true;
}

async function runMigrate() {
  if (!migrateTarget.value) return;
  migrating.value = true;
  try {
    await $fetch(`/api/server/${id.value}/variant`, {
      method: "POST",
      body: { type: migrateTarget.value },
    });

    toast.add({
      title: "Server variant changed",
      description: `The server is starting as ${variantName(migrateTarget.value)}. The previous setup was saved as a backup.`,
      color: "success",
    });

    migrateOpen.value = false;
    await Promise.all([refreshServer(), refreshNuxtData("servers")]);
  } catch (error) {
    toast.add({
      title: "Error",
      description: errorMessage(error, "Failed to change the server variant."),
      color: "error",
    });
  } finally {
    migrating.value = false;
  }
}

// --- Danger zone ----------------------------------------------------------------

const deleteOpen = ref(false);
const deleteWithVolume = ref(false);
const deleting = ref(false);
const confirmName = ref("");

function openDelete(withVolume: boolean) {
  deleteWithVolume.value = withVolume;
  confirmName.value = "";
  deleteOpen.value = true;
}

async function runDelete() {
  deleting.value = true;
  try {
    await $fetch(`/api/server/${id.value}`, {
      method: "DELETE",
      query: { removeVolume: deleteWithVolume.value ? "true" : "false" },
    });

    toast.add({
      title: "Server deleted",
      description: deleteWithVolume.value
        ? "The server and its world are gone."
        : "The server was removed; the world volume is kept.",
      color: "success",
    });

    deleteOpen.value = false;
    await refreshNuxtData("servers");
    await navigateTo("/");
  } catch (error) {
    toast.add({
      title: "Error",
      description: errorMessage(error, "Failed to delete the server."),
      color: "error",
    });
  } finally {
    deleting.value = false;
  }
}
</script>
