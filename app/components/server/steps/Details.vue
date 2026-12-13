<template>
  <div class="space-y-4">
    <UFormField name="name" label="Name" required>
      <UInput
        v-model="name"
        placeholder="My Awesome Server"
        autocomplete="off"
        class="w-full"
      />
    </UFormField>

    <UFormField
      name="hostPort"
      label="Host Port"
      description="Optionally publish the server on a host port. Reachable at <server-ip>:<port> without a domain"
    >
      <UInput
        v-model.number="hostPort"
        type="number"
        :min="1"
        :max="65535"
        placeholder="Host Port"
        autocomplete="off"
        class="w-full"
      />
    </UFormField>

    <template v-if="voiceChatSupported">
      <UFormField
        name="VOICE_CHAT"
        label="Voice chat"
        help="Installs Simple Voice Chat and publishes its UDP port directly on the host (the proxy only forwards TCP)."
      >
        <USwitch v-model="form.VOICE_CHAT" />
      </UFormField>

      <UFormField
        v-if="form.VOICE_CHAT"
        name="voicePort"
        label="Voice chat port (UDP)"
        :description="`Leave empty to pick the next free port from ${VOICE_CHAT_DEFAULT_PORT}.`"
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

    <UFormField name="domain" label="Domain" required>
      <div class="grid grid-cols-3 gap-2">
        <UInput
          v-model="subDomain"
          class="col-span-2"
          placeholder="my-awesome-server"
          autocomplete="off"
        />
        <USelectMenu
          v-model="domain"
          :items="domainOptions"
          value-key="value"
          placeholder="Domain"
        />
      </div>
    </UFormField>

    <UFormField
      name="memory"
      label="JVM heap memory"
      help="The heap limit remains in effect even when container RAM is uncapped."
      required
    >
      <UTabs v-model="memory" :items="memoryOptions" :content="false" />
    </UFormField>

    <ServerMemoryLimits
      v-model:overhead="form.memoryOverhead"
      v-model:unlimited="form.unlimitedMemory"
    />

    <UFormField
      v-if="features.java"
      name="JAVA_VERSION"
      label="Java version"
      help="Old Minecraft versions and modpacks need old Java: ≤1.16 → Java 8, 1.17–1.20.4 → Java 17, newer → latest."
    >
      <USelectMenu
        v-model="form.JAVA_VERSION"
        :items="javaOptions"
        value-key="value"
        class="w-full"
      />
    </UFormField>
  </div>
</template>

<script setup lang="ts">
import {
  serverTypeSupportsVoiceChat,
  VOICE_CHAT_DEFAULT_PORT,
} from "#shared/utils/voiceChat";
import { runtimeFeatures } from "#shared/utils/serverRuntimes";

const form = useCreateForm();
const features = computed(() => runtimeFeatures(form.value.type));
const name = useNullableFormField("name");
const domain = useNullableFormField("domain");
const memory = useNullableFormField("memory");

const { data: domains } = useFetch<string[]>("/api/domains", {
  default: () => [],
});

const domainOptions = computed(() =>
  domains.value.map((domain) => ({
    label: `.${domain}`,
    value: domain,
  }))
);

watch(domains, (domains) => {
  if (!form.value) return;
  if (!form.value.domain) form.value.domain = domains[0] ?? "";
});

const memoryOptions = [
  { label: "2GB", value: "2GB", icon: "i-heroicons-user-16-solid" },
  { label: "4GB", value: "4GB", icon: "i-heroicons-users-16-solid" },
  { label: "8GB", value: "8GB", icon: "i-heroicons-user-group-16-solid" },
];

const javaOptions = [
  { label: "Latest (recommended)", value: "latest" },
  { label: "Java 21 — MC 1.20.5+", value: "java21" },
  { label: "Java 17 — MC 1.17 – 1.20.4", value: "java17" },
  { label: "Java 11 — legacy", value: "java11" },
  { label: "Java 8 — MC ≤1.16 / old modpacks", value: "java8-multiarch" },
];

// A cleared number input yields "" (not null), which the server's schema
// rejects — coerce anything non-numeric back to null.
const hostPort = computed({
  get: () => form.value.hostPort,
  set(value: number | string | null) {
    form.value.hostPort = typeof value === "number" ? value : null;
  },
});

const voicePort = computed({
  get: () => form.value.voicePort,
  set(value: number | string | null) {
    form.value.voicePort = typeof value === "number" ? value : null;
  },
});

const voiceChatSupported = computed(() =>
  serverTypeSupportsVoiceChat(form.value.type)
);

const subDomain = computed({
  get() {
    if (!form.value.subdomain || form.value.subdomain === "") {
      return (form.value.name ?? "").toLocaleLowerCase().replaceAll(" ", "-");
    }
    return form.value.subdomain;
  },
  set(value) {
    form.value.subdomain = value;
  },
});
</script>
