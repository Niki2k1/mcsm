<template>
  <div class="space-y-4">
    <UFormField
      name="unlimitedMemory"
      label="Uncapped container RAM"
      help="Removes the Docker RAM limit, not the JVM heap limit. The container can consume all available host RAM."
    >
      <USwitch v-model="unlimited" />
    </UFormField>

    <UFormField
      name="memoryOverhead"
      label="Container memory overhead"
      help="Extra RAM above the JVM heap for native memory and container processes. Default: 1 GiB; increase for large modpacks."
    >
      <div class="flex items-center gap-1.5">
        <UInput
          v-model.number="overhead"
          type="number"
          :min="0"
          :max="64"
          :step="0.5"
          :disabled="unlimited"
          class="w-24"
        />
        <span class="text-sm text-muted">GiB</span>
      </div>
    </UFormField>
  </div>
</template>

<script setup lang="ts">
const overhead = defineModel<number>("overhead", { required: true });
const unlimited = defineModel<boolean>("unlimited", { required: true });
</script>
