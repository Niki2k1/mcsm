<template>
  <div class="space-y-4">
    <!-- Summary header -->
    <UCard :ui="{ body: 'p-4 sm:p-4' }">
      <div class="flex items-center gap-4">
        <img
          v-if="typeMeta?.icon"
          :src="typeMeta.icon"
          :alt="typeMeta.name"
          class="size-12 shrink-0"
        />
        <div class="min-w-0">
          <h3 class="text-lg font-bold truncate">
            {{ form.name || "Unnamed Server" }}
          </h3>
          <p class="text-sm text-muted truncate">
            {{ fullAddress || "No address configured" }}
          </p>
        </div>
        <UBadge
          v-if="typeMeta"
          class="ml-auto shrink-0"
          color="primary"
          variant="subtle"
        >
          {{ typeMeta.name }}
        </UBadge>
      </div>
    </UCard>

    <!-- Server -->
    <UCard :ui="{ body: 'p-0 sm:p-0', header: 'px-4 py-3 sm:px-4' }">
      <template #header><h4 class="font-semibold">Server</h4></template>
      <dl class="divide-y divide-default">
        <ReviewRow label="Type">{{ typeMeta?.name ?? "—" }}</ReviewRow>
        <ReviewRow v-if="versionLabel" label="Version">
          {{ versionLabel }}
        </ReviewRow>
        <ReviewRow label="JVM heap memory">{{ form.memory ?? "—" }}</ReviewRow>
        <ReviewRow label="Container RAM">
          {{
            form.unlimitedMemory
              ? "Uncapped"
              : `${form.memory} heap + ${form.memoryOverhead} GiB overhead`
          }}
        </ReviewRow>
        <ReviewRow
          v-if="form.JAVA_VERSION && form.JAVA_VERSION !== 'latest'"
          label="Java"
        >
          {{ form.JAVA_VERSION }}
        </ReviewRow>
        <ReviewRow v-if="bluemapEnabled" label="BlueMap">
          <BoolBadge :value="true" />
        </ReviewRow>
        <ReviewRow v-if="form.MODRINTH_PROJECTS" label="Modrinth projects">
          {{ form.MODRINTH_PROJECTS }}
        </ReviewRow>
        <ReviewRow v-if="form.FTB_MODPACK_ID" label="Modpack ID">
          {{ form.FTB_MODPACK_ID }}
        </ReviewRow>
        <ReviewRow
          v-if="form.FTB_MODPACK_VERSION_ID"
          label="Modpack Version ID"
        >
          {{ form.FTB_MODPACK_VERSION_ID }}
        </ReviewRow>
        <ReviewRow v-if="form.CF_SLUG" label="CurseForge Slug">
          {{ form.CF_SLUG }}
        </ReviewRow>
        <ReviewRow v-if="form.CF_FILE_ID" label="CurseForge File ID">
          {{ form.CF_FILE_ID }}
        </ReviewRow>
        <ReviewRow
          v-if="form.type === 'AUTO_CURSEFORGE' && form.CF_EXCLUDE_MODS"
          label="Excluded CurseForge mods"
        >
          {{ form.CF_EXCLUDE_MODS }}
        </ReviewRow>
      </dl>
    </UCard>

    <!-- Connection -->
    <UCard :ui="{ body: 'p-0 sm:p-0', header: 'px-4 py-3 sm:px-4' }">
      <template #header><h4 class="font-semibold">Connection</h4></template>
      <dl class="divide-y divide-default">
        <ReviewRow label="Address">
          <span class="font-mono">{{ fullAddress || "—" }}</span>
        </ReviewRow>
        <ReviewRow label="Host Port">{{ form.hostPort || "—" }}</ReviewRow>
        <ReviewRow v-if="voiceChatEnabled" label="Voice Chat (UDP)">
          {{ form.voicePort || `Auto (${VOICE_CHAT_DEFAULT_PORT}+)` }}
        </ReviewRow>
      </dl>
    </UCard>

    <!-- World & Gameplay -->
    <UCard :ui="{ body: 'p-0 sm:p-0', header: 'px-4 py-3 sm:px-4' }">
      <template #header>
        <h4 class="font-semibold">World &amp; Gameplay</h4>
      </template>
      <dl class="divide-y divide-default">
        <ReviewRow label="MOTD">
          <MotdPreview v-if="form.MOTD" :motd="form.MOTD" />
          <span v-else class="text-muted">—</span>
        </ReviewRow>
        <ReviewRow label="World Name">{{ form.LEVEL || "world" }}</ReviewRow>
        <ReviewRow label="World Seed">
          <span
            class="whitespace-pre-wrap [overflow-wrap:anywhere] font-mono"
            >{{
              form.SEED || (state.mode === "edit" ? "Not set" : "Random")
            }}</span
          >
        </ReviewRow>
        <ReviewRow label="World Type">{{ worldTypeLabel }}</ReviewRow>
        <ReviewRow label="Generate Structures">
          <BoolBadge :value="form.GENERATE_STRUCTURES" />
        </ReviewRow>
        <ReviewRow label="Difficulty">
          <span class="capitalize">{{ form.DIFFICULTY }}</span>
        </ReviewRow>
        <ReviewRow label="Max Players">{{ form.MAX_PLAYERS }}</ReviewRow>
        <ReviewRow label="Hardcore"
          ><BoolBadge :value="form.HARDCORE"
        /></ReviewRow>
        <ReviewRow label="Online Mode">
          <BoolBadge :value="form.ONLINE_MODE" />
        </ReviewRow>
        <ReviewRow label="Allow Flight">
          <BoolBadge :value="form.ALLOW_FLIGHT" />
        </ReviewRow>
      </dl>
    </UCard>

    <!-- Players -->
    <UCard :ui="{ body: 'p-0 sm:p-0', header: 'px-4 py-3 sm:px-4' }">
      <template #header><h4 class="font-semibold">Players</h4></template>
      <dl class="divide-y divide-default">
        <ReviewRow label="Operators">
          <PlayerPills :players="form.operators" />
        </ReviewRow>
        <ReviewRow label="Whitelist">
          <PlayerPills :players="form.whitelist" />
        </ReviewRow>
      </dl>
    </UCard>
  </div>
</template>

<script setup lang="ts">
import { levelTypeOptions } from "~/utils/world-generation";
import MotdPreview from "~/components/server/motd/MotdPreview.vue";
import {
  serverTypeSupportsVoiceChat,
  VOICE_CHAT_DEFAULT_PORT,
} from "#shared/utils/voiceChat";
import vanilla from "~/assets/vanilla.webp";
import ftb from "~/assets/ftb.svg";
import curseforge from "~/assets/curseforge.svg";
import modrinth from "~/assets/modrinth.svg";
import paper from "~/assets/paper.svg";
import fabric from "~/assets/fabric.png";
import forge from "~/assets/forge.svg";
import neoforge from "~/assets/neoforge.svg";

const form = useCreateForm();
const { state } = useServerModal();
const worldTypeLabel = computed(
  () =>
    levelTypeOptions.find((option) => option.value === form.value.LEVEL_TYPE)
      ?.label ?? form.value.LEVEL_TYPE
);

const typeMeta = computed(() => {
  const types: Record<string, { name: string; icon: string }> = {
    VANILLA: { name: "Vanilla", icon: vanilla },
    FTBA: { name: "Feed The Beast", icon: ftb },
    AUTO_CURSEFORGE: { name: "CurseForge", icon: curseforge },
    MODRINTH: { name: "Modrinth", icon: modrinth },
    PAPER: { name: "Paper", icon: paper },
    FABRIC: { name: "Fabric", icon: fabric },
    FORGE: { name: "Forge", icon: forge },
    NEOFORGE: { name: "NeoForge", icon: neoforge },
  };

  return form.value.type ? types[form.value.type] : null;
});

const bluemapEnabled = computed(
  () =>
    form.value.BLUEMAP &&
    ["PAPER", "FABRIC", "FORGE", "NEOFORGE", "AUTO_CURSEFORGE"].includes(
      form.value.type ?? ""
    )
);

const voiceChatEnabled = computed(
  () => form.value.VOICE_CHAT && serverTypeSupportsVoiceChat(form.value.type)
);

const fullAddress = computed(() => {
  const subdomain =
    form.value.subdomain ||
    (form.value.name ?? "").toLocaleLowerCase().replaceAll(" ", "-");

  if (!subdomain || !form.value.domain) return "";

  return `${subdomain}.${form.value.domain}`;
});

const versionLabel = computed(() => {
  const version = form.value.VERSION as unknown;

  if (!version) return null;
  if (typeof version === "string") return version;
  if (typeof version === "object" && version && "label" in version) {
    return (version as { label: string }).label;
  }

  return null;
});
</script>
