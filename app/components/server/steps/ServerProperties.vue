<template>
  <div class="space-y-4">
    <UFormField
      v-for="field in formFields"
      :key="field.name"
      :name="field.name"
      :label="field.label"
      :required="field.required"
    >
      <MotdEditor v-if="field.name === 'MOTD'" v-model="form.MOTD" />

      <UInput
        v-else-if="field.type === 'text'"
        v-model="form[field.name]"
        :placeholder="field.placeholder"
        autocomplete="off"
        class="w-full"
      />

      <UInput
        v-else-if="field.type === 'number'"
        v-model.number="form[field.name]"
        type="number"
        :placeholder="field.placeholder"
        autocomplete="off"
        class="w-full"
      />

      <UCheckbox
        v-else-if="field.type === 'checkbox'"
        v-model="form[field.name]"
      />

      <USelectMenu
        v-else-if="field.type === 'select'"
        v-model="form[field.name]"
        :items="field.options"
        value-key="value"
        class="w-full"
      />

      <UserList
        v-else-if="field.type === 'user-list'"
        v-model="form[field.name]"
      />
    </UFormField>

    <fieldset class="space-y-4">
      <legend class="font-semibold">World generation</legend>
      <p class="text-sm text-muted">
        These settings do not reset an existing world. Modpacks and custom
        generators may override them.
      </p>
      <UFormField
        name="SEED"
        label="World Seed"
        help="Text or number. Leave empty for a random seed when creating a new world."
      >
        <UInput
          v-model="seed"
          type="text"
          :maxlength="100"
          placeholder="Random"
          autocomplete="off"
          class="w-full font-mono"
        />
      </UFormField>
      <UFormField name="LEVEL_TYPE" label="World Type">
        <USelectMenu
          v-model="form.LEVEL_TYPE"
          :items="levelTypeOptions"
          value-key="value"
          class="w-full"
        />
      </UFormField>
      <UFormField
        name="GENERATE_STRUCTURES"
        label="Generate Structures"
        help="Allow structure generation where supported by the selected world generator."
      >
        <UCheckbox v-model="form.GENERATE_STRUCTURES" />
      </UFormField>
    </fieldset>

    <!-- BlueMap is a plugin/mod, so it only applies to mod-capable types. -->
    <UFormField
      v-if="bluemapSupported"
      name="BLUEMAP"
      label="BlueMap (3D web map)"
      help="Auto-installs the BlueMap plugin/mod and serves an interactive 3D map of the world through MCSM."
    >
      <UCheckbox v-model="form.BLUEMAP" />
    </UFormField>
  </div>
</template>

<script setup lang="ts">
import { levelTypeOptions } from "~/utils/world-generation";
import MotdEditor from "~/components/server/motd/MotdEditor.vue";

type KeysOfType<V> = {
  [K in keyof CreateForm]-?: CreateForm[K] extends V ? K : never;
}[keyof CreateForm];

// A union per input type, so the template can index the form with
// field.name and still get the matching value type after narrowing.
type FormField = { label: string; required: boolean; placeholder?: string } & (
  | { type: "text"; name: KeysOfType<string> }
  | { type: "number"; name: KeysOfType<number> }
  | { type: "checkbox"; name: KeysOfType<boolean> }
  | {
      type: "select";
      name: "DIFFICULTY";
      options: { label: string; value: CreateForm["DIFFICULTY"] }[];
    }
  | { type: "user-list"; name: "operators" | "whitelist" }
);

const formFields: FormField[] = [
  {
    name: "MOTD",
    label: "Message of the Day (MOTD)",
    type: "text",
    required: true,
    placeholder: "Welcome to the §3server!",
  },
  {
    name: "LEVEL",
    label: "World Name",
    type: "text",
    required: true,
    placeholder: "world",
  },
  {
    name: "DIFFICULTY",
    label: "Difficulty",
    type: "select",
    options: [
      { label: "Peaceful", value: "peaceful" },
      { label: "Easy", value: "easy" },
      { label: "Normal", value: "normal" },
      { label: "Hard", value: "hard" },
    ],
    required: true,
  },
  {
    name: "HARDCORE",
    label: "Hardcore",
    type: "checkbox",
    required: false,
  },
  {
    name: "MAX_PLAYERS",
    label: "Max Players",
    type: "number",
    placeholder: "20",
    required: true,
  },
  {
    name: "operators",
    label: "Operators",
    type: "user-list",
    required: false,
  },
  {
    name: "whitelist",
    label: "Whitelist",
    type: "user-list",
    required: false,
  },
  {
    name: "ONLINE_MODE",
    label: "Online Mode",
    type: "checkbox",
    required: false,
  },
  {
    name: "ALLOW_FLIGHT",
    label: "Allow Flight",
    type: "checkbox",
    required: false,
  },
];

const form = useCreateForm();
const seed = useNullableFormField("SEED");

const bluemapSupported = computed(() =>
  ["PAPER", "FABRIC", "FORGE", "NEOFORGE", "AUTO_CURSEFORGE"].includes(
    form.value.type ?? ""
  )
);
</script>
