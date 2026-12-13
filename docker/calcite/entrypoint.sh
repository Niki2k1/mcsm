#!/bin/sh
# Applies MCSM's settings (itzg variable names, see CALCITE_ENV_KEYS in
# server/utils/serverSpec.ts) to the server files, then hands over to Calcite.
# Only variables that are set touch the files: everything else in
# server.properties stays as Calcite or the user left it.
set -eu

PROPS=/data/server.properties

# Values go through ENVIRON, not `awk -v`, which would expand backslash escapes
# in a MOTD or password.
set_prop() {
  file=$1
  [ -f "$file" ] || : >"$file"
  K="$2" V="$3" awk '
    BEGIN { k = ENVIRON["K"]; v = ENVIRON["V"]; done = 0 }
    index($0, k "=") == 1 { print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$file" >"$file.mcsm" && mv "$file.mcsm" "$file"
}

# prop <ENV_NAME> <property-key>. An unset variable leaves the key alone; a
# set one, even empty, is written, so MCSM can switch settings back off.
# Values arrive escaped for .properties (MCSM does it, see escapeProperty).
prop() {
  eval "isset=\${$1+x}"
  [ -n "$isset" ] || return 0
  eval "value=\${$1}"
  set_prop "$PROPS" "$2" "$value"
}

if [ "${EULA:-}" = "true" ] || [ "${EULA:-}" = "TRUE" ]; then
  echo "eula=true" >/data/eula.txt
fi

prop MOTD motd
prop DIFFICULTY difficulty
prop MAX_PLAYERS max-players
prop ONLINE_MODE online-mode
prop ALLOW_FLIGHT allow-flight
prop ENABLE_RCON enable-rcon
prop RCON_PORT rcon.port
prop RCON_PASSWORD rcon.password
prop HARDCORE hardcore
prop LEVEL level-name
prop MODE gamemode
prop PVP pvp
prop SEED level-seed
prop LEVEL_TYPE level-type
prop SPAWN_PROTECTION spawn-protection
prop ENABLE_COMMAND_BLOCK enable-command-block
prop VIEW_DISTANCE view-distance
prop SIMULATION_DISTANCE simulation-distance
prop PLAYER_IDLE_TIMEOUT player-idle-timeout
prop ENABLE_WHITELIST white-list
prop ENFORCE_WHITELIST enforce-whitelist
prop RESOURCE_PACK resource-pack
prop RESOURCE_PACK_SHA1 resource-pack-sha1
prop RESOURCE_PACK_ENFORCE require-resource-pack
prop HIDE_ONLINE_PLAYERS hide-online-players
prop SPAWN_ANIMALS spawn-animals
prop SPAWN_MONSTERS spawn-monsters
prop SPAWN_NPCS spawn-npcs
prop ALLOW_NETHER allow-nether
prop GENERATE_STRUCTURES generate-structures

# One key=value per line, applied last so it can override anything above.
if [ -n "${CUSTOM_SERVER_PROPERTIES:-}" ]; then
  printf '%s\n' "$CUSTOM_SERVER_PROPERTIES" | while IFS= read -r line; do
    case "$line" in
      *=*) set_prop "$PROPS" "${line%%=*}" "${line#*=}" ;;
    esac
  done
fi

# Seeds for a new world only: an existing list belongs to the server's own
# Players tab, which edits these files directly.
[ -n "${MCSM_OPS_JSON:-}" ] && [ ! -f /data/ops.json ] &&
  printf '%s\n' "$MCSM_OPS_JSON" >/data/ops.json
[ -n "${MCSM_WHITELIST_JSON:-}" ] && [ ! -f /data/whitelist.json ] &&
  printf '%s\n' "$MCSM_WHITELIST_JSON" >/data/whitelist.json

if [ -n "${ICON:-}" ]; then
  curl -fsSL --max-time 20 -o /data/server-icon.png.mcsm "$ICON" &&
    mv /data/server-icon.png.mcsm /data/server-icon.png ||
    echo "[mcsm] Could not download the server icon from $ICON" >&2
  rm -f /data/server-icon.png.mcsm
fi

# The binary lives in the image, so a self-update would be lost on the next
# recreate; versions change by updating the image instead.
set_prop /data/calcite.properties auto-update off
set_prop /data/calcite.properties auto-upgrade false

exec /opt/calcite/calcite "$@"
