<template>
  <UCard>
    <template #header>
      <div class="flex items-start gap-3">
        <div class="hidden rounded-lg bg-primary/10 p-2 text-primary sm:block">
          <UIcon :name="icon" class="size-5 block" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <h3 class="font-semibold">{{ title }}</h3>
            <UBadge color="neutral" variant="subtle">{{
              entries.length
            }}</UBadge>
          </div>
        </div>
        <USwitch
          v-model="advanced"
          size="sm"
          label="Advanced"
          :aria-label="`Advanced mode for ${title}`"
          :disabled="disabled || (!advanced && pending)"
          class="shrink-0"
        />
      </div>
      <p class="mt-2 text-sm text-muted">{{ description }}</p>
      <div v-if="$slots.actions" class="mt-3 flex flex-wrap gap-2">
        <slot name="actions" />
      </div>
    </template>
    <div class="space-y-4">
      <UFormField
        v-if="advanced"
        :label="`${title} (comma or newline separated)`"
      >
        <UTextarea
          v-model="value"
          :disabled="disabled"
          :maxlength="kind === 'exclusions' ? 8192 : undefined"
          :rows="5"
          class="w-full font-mono"
        />
      </UFormField>
      <template v-else>
        <div v-if="entries.length" class="max-h-80 overflow-y-auto space-y-2">
          <div
            v-for="(entry, index) in entries"
            :key="`${index}:${entry}`"
            class="flex items-center gap-2 rounded-lg bg-elevated/50 px-3 py-2"
          >
            <UIcon
              name="i-heroicons-puzzle-piece-20-solid"
              class="size-4 shrink-0 text-muted"
            />
            <span class="min-w-0 flex-1 break-all text-sm">
              <span class="font-mono">{{ entry }}</span>
              <span v-if="labels?.[entry]" class="text-muted">
                &#123;{{ labels[entry] }}&#125;
              </span>
            </span>
            <UButton
              icon="i-heroicons-pencil-square-20-solid"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="`Edit ${entry}`"
              :disabled="disabled || editing !== null"
              @click="editEntry(index)"
            />
            <UButton
              icon="i-heroicons-trash-20-solid"
              color="error"
              variant="ghost"
              size="xs"
              :aria-label="`Remove ${entry}`"
              :disabled="disabled || editing !== null"
              @click="removeEntry(index)"
            />
          </div>
        </div>
        <p v-else class="py-2 text-sm text-muted">{{ emptyMessage }}</p>
        <UFormField
          :label="
            editing === null ? inputLabel : `Edit ${inputLabel.toLowerCase()}`
          "
          :error="inputError || undefined"
        >
          <div class="flex flex-wrap gap-2">
            <UInput
              v-model="input"
              :disabled="disabled"
              :placeholder="placeholder"
              class="min-w-40 flex-1 font-mono"
              @keydown.enter.prevent="applyEntry"
            />
            <UButton :disabled="disabled || !input.trim()" @click="applyEntry">
              {{ editing === null ? "Add" : "Update" }}
            </UButton>
            <UButton
              v-if="editing !== null"
              color="neutral"
              variant="ghost"
              :disabled="disabled"
              @click="clearInput"
            >
              Cancel
            </UButton>
          </div>
        </UFormField>
      </template>
      <p v-if="note" class="text-xs text-muted">{{ note }}</p>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import { parseModrinthProjects } from "#shared/utils/modrinthProjects";
import { updateModSettingsList } from "~/utils/modSettings";

const props = defineProps<{
  kind: "projects" | "exclusions";
  title: string;
  description: string;
  icon: string;
  inputLabel: string;
  placeholder: string;
  emptyMessage: string;
  note?: string;
  disabled?: boolean;
  labels?: Record<string, string>;
  resetKey: number;
}>();
const value = defineModel<string>({ required: true });
const pending = defineModel<boolean>("pending", { default: false });
const entries = computed(() => parseModrinthProjects(value.value));
const input = ref("");
const inputError = ref("");
const editing = ref<number | null>(null);
const editingValue = ref("");
const advanced = ref(false);

watch([input, editing], () => {
  pending.value = !!input.value.trim() || editing.value !== null;
});
watch(() => props.resetKey, clearInput);

function clearInput() {
  input.value = "";
  inputError.value = "";
  editing.value = null;
  editingValue.value = "";
}
function editEntry(index: number) {
  editing.value = index;
  editingValue.value = entries.value[index]!;
  input.value = editingValue.value;
  inputError.value = "";
}
function removeEntry(index: number) {
  value.value = entries.value.filter((_, i) => i !== index).join(",");
}
function applyEntry() {
  if (
    editing.value !== null &&
    entries.value[editing.value] !== editingValue.value
  ) {
    inputError.value = "This entry changed elsewhere. Cancel and try again.";
    return;
  }
  try {
    value.value = updateModSettingsList(
      value.value,
      input.value,
      props.kind,
      editing.value
    );
    clearInput();
  } catch (error) {
    inputError.value =
      error instanceof Error ? error.message : "Could not update the list.";
  }
}
</script>
