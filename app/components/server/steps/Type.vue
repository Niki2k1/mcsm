<template>
  <div class="space-y-4">
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <button
        v-for="type in types"
        :key="type.value"
        type="button"
        :disabled="type.disabled"
        class="text-left rounded-lg ring-1 ring-default p-4 flex gap-3 items-start transition-all"
        :class="{
          'ring-2 ring-primary': form.type === type.value,
          'hover:ring-primary cursor-pointer': !type.disabled,
          'opacity-50 cursor-not-allowed': type.disabled,
        }"
        @click="!type.disabled && (form.type = type.value)"
      >
        <img :src="type.icon" :alt="type.name" class="size-12 shrink-0" />
        <div>
          <p class="font-semibold">{{ type.name }}</p>
          <p class="text-sm text-muted">{{ type.description }}</p>
        </div>
      </button>
    </div>

    <div v-if="choosenType?.customFields?.length" class="space-y-3">
      <h3 class="text-md font-bold">
        Settings for <span class="text-primary">{{ choosenType?.name }}</span>
      </h3>

      <UFormField
        v-for="field in choosenType?.customFields"
        :key="field.name"
        :name="field.name"
        :label="field.label"
        :required="field.required"
      >
        <USelectMenu
          v-if="field.type === 'version'"
          v-model="version"
          :items="versionOptions"
          placeholder="Latest"
          class="w-full"
        />
        <UInput
          v-else
          :model-value="form[field.name] ?? undefined"
          :type="field.type"
          :placeholder="field.placeholder"
          class="w-full"
          @update:model-value="form[field.name] = String($event) || null"
        />
      </UFormField>
    </div>
  </div>
</template>

<script lang="ts" setup>
import vanilla from "~/assets/vanilla.webp";
import ftb from "~/assets/ftb.svg";
import curseforge from "~/assets/curseforge.svg";
import modrinth from "~/assets/modrinth.svg";

import paper from "~/assets/paper.svg";
import fabric from "~/assets/fabric.png";
import forge from "~/assets/forge.svg";
import neoforge from "~/assets/neoforge.svg";
import calcite from "~/assets/calcite.svg";
import {
  CALCITE_MINECRAFT_VERSION,
  runtimeFeatures,
} from "#shared/utils/serverRuntimes";

const form = useCreateForm();

const { data: versionOptions } = useFetch<VersionOption[]>(
  "/api/minecraft/versions",
  { default: () => [] }
);

const version = computed({
  get: () => form.value.VERSION ?? undefined,
  set: (value) => {
    form.value.VERSION = value ?? null;
  },
});

type CustomField = { label: string; required?: boolean } & (
  | { type: "version"; name: "VERSION" }
  | { type: "text"; name: NullableStringKey; placeholder?: string }
);

const versionField: CustomField = {
  name: "VERSION",
  label: "Version",
  required: false,
  type: "version",
};

const types: {
  name: string;
  value: string;
  description: string;
  icon: string;
  disabled?: boolean;
  customFields?: CustomField[];
}[] = [
  {
    name: "Vanilla",
    value: "VANILLA",
    description: "Vanilla Minecraft server.",
    icon: vanilla,
    customFields: [versionField],
  },
  {
    name: "Feed The Beast",
    value: "FTBA",
    description: "Feed The Beast modpack server.",
    icon: ftb,
    customFields: [
      {
        name: "FTB_MODPACK_ID",
        label: "Modpack ID",
        required: true,
        type: "text",
      },
      {
        name: "FTB_MODPACK_VERSION_ID",
        label: "Modpack Version ID",
        required: false,
        type: "text",
      },
    ],
  },
  {
    name: "CurseForge",
    value: "AUTO_CURSEFORGE",
    description:
      "CurseForge modpack server. Set the API key once in Admin → Secrets.",
    icon: curseforge,
    customFields: [
      {
        name: "CF_SLUG",
        label: "Slug",
        required: true,
        type: "text",
        placeholder: "all-the-mods-8",
      },
      {
        name: "CF_FILE_ID",
        label: "File ID",
        type: "text",
      },
    ],
  },
  {
    name: "Modrinth",
    value: "MODRINTH",
    description: "Modrinth modpack server.",
    icon: modrinth,
    disabled: true,
  },
  {
    name: "Paper",
    value: "PAPER",
    description:
      "PaperMC enhances Minecraft with fast, secure software, an expanding API, and reliable support.",
    icon: paper,
    customFields: [versionField],
  },
  {
    name: "Fabric",
    value: "FABRIC",
    description: "Fabric is a modular, lightweight mod loader for Minecraft",
    icon: fabric,
    customFields: [versionField],
  },
  {
    name: "Forge",
    value: "FORGE",
    description:
      "Minecraft Forge is a free, open-source server that allows players to install and run Minecraft mods.",
    icon: forge,
    customFields: [versionField],
  },
  {
    name: "NeoForge",
    value: "NEOFORGE",
    description: "A modding API for Minecraft: Java Edition, based on Forge",
    icon: neoforge,
    customFields: [versionField],
  },
  {
    name: "Calcite",
    value: "CALCITE",
    description: `Experimental server written from scratch, without Java. Minecraft ${CALCITE_MINECRAFT_VERSION} only; no plugins or mods.`,
    icon: calcite,
  },
];

// A runtime without a version picker ships one version; store it so the
// server's details show what it runs, and drop it again when switching back
// so the other types don't inherit a version they may not offer.
watch(
  () => form.value.type,
  (type, previous) => {
    if (!runtimeFeatures(type).versionSelect) {
      form.value.VERSION = {
        label: CALCITE_MINECRAFT_VERSION,
        value: CALCITE_MINECRAFT_VERSION,
      };
    } else if (previous && !runtimeFeatures(previous).versionSelect) {
      form.value.VERSION = null;
    }
  }
);

const choosenType = computed(() =>
  types.find((type) => type.value === form.value.type)
);
</script>
