// https://nuxt.com/docs/api/configuration/nuxt-config
import { version } from "./package.json";

export default defineNuxtConfig({
  compatibilityDate: "2024-07-07",

  future: {
    compatibilityVersion: 4,
  },

  devtools: { enabled: true },

  // MCSM is an internal, fully dynamic dashboard (live Docker state, pings,
  // log streams) with no SEO needs — render as a SPA. The Nitro server still
  // runs, so all /api routes keep working.
  ssr: false,

  // Nuxt UI v4 bundles Tailwind, icon, fonts and color-mode and includes the
  // former Pro components for free (no license, no separate module).
  modules: [
    "@nuxt/ui",
    "@vueuse/nuxt",
    "@nuxthub/core",
    "nuxt-charts",
    "nuxt-auth-utils",
    "@nuxtjs/mcp-toolkit",
  ],

  // MCP endpoint for AI clients (Claude, Cursor, ...). Tools live in
  // server/mcp/tools; auth (OAuth + personal tokens) is in server/mcp/index.ts.
  mcp: {
    name: "MCSM",
    version,
    description: "Minecraft Server Manager: run and inspect Minecraft servers.",
    instructions:
      "MCSM manages Minecraft servers running in Docker. Call list_servers first; " +
      "every other tool takes a server by its id (or display name). " +
      "What you can do depends on the signed-in user's role on each server " +
      "(viewer < operator < manager, admins can do everything) and on the scopes " +
      "this connection was granted. Console commands run as the server console " +
      "with full operator rights, so confirm with the user before running " +
      "anything destructive (stop, kick, ban, op, world edits).",
    route: "/mcp",
  },

  hooks: {
    // The toolkit registers 404 stubs for the OAuth discovery routes because
    // it ships no authorization server. Module handlers win over scanned
    // routes, so they would shadow server/routes/.well-known/*.
    "nitro:config"(nitroConfig) {
      nitroConfig.handlers = nitroConfig.handlers?.filter(
        (handler) =>
          !handler?.route?.startsWith(
            "/.well-known/oauth-protected-resource"
          ) &&
          !handler?.route?.startsWith("/.well-known/oauth-authorization-server")
      );
    },
  },

  // nuxt-auth-utils: sealed session cookies + WebAuthn (passkeys).
  // Sessions are encrypted with NUXT_SESSION_PASSWORD (auto-generated into
  // .env in dev; MUST be set in production or sessions reset on every restart).
  auth: {
    webAuthn: true,
  },

  // NuxtHub provides the SQLite database (Drizzle ORM, auto-imported `db` +
  // `schema` in server code). The libsql driver stores the file at
  // `.data/db/sqlite.db`, which lives on the persistent mcsm-data volume in
  // production. Migrations apply automatically in dev; in the prebuilt Docker
  // image they are applied at startup by server/plugins/migrations.ts.
  hub: {
    db: "sqlite",
  },

  css: ["~/assets/css/main.css", "@xterm/xterm/css/xterm.css"],

  // Because of `ssr: false`, @nuxt/icon defaults its provider to the public
  // Iconify API, fetching every icon from api.iconify.design in the browser at
  // runtime. Transient icons (e.g. UButton's loading spinner,
  // `i-lucide-loader-circle`) disappear before that round trip finishes, so
  // they never render. Serve the locally installed @iconify-json collections
  // (heroicons, tabler, lucide) from Nitro instead, and inline the icons found
  // in app source plus the spinner into the client bundle so they render
  // instantly without any request.
  icon: {
    provider: "server",
    clientBundle: {
      scan: true,
      icons: ["lucide:loader-circle"],
    },
  },

  colorMode: {
    preference: "dark",
  },

  // These are defaults only. Override them at runtime with `NUXT_`-prefixed env
  // vars whose names mirror this structure (e.g. `NUXT_DOCKER_HOSTS_DEFAULT_HOST`,
  // `NUXT_DOCKER_NETWORK`, `NUXT_RCON_PASSWORD`). Nuxt bakes `runtimeConfig` at
  // build time and only re-applies matching `NUXT_` env at runtime, so binding
  // defaults to differently-named vars (e.g. `process.env.DOCKER_HOST_ADDR`)
  // would work in dev but silently break in the prebuilt image.
  // https://nuxt.com/docs/guide/going-further/runtime-config
  runtimeConfig: {
    // Login session cookie lifetime (seconds), read by nuxt-auth-utils.
    session: {
      // Typed as required, but nuxt-auth-utils fills it from
      // NUXT_SESSION_PASSWORD at runtime (and generates one in dev).
      password: "",
      maxAge: 60 * 60 * 24 * 7, // 1 week, NUXT_SESSION_MAX_AGE
      cookie: {
        // Browsers only accept `Secure` cookies over HTTPS (or on localhost),
        // so logging in from e.g. a LAN IP over plain HTTP silently fails.
        // The key must exist here for the NUXT_SESSION_COOKIE_SECURE runtime
        // override to apply — set it to "false" for HTTP-only deployments.
        secure: true, // NUXT_SESSION_COOKIE_SECURE
        sameSite: "lax",
      },
    },

    // OAuth providers (nuxt-auth-utils). A provider's login button only shows
    // up when its client id is configured. Microsoft = Entra ID app
    // registration; tenant `common` allows personal + work accounts.
    oauth: {
      microsoft: {
        clientId: "", // NUXT_OAUTH_MICROSOFT_CLIENT_ID
        clientSecret: "", // NUXT_OAUTH_MICROSOFT_CLIENT_SECRET
        tenant: "common", // NUXT_OAUTH_MICROSOFT_TENANT
      },
    },

    // Public origin of MCSM (e.g. https://mcsm.example.com), used as the OAuth
    // issuer for MCP clients. Empty = derived from the request (honoring
    // X-Forwarded-* headers), which is right behind most reverse proxies.
    appUrl: "", // NUXT_APP_URL

    // Base URL where the *Minecraft containers* can reach MCSM — i.e. MCSM's
    // hostname on the shared Docker network, NOT the public domain. Containers
    // can't reach the host's public IP (NAT hairpin times out), so things they
    // download from MCSM (server icons) must use this URL.
    // `mcsm` = the docker-compose service name; port 3000 = Nitro inside the
    // container.
    internalUrl: "http://mcsm:3000", // NUXT_INTERNAL_URL

    // RCON credentials MCSM uses to run console commands against servers.
    // The RCON port is never published — only reachable on the shared network.
    rcon: {
      port: "25575", // NUXT_RCON_PORT
      password: "minecraft", // NUXT_RCON_PASSWORD
    },
    docker: {
      // Image used for every Minecraft server container.
      image: "itzg/minecraft-server", // NUXT_DOCKER_IMAGE
      // Image for Calcite servers. Empty = the build MCSM pins
      // (CALCITE_IMAGE in shared/utils/serverRuntimes.ts).
      calciteImage: "", // NUXT_DOCKER_CALCITE_IMAGE
      // Shared Docker network that Infrarust is attached to, so it can resolve
      // and reach the created containers.
      network: "infrarust", // NUXT_DOCKER_NETWORK
      // Absolute path on the Docker host under which new worlds
      // (`servers/<volume>`) and backups (`backups/`) are stored as plain
      // directories. Empty = Docker named volumes. Needed on hosts like Unraid,
      // where named volumes fill the fixed-size Docker vDisk and are invisible
      // to appdata backups. Existing worlds stay where they are.
      dataRoot: "", // NUXT_DOCKER_DATA_ROOT
      // Docker daemons MCSM can provision on, keyed by id. Only `default` is
      // wired up today; add more entries for multi-host later.
      hosts: {
        default: {
          // Local (or socket-proxied) unix socket. Used when `host` is empty.
          socketPath: "/var/run/docker.sock", // NUXT_DOCKER_HOSTS_DEFAULT_SOCKET_PATH
          // Optional remote TCP/TLS daemon. When `host` is set it takes
          // precedence over `socketPath`.
          host: "", // NUXT_DOCKER_HOSTS_DEFAULT_HOST
          port: "", // NUXT_DOCKER_HOSTS_DEFAULT_PORT
          protocol: "", // NUXT_DOCKER_HOSTS_DEFAULT_PROTOCOL
          ca: "", // NUXT_DOCKER_HOSTS_DEFAULT_CA
          cert: "", // NUXT_DOCKER_HOSTS_DEFAULT_CERT
          key: "", // NUXT_DOCKER_HOSTS_DEFAULT_KEY
        },
      },
    },
  },

  vite: {
    optimizeDeps: {
      // modern-monaco ships its own workers and lazy-loads grammars; Vite's
      // dependency pre-bundling would break those dynamic imports.
      exclude: ["modern-monaco"],
    },
  },

  nitro: {
    experimental: {
      // MCP tool handlers get the request through useEvent(), which needs
      // async context to survive across awaits.
      asyncContext: true,
    },

    storage: {
      // Pre-SQLite storage. Still mounted so server/plugins/migrations.ts can
      // import legacy JSON data (secrets/settings/domains) into the database.
      objects: {
        driver: "fs",
        base: "./.data/objects",
      },
    },

    // Bundle the Drizzle migration SQL files into the server output so the
    // prebuilt Docker image can apply them at startup against the runtime
    // data volume (see server/plugins/migrations.ts).
    serverAssets: [
      {
        baseName: "migrations",
        dir: "./db/migrations",
      },
    ],

    imports: {
      presets: [
        {
          from: "consola",
          imports: ["consola"],
        },
      ],
    },
  },
});
