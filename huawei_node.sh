#!/data/data/com.termux/files/usr/bin/bash
# Giselle Huawei node: Termux daemon, wake-lock supervisor and guarded GSM dialer.
# This script is deliberately local-first; it never places a call without an
# explicit CLI confirmation and never attempts to change Android SIM defaults.

set -Eeuo pipefail
IFS=$'\n\t'
umask 077

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || printf '%s' "${BASH_SOURCE[0]}")"
CONFIG_FILE="${GISELLE_CONFIG:-${HOME}/.config/giselle/huawei-node.env}"
if [[ -f "$CONFIG_FILE" ]]; then
  # This is a user-owned shell config; keep it mode 0600 with `config` command.
  # shellcheck source=/dev/null
  source "$CONFIG_FILE"
fi

: "${GISELLE_HOME:=${HOME}/.local/share/giselle-mobile}"
: "${GISELLE_SIM_MOVITEL_SLOT:=0}"
: "${GISELLE_SIM_TMCEL_SLOT:=1}"
: "${GISELLE_SIM_EXTRA_KEY:=com.android.phone.extra.slot}"
: "${GISELLE_WAKE_RENEW_SECONDS:=240}"
: "${GISELLE_WATCHDOG_SECONDS:=60}"
: "${GISELLE_LOG_MAX_BYTES:=524288}"
: "${GISELLE_LOG_BACKUPS:=3}"
: "${GISELLE_ALLOW_DIRECT_CALL:=0}"
: "${GISELLE_CALL_MODE:=chooser}"
: "${GISELLE_API_URL:=}"
: "${GISELLE_HARDWARE_TOKEN:=}"
: "${GISELLE_ALLOW_REMOTE_CALLS:=0}"
: "${GISELLE_ALLOW_REMOTE_TAPS:=0}"
: "${GISELLE_ALLOW_REMOTE_SPEECH:=0}"
: "${GISELLE_INPUT_COMMAND:=/system/bin/input}"
: "${GISELLE_POLL_SECONDS:=3}"
: "${GISELLE_COMMAND_HISTORY:=128}"

STATE_DIR="${GISELLE_HOME}/state"
LOG_DIR="${GISELLE_HOME}/logs"
PID_FILE="${STATE_DIR}/huawei-node.pid"
LOCK_FILE="${STATE_DIR}/huawei-node.lock"
HEALTH_FILE="${STATE_DIR}/health.json"
COMMAND_LEDGER="${STATE_DIR}/commands.json"
LOG_FILE="${LOG_DIR}/huawei-node.log"

log() {
  local level="$1"; shift
  mkdir -p "$LOG_DIR"
  rotate_log
  printf '%s [%s] %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$level" "$*" >> "$LOG_FILE"
}

rotate_log() {
  [[ -f "$LOG_FILE" ]] || return 0
  local bytes
  bytes="$(wc -c < "$LOG_FILE" 2>/dev/null || printf '0')"
  (( bytes < GISELLE_LOG_MAX_BYTES )) && return 0
  local index
  for ((index=GISELLE_LOG_BACKUPS; index >= 1; index--)); do
    if (( index == GISELLE_LOG_BACKUPS )); then
      rm -f "${LOG_FILE}.${index}"
    elif [[ -f "${LOG_FILE}.${index}" ]]; then
      mv -f "${LOG_FILE}.${index}" "${LOG_FILE}.$((index + 1))"
    fi
  done
  mv -f "$LOG_FILE" "${LOG_FILE}.1"
}

is_termux() {
  [[ "${GISELLE_ALLOW_NON_TERMUX:-0}" == "1" ]] && return 0
  [[ "${PREFIX:-}" == */com.termux/files/usr ]] || [[ -n "${TERMUX_VERSION:-}" ]]
}

require_termux() {
  if ! is_termux; then
    printf 'Este comando requer Termux no Android.\n' >&2
    return 1
  fi
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    printf 'Comando ausente: %s. Instale com pkg install %s\n' "$1" "${2:-$1}" >&2
    return 1
  }
}

valid_slot() {
  [[ "$1" =~ ^[01]$ ]]
}

validate_configuration() {
  valid_slot "$GISELLE_SIM_MOVITEL_SLOT" && valid_slot "$GISELLE_SIM_TMCEL_SLOT" || {
    printf 'Configuração inválida: os slots Movitel/TMcel devem ser 0 ou 1.\n' >&2
    return 1
  }
  [[ "$GISELLE_WAKE_RENEW_SECONDS" =~ ^[0-9]+$ ]] && (( GISELLE_WAKE_RENEW_SECONDS >= 30 && GISELLE_WAKE_RENEW_SECONDS <= 3600 )) || {
    printf 'GISELLE_WAKE_RENEW_SECONDS deve estar entre 30 e 3600.\n' >&2
    return 1
  }
  [[ "$GISELLE_WATCHDOG_SECONDS" =~ ^[0-9]+$ ]] && (( GISELLE_WATCHDOG_SECONDS >= 10 && GISELLE_WATCHDOG_SECONDS <= 900 )) || {
    printf 'GISELLE_WATCHDOG_SECONDS deve estar entre 10 e 900.\n' >&2
    return 1
  }
  [[ "$GISELLE_SIM_EXTRA_KEY" =~ ^[A-Za-z0-9._-]+$ ]] || {
    printf 'GISELLE_SIM_EXTRA_KEY contém caracteres inválidos.\n' >&2
    return 1
  }
  [[ "$GISELLE_POLL_SECONDS" =~ ^[0-9]+$ ]] && (( GISELLE_POLL_SECONDS >= 3 && GISELLE_POLL_SECONDS <= 60 )) || {
    printf 'GISELLE_POLL_SECONDS deve estar entre 3 e 60.\n' >&2
    return 1
  }
  [[ "$GISELLE_COMMAND_HISTORY" =~ ^[0-9]+$ ]] && (( GISELLE_COMMAND_HISTORY >= 16 && GISELLE_COMMAND_HISTORY <= 1024 )) || {
    printf 'GISELLE_COMMAND_HISTORY deve estar entre 16 e 1024.\n' >&2
    return 1
  }
  for setting in GISELLE_ALLOW_DIRECT_CALL GISELLE_ALLOW_REMOTE_CALLS GISELLE_ALLOW_REMOTE_TAPS GISELLE_ALLOW_REMOTE_SPEECH; do
    [[ "${!setting}" == 0 || "${!setting}" == 1 ]] || {
      printf '%s deve ser 0 ou 1.\n' "$setting" >&2
      return 1
    }
  done
  if [[ -n "$GISELLE_API_URL" || -n "$GISELLE_HARDWARE_TOKEN" ]]; then
    [[ "$GISELLE_API_URL" =~ ^https://[^/?#[:space:]]+/?$ ]] || {
      printf 'GISELLE_API_URL deve ser uma origem HTTPS sem caminho, query ou fragmento.\n' >&2
      return 1
    }
    [[ "${#GISELLE_HARDWARE_TOKEN}" -ge 32 ]] || {
      printf 'GISELLE_HARDWARE_TOKEN deve ter pelo menos 32 caracteres.\n' >&2
      return 1
    }
    require_command curl curl
    require_command jq jq
  fi
}

slot_for_sim() {
  case "${1,,}" in
    movitel) printf '%s' "$GISELLE_SIM_MOVITEL_SLOT" ;;
    tmcel|tmcel-mocambique|tmcel-mozambique) printf '%s' "$GISELLE_SIM_TMCEL_SLOT" ;;
    *) return 1 ;;
  esac
}

sim_label() {
  case "${1,,}" in
    movitel) printf 'Movitel' ;;
    tmcel|tmcel-mocambique|tmcel-mozambique) printf 'TMcel' ;;
    *) printf '%s' "$1" ;;
  esac
}

normalize_number() {
  local number="$1"
  number="${number//[[:space:]]/}"
  number="${number//-/}"
  number="${number//(/}"
  number="${number//)/}"
  [[ "$number" =~ ^[+]?[0-9]{3,20}$ ]] || return 1
  printf '%s' "$number"
}

masked_number() {
  local number="$1"
  local length=${#number}
  if (( length <= 4 )); then
    printf '••••'
  else
    printf '%s•••%s' "${number:0:3}" "${number: -2}"
  fi
}

write_health() {
  mkdir -p "$STATE_DIR"
  local state="$1" pid="${2:-$$}" model android_version wake_state
  model="$(getprop ro.product.model 2>/dev/null || printf 'Huawei Android')"
  android_version="$(getprop ro.build.version.release 2>/dev/null || printf 'unknown')"
  wake_state="$3"
  jq -n \
    --arg service "$state" \
    --arg updated_at "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" \
    --arg model "$model" \
    --arg android "$android_version" \
    --arg display "${DISPLAY:-:99}" \
    --arg wake_lock "$wake_state" \
    --arg movitel_slot "$GISELLE_SIM_MOVITEL_SLOT" \
    --arg tmcel_slot "$GISELLE_SIM_TMCEL_SLOT" \
    --arg pid "$pid" \
    '{service:$service,updated_at:$updated_at,device_model:$model,android:$android,display:$display,wake_lock:$wake_lock,sim_slots:{movitel:($movitel_slot|tonumber),tmcel:($tmcel_slot|tonumber)},pid:($pid|tonumber)}' \
    > "${HEALTH_FILE}.tmp"
  chmod 600 "${HEALTH_FILE}.tmp"
  mv -f "${HEALTH_FILE}.tmp" "$HEALTH_FILE"
}

start_wake_lock() {
  if command -v termux-wake-lock >/dev/null 2>&1; then
    if termux-wake-lock >/dev/null 2>&1; then
      log INFO 'Termux partial wake-lock adquirido.'
      return 0
    fi
    log WARN 'Termux:API recusou wake-lock; será tentado novamente.'
  else
    log WARN 'termux-wake-lock não encontrado; instale Termux:API.'
  fi
  return 1
}

wake_lock_command() {
  require_termux
  require_command termux-wake-lock termux-api
  termux-wake-lock
  printf 'Wake-lock parcial solicitado ao Termux:API.\n'
}

wake_unlock_command() {
  require_termux
  require_command termux-wake-unlock termux-api
  termux-wake-unlock
  printf 'Wake-lock liberado.\n'
}

pid_is_running() {
  [[ -s "$PID_FILE" ]] || return 1
  local pid
  pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null
}

start_daemon() {
  require_termux
  require_command flock util-linux
  require_command jq jq
  mkdir -p "$STATE_DIR" "$LOG_DIR"
  chmod 700 "$STATE_DIR" "$LOG_DIR"
  local service_dir="${PREFIX:-/data/data/com.termux/files/usr}/var/service/giselle-node"
  if command -v sv >/dev/null 2>&1 && [[ -x "$service_dir/run" ]]; then
    sv up giselle-node || return 1
    printf 'Giselle mobile node iniciado pelo supervisor runit.\n'
    return 0
  fi
  if pid_is_running; then
    printf 'Giselle mobile node já está ativo (PID %s).\n' "$(cat "$PID_FILE")"
    return 0
  fi
  rm -f "$PID_FILE"
  nohup "$SCRIPT_PATH" _daemon </dev/null >> "$LOG_FILE" 2>&1 &
  local child=$!
  for _ in {1..30}; do
    if kill -0 "$child" 2>/dev/null && [[ -s "$PID_FILE" ]]; then
      printf 'Giselle mobile node iniciado (PID %s).\n' "$(cat "$PID_FILE")"
      return 0
    fi
    sleep 0.1
  done
  if kill -0 "$child" 2>/dev/null; then
    printf 'Daemon iniciou, mas ainda não confirmou o estado. Consulte: %s\n' "$LOG_FILE"
    return 0
  fi
  printf 'Falha ao iniciar o daemon. Consulte: %s\n' "$LOG_FILE" >&2
  return 1
}

stop_daemon() {
  require_termux
  local service_dir="${PREFIX:-/data/data/com.termux/files/usr}/var/service/giselle-node"
  if command -v sv >/dev/null 2>&1 && [[ -x "$service_dir/run" ]]; then
    sv down giselle-node || return 1
    printf 'Giselle mobile node parado pelo supervisor runit.\n'
    return 0
  fi
  if ! pid_is_running; then
    rm -f "$PID_FILE"
    if command -v termux-wake-unlock >/dev/null 2>&1; then
      termux-wake-unlock >/dev/null 2>&1 || true
    fi
    printf 'Daemon já estava parado.\n'
    return 0
  fi
  local pid
  pid="$(cat "$PID_FILE")"
  kill -TERM "$pid" 2>/dev/null || true
  for _ in {1..80}; do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  if kill -0 "$pid" 2>/dev/null; then
    printf 'Daemon não encerrou no prazo; não será terminado à força. PID=%s\n' "$pid" >&2
    return 1
  fi
  rm -f "$PID_FILE"
  printf 'Giselle mobile node parado.\n'
}

command_ledger_contains() {
  local command_id="$1"
  jq -e --arg id "$command_id" '(.ids // []) | index($id) != null' "$COMMAND_LEDGER" >/dev/null 2>&1
}

remember_command_once() {
  local command_id="$1" temporary="${COMMAND_LEDGER}.tmp"
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR"
  if [[ -e "$COMMAND_LEDGER" ]] && ! jq -e '(.ids | type) == "array" and all(.ids[]; type == "string")' "$COMMAND_LEDGER" >/dev/null 2>&1; then
    log ERROR 'Ledger de comandos inválido; bloqueando execução remota por segurança.'
    return 1
  fi
  [[ -f "$COMMAND_LEDGER" ]] || printf '{"ids":[]}\n' > "$COMMAND_LEDGER"
  if command_ledger_contains "$command_id"; then
    return 2
  fi
  jq --arg id "$command_id" --argjson limit "$GISELLE_COMMAND_HISTORY" \
    '.ids = (((.ids // []) + [$id]) | .[-$limit:])' "$COMMAND_LEDGER" > "$temporary" || return 1
  chmod 600 "$temporary"
  mv -f "$temporary" "$COMMAND_LEDGER"
}

report_hardware_result() {
  local command_id="$1" success="$2" detail="$3" payload response status
  payload="$(jq -cn --argjson success "$success" --arg detail "$detail" '{success:$success,detail:$detail}')" || return 1
  response="$(curl --silent --show-error --connect-timeout 3 --max-time 8 \
    -H "Authorization: Bearer $GISELLE_HARDWARE_TOKEN" \
    -H 'Content-Type: application/json' \
    --data "$payload" \
    -w $'\n%{http_code}' \
    "${GISELLE_API_URL%/}/api/v1/hardware/commands/${command_id}/result" 2>/dev/null)" || return 1
  status="${response##*$'\n'}"
  [[ "$status" == 200 ]]
}

execute_hardware_command() {
  local body="$1" command_id action approved parameters detail success number sim x y text
  command_id="$(jq -er '.command_id | select(test("^[a-f0-9]{32}$"))' <<<"$body" 2>/dev/null)" || return 1
  action="$(jq -er '.action | strings' <<<"$body" 2>/dev/null)" || return 1
  approved="$(jq -r '.human_approved == true' <<<"$body")"
  parameters="$(jq -c '.parameters // {}' <<<"$body")"
  success=false
  detail='action not available or local policy disabled'

  if remember_command_once "$command_id"; then
    case "$action" in
      status)
        detail='device status reported; no physical action requested'
        success=true
        ;;
      wake_lock)
        if start_wake_lock; then detail='Termux partial wake-lock requested'; success=true; else detail='Termux wake-lock unavailable'; fi
        ;;
      wake_unlock)
        if command -v termux-wake-unlock >/dev/null 2>&1 && termux-wake-unlock >/dev/null 2>&1; then
          detail='Termux partial wake-lock released'; success=true
        else detail='Termux wake-unlock unavailable'; fi
        ;;
      call)
        number="$(jq -er '.number | strings' <<<"$parameters" 2>/dev/null || true)"
        sim="$(jq -er '.sim | strings' <<<"$parameters" 2>/dev/null || true)"
        if [[ "$approved" == true && "$GISELLE_ALLOW_REMOTE_CALLS" == 1 && "$GISELLE_ALLOW_DIRECT_CALL" == 1 && -n "$number" && -n "$sim" ]]; then
          if GISELLE_ALLOW_NONINTERACTIVE_DIAL=1 dial_command --sim "$sim" --number "$number" --confirm --mode call >/dev/null 2>&1; then
            detail='Termux submitted the call request; connection and selected SIM are not verified'
            success=true
          else detail='call was not submitted; inspect device status and logs'; fi
        else
          detail='call blocked; require server human approval and local GISELLE_ALLOW_REMOTE_CALLS=1 plus GISELLE_ALLOW_DIRECT_CALL=1'
        fi
        ;;
      tap)
        x="$(jq -er '.x | numbers | select(. >= 0 and . <= 4095) | floor' <<<"$parameters" 2>/dev/null || true)"
        y="$(jq -er '.y | numbers | select(. >= 0 and . <= 4095) | floor' <<<"$parameters" 2>/dev/null || true)"
        if [[ "$approved" == true && "$GISELLE_ALLOW_REMOTE_TAPS" == 1 && -n "$x" && -n "$y" && -x "$GISELLE_INPUT_COMMAND" ]]; then
          if "$GISELLE_INPUT_COMMAND" tap "$x" "$y" >/dev/null 2>&1; then
            detail='Android input tap command accepted; resulting screen state is not verified'
            success=true
          else detail='Android rejected input tap; no success is claimed'; fi
        else
          detail='tap blocked; require server human approval, local GISELLE_ALLOW_REMOTE_TAPS=1 and an executable Android input command'
        fi
        ;;
      speak)
        text="$(jq -er '.text | strings' <<<"$parameters" 2>/dev/null || true)"
        if [[ "$approved" == true && "$GISELLE_ALLOW_REMOTE_SPEECH" == 1 && -n "$text" ]] && command -v termux-tts-speak >/dev/null 2>&1; then
          if termux-tts-speak "$text" >/dev/null 2>&1; then
            detail='Termux TTS requested on the device speaker; audio was not routed into a phone-call uplink'
            success=true
          else detail='Termux TTS request failed'; fi
        else
          detail='speech blocked; require server human approval, local GISELLE_ALLOW_REMOTE_SPEECH=1 and Termux:API'
        fi
        ;;
      *) detail='unsupported hardware command';;
    esac
  else
    local ledger_status=$?
    if (( ledger_status == 2 )); then
      detail='duplicate command suppressed by local at-most-once ledger; inspect device before retrying'
    else
      detail='command not executed because the local command ledger could not be written'
    fi
  fi
  report_hardware_result "$command_id" "$success" "$detail"
}

poll_hardware_once() {
  [[ -n "$GISELLE_API_URL" && -n "$GISELLE_HARDWARE_TOKEN" ]] || return 0
  local response http_status body now
  response="$(curl --silent --show-error --connect-timeout 3 --max-time 5 \
    -H "Authorization: Bearer $GISELLE_HARDWARE_TOKEN" \
    -w $'\n%{http_code}' \
    "${GISELLE_API_URL%/}/api/v1/hardware/commands/next?timeout_seconds=1" 2>/dev/null)" || {
      now="$(date +%s)"
      if (( now >= ${LAST_BRIDGE_ERROR_AT:-0} + 60 )); then
        log WARN 'Hardware bridge poll failed; check HTTPS connectivity, token and backend status.'
        LAST_BRIDGE_ERROR_AT="$now"
      fi
      return 1
    }
  http_status="${response##*$'\n'}"
  body="${response%$'\n'*}"
  case "$http_status" in
    204) return 0 ;;
    200)
      if ! execute_hardware_command "$body"; then
        log ERROR 'Received malformed hardware command or could not report result; no side effect claimed.'
        return 1
      fi
      ;;
    *)
      now="$(date +%s)"
      if (( now >= ${LAST_BRIDGE_ERROR_AT:-0} + 60 )); then
        log WARN "Hardware bridge returned HTTP ${http_status}; check backend authorization/configuration."
        LAST_BRIDGE_ERROR_AT="$now"
      fi
      return 1
      ;;
  esac
}

run_daemon() {
  require_termux
  require_command flock util-linux
  require_command jq jq
  mkdir -p "$STATE_DIR" "$LOG_DIR"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    log WARN 'Outro processo já mantém o lock; saindo sem duplicar o daemon.'
    return 0
  fi
  printf '%s\n' "$$" > "$PID_FILE"
  chmod 600 "$PID_FILE" "$LOCK_FILE"
  local stopping=0 next_wake=0 next_health=0 now wake_backoff=30 wake_ok=0 poll_interval="$GISELLE_WATCHDOG_SECONDS" LAST_BRIDGE_ERROR_AT=0
  if [[ -n "$GISELLE_API_URL" ]]; then poll_interval="$GISELLE_POLL_SECONDS"; fi
  cleanup_daemon() {
    stopping=1
    log INFO 'Encerramento solicitado; liberando recursos locais.'
    rm -f "$PID_FILE"
    if command -v termux-wake-unlock >/dev/null 2>&1; then
      termux-wake-unlock >/dev/null 2>&1 || true
    fi
    write_health stopped "$$" released || true
  }
  trap cleanup_daemon EXIT
  trap 'exit 0' TERM INT HUP

  log INFO "Daemon iniciado; DISPLAY=${DISPLAY:-:99}; slots Movitel=${GISELLE_SIM_MOVITEL_SLOT}, TMcel=${GISELLE_SIM_TMCEL_SLOT}."
  now="$(date +%s)"
  if start_wake_lock; then
    wake_ok=1
    next_wake=$((now + GISELLE_WAKE_RENEW_SECONDS))
  else
    next_wake=$((now + wake_backoff))
  fi
  while (( stopping == 0 )); do
    now="$(date +%s)"
    if (( now >= next_wake )); then
      if start_wake_lock; then
        wake_ok=1
        wake_backoff=30
        next_wake=$((now + GISELLE_WAKE_RENEW_SECONDS))
      else
        wake_ok=0
        next_wake=$((now + wake_backoff))
        (( wake_backoff < 600 )) && wake_backoff=$((wake_backoff * 2))
        (( wake_backoff > 600 )) && wake_backoff=600
      fi
    fi
    if (( now >= next_health )); then
      local_wake_state='retrying'
      (( wake_ok == 1 )) && local_wake_state='held'
      if ! write_health running "$$" "$local_wake_state" 2>/dev/null; then
        log WARN 'Não foi possível atualizar health.json; tentando novamente.'
      fi
      next_health=$((now + GISELLE_WATCHDOG_SECONDS))
    fi
    if [[ -n "$GISELLE_API_URL" ]]; then
      poll_started="$(date +%s)"
      poll_hardware_once || true
      poll_elapsed=$(( $(date +%s) - poll_started ))
      poll_delay=$((poll_interval - poll_elapsed))
      (( poll_delay > 0 )) && sleep "$poll_delay" &
      wait $! 2>/dev/null || true
    else
      sleep "$poll_interval" &
      wait $! || true
    fi
  done
}

show_status() {
  mkdir -p "$STATE_DIR"
  local pid='—' state='stopped' wake='unknown' battery='indisponível'
  if pid_is_running; then
    pid="$(cat "$PID_FILE")"
    state='running'
  fi
  if [[ -f "$HEALTH_FILE" ]] && command -v jq >/dev/null 2>&1; then
    wake="$(jq -r '.wake_lock // "unknown"' "$HEALTH_FILE" 2>/dev/null || printf unknown)"
  fi
  if command -v termux-battery-status >/dev/null 2>&1 && command -v jq >/dev/null 2>&1; then
    battery="$(termux-battery-status 2>/dev/null | jq -r 'if .percentage == null then "indisponível" else (.percentage|tostring)+"%" end' 2>/dev/null || printf 'indisponível')"
  fi
  if [[ "${1:-}" == '--json' ]]; then
    if ! command -v jq >/dev/null 2>&1; then
      printf '{"service":"%s","battery":"%s","sim_slots":{"movitel":%s,"tmcel":%s}}\n' \
        "$state" "$battery" "$GISELLE_SIM_MOVITEL_SLOT" "$GISELLE_SIM_TMCEL_SLOT"
      return
    fi
    if [[ -f "$HEALTH_FILE" ]] && command -v jq >/dev/null 2>&1; then
      jq --arg state "$state" --arg battery "$battery" '. + {service:$state,battery:$battery}' "$HEALTH_FILE"
    else
      jq -n --arg state "$state" --arg battery "$battery" \
        --arg movitel "$GISELLE_SIM_MOVITEL_SLOT" --arg tmcel "$GISELLE_SIM_TMCEL_SLOT" \
        '{service:$state,battery:$battery,sim_slots:{movitel:($movitel|tonumber),tmcel:($tmcel|tonumber)}}'
    fi
    return
  fi
  printf 'Giselle Mobile Node  ·  %s\n' "$state"
  printf 'PID: %s   Wake-lock: %s   Bateria: %s\n' "$pid" "$wake" "$battery"
  printf 'Movitel: SIM %s   TMcel: SIM %s\n' "$((GISELLE_SIM_MOVITEL_SLOT + 1))" "$((GISELLE_SIM_TMCEL_SLOT + 1))"
  printf 'Health: %s\n' "$HEALTH_FILE"
  printf 'Logs:   %s\n' "$LOG_FILE"
}

show_doctor() {
  local failed=0
  printf 'Giselle Huawei node — diagnóstico\n\n'
  if is_termux; then printf '✓ Termux detectado\n'; else printf '✗ Não está em Termux/Android\n'; failed=1; fi
  for cmd in bash curl jq flock termux-wake-lock termux-wake-unlock termux-telephony-call termux-tts-speak am; do
    if command -v "$cmd" >/dev/null 2>&1; then printf '✓ %s\n' "$cmd"; else printf '· %s ausente\n' "$cmd"; fi
  done
  if [[ -n "$GISELLE_API_URL" && -n "$GISELLE_HARDWARE_TOKEN" ]]; then
    printf '✓ Ponte HTTPS configurada: %s (token oculto)\n' "${GISELLE_API_URL%/}"
  else
    printf '· Ponte cloud desativada; configure GISELLE_API_URL e HARDWARE_NODE_TOKEN.\n'
  fi
  if [[ -x "$GISELLE_INPUT_COMMAND" ]]; then printf '✓ Comando Android input disponível (permissões ainda precisam de teste)\n'; else printf '· Android input indisponível em %s; toques remotos permanecerão bloqueados.\n' "$GISELLE_INPUT_COMMAND"; fi
  if command -v termux-battery-status >/dev/null 2>&1; then
    printf '✓ Termux:API responde: '
    termux-battery-status 2>/dev/null | jq -r '"bateria "+(.percentage|tostring)+"%, fonte "+(.plugged // "desconhecida")' 2>/dev/null || printf 'sem resposta (verifique o app Termux:API e permissões)\n'
  fi
  printf '\nMapeamento configurado: Movitel SIM %s, TMcel SIM %s.\n' "$((GISELLE_SIM_MOVITEL_SLOT + 1))" "$((GISELLE_SIM_TMCEL_SLOT + 1))"
  printf 'Configuração: %s\n' "$CONFIG_FILE"
  printf 'Para evitar encerramento pela EMUI, aplique as instruções de: %s emui-help\n' "$SCRIPT_PATH"
  return "$failed"
}

open_emui_settings() {
  require_termux
  printf '%s\n' \
    'A EMUI pode encerrar processos mesmo com wake-lock. Faça a configuração manual:' \
    '1. Configurações → Bateria → Inicialização de aplicações (App launch).' \
    '2. Para Termux, desative Gerir automaticamente e permita Inicialização automática, Inicialização secundária e Executar em segundo plano.' \
    '3. Repita para Termux:API e Termux:Boot.' \
    '4. Em Otimização da bateria, defina Termux/Termux:API como Não permitir otimização, se essa opção existir.' \
    '5. Deixe o Termux bloqueado na tela de apps recentes; instale Termux:Boot da mesma origem do Termux.' \
    'Os nomes dos menus variam por versão/operadora. O script não altera configurações privilegiadas nem desativa o PowerGenie.'
  if command -v am >/dev/null 2>&1; then
    am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d package:com.termux >/dev/null 2>&1 || true
  fi
}

write_config() {
  mkdir -p "$(dirname "$CONFIG_FILE")"
  if [[ -e "$CONFIG_FILE" ]]; then
    printf 'Configuração já existe: %s\n' "$CONFIG_FILE"
    return 0
  fi
  cat > "$CONFIG_FILE" <<'EOF'
# Mapeie pelos slots físicos em Configurações > Dual SIM.
# SIM 1 corresponde ao slot 0; SIM 2 corresponde ao slot 1.
GISELLE_HOME="$HOME/.local/share/giselle-mobile"
GISELLE_SIM_MOVITEL_SLOT=0
GISELLE_SIM_TMCEL_SLOT=1
# Huawei/EMUI costuma reconhecer esta dica ao abrir o discador; pode ignorá-la.
GISELLE_SIM_EXTRA_KEY="com.android.phone.extra.slot"
# chooser abre o discador para conferência manual. call usa Termux:API e a regra SIM do Android.
GISELLE_CALL_MODE="chooser"
# Só habilite após testar o seletor de SIM no seu próprio aparelho.
GISELLE_ALLOW_DIRECT_CALL=0
# Ponte nuvem desligada por padrão; use a origem HTTPS do Space e token próprio.
GISELLE_API_URL=""
GISELLE_HARDWARE_TOKEN=""
GISELLE_ALLOW_REMOTE_CALLS=0
GISELLE_ALLOW_REMOTE_TAPS=0
GISELLE_ALLOW_REMOTE_SPEECH=0
GISELLE_INPUT_COMMAND="/system/bin/input"
GISELLE_POLL_SECONDS=3
GISELLE_COMMAND_HISTORY=128
GISELLE_WAKE_RENEW_SECONDS=240
GISELLE_WATCHDOG_SECONDS=60
GISELLE_LOG_MAX_BYTES=524288
GISELLE_LOG_BACKUPS=3
EOF
  chmod 600 "$CONFIG_FILE"
  printf 'Configuração criada: %s\nEdite os slots para corresponder aos cartões Movitel/TMcel instalados.\n' "$CONFIG_FILE"
}

install_service() {
  require_termux
  local prefix="${PREFIX:-/data/data/com.termux/files/usr}"
  local service_dir="$prefix/var/service/giselle-node"
  local install_path="$GISELLE_HOME/huawei_node.sh"
  command -v sv-enable >/dev/null 2>&1 || {
    printf 'Instale termux-services (pkg install termux-services) e reabra o Termux antes deste comando.\n' >&2
    return 1
  }
  mkdir -p "$service_dir" "$GISELLE_HOME"
  if [[ "$SCRIPT_PATH" != "$install_path" ]]; then
    cp "$SCRIPT_PATH" "$install_path"
    chmod 700 "$install_path"
  fi
  cat > "$service_dir/run" <<EOF
#!$prefix/bin/sh
exec "$install_path" _daemon
EOF
  chmod 700 "$service_dir/run"
  sv-enable giselle-node
  printf 'Serviço runit instalado e habilitado: %s\n' "$service_dir"
  printf 'Ele reinicia o daemon se o processo terminar; Termux:Boot ainda é necessário após reboot do Android.\n'
}

install_boot() {
  require_termux
  local boot_dir="$HOME/.termux/boot" install_path
  mkdir -p "$boot_dir" "$GISELLE_HOME"
  install_path="$GISELLE_HOME/huawei_node.sh"
  if [[ "$SCRIPT_PATH" != "$install_path" ]]; then
    cp "$SCRIPT_PATH" "$install_path"
    chmod 700 "$install_path"
  fi
  cat > "$boot_dir/start-giselle-node.sh" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
. "\$PREFIX/etc/profile"
termux-wake-lock >/dev/null 2>&1 || true
sleep 8
"$install_path" start
EOF
  chmod 700 "$boot_dir/start-giselle-node.sh"
  printf 'Boot hook instalado: %s\nInstale/abra Termux:Boot uma vez e habilite o início automático da app nas definições EMUI.\n' "$boot_dir/start-giselle-node.sh"
}

dial_command() {
  require_termux
  local sim='' number='' mode="$GISELLE_CALL_MODE" confirmed=0 slot normalized
  while (($#)); do
    case "$1" in
      --sim) (($# >= 2)) || { printf 'Falta valor para --sim.\n' >&2; return 2; }; sim="$2"; shift 2 ;;
      --number|-n) (($# >= 2)) || { printf 'Falta valor para --number.\n' >&2; return 2; }; number="$2"; shift 2 ;;
      --mode) (($# >= 2)) || { printf 'Falta valor para --mode.\n' >&2; return 2; }; mode="$2"; shift 2 ;;
      --confirm) confirmed=1; shift ;;
      -h|--help) usage; return 0 ;;
      *) printf 'Argumento não reconhecido: %s\n' "$1" >&2; return 2 ;;
    esac
  done
  [[ -n "$sim" && -n "$number" ]] || { printf 'Uso: huawei_node.sh dial --sim movitel|tmcel --number +258... --confirm [--mode chooser|call]\n' >&2; return 2; }
  slot="$(slot_for_sim "$sim")" || { printf 'SIM inválido. Use movitel ou tmcel.\n' >&2; return 2; }
  valid_slot "$slot" || { printf 'Slot SIM configurado deve ser 0 ou 1 (SIM 1/2).\n' >&2; return 2; }
  normalized="$(normalize_number "$number")" || { printf 'Número inválido; use apenas dígitos e, opcionalmente, + no início.\n' >&2; return 2; }
  [[ "$mode" == 'chooser' || "$mode" == 'call' ]] || { printf 'Modo deve ser chooser ou call.\n' >&2; return 2; }
  (( confirmed == 1 )) || { printf 'Ação bloqueada: acrescente --confirm após verificar número e SIM.\n' >&2; return 3; }
  if [[ "$mode" == 'call' ]]; then
    [[ "$GISELLE_ALLOW_DIRECT_CALL" == '1' ]] || {
      printf 'Modo call está desativado. Configure GISELLE_ALLOW_DIRECT_CALL=1 somente após testar a seleção SIM no aparelho.\n' >&2
      return 3
    }
    require_command termux-telephony-call termux-api
    if [[ ! -t 0 && "${GISELLE_ALLOW_NONINTERACTIVE_DIAL:-0}" != '1' ]]; then
      printf 'Chamada direta exige terminal interativo; automação não interativa está bloqueada.\n' >&2
      return 3
    fi
    if [[ -t 0 ]]; then
      local answer
      read -r -p "Confirma chamada paga para $(masked_number "$normalized")? Verifique o SIM padrão/seletor Android. Digite SIM: " answer
      [[ "${answer^^}" == 'SIM' ]] || { printf 'Cancelado; nenhuma chamada foi iniciada.\n'; return 0; }
    fi
    command -v termux-toast >/dev/null 2>&1 && termux-toast "Chamando — confirme a linha $(sim_label "$sim")" >/dev/null 2>&1 || true
    log WARN "Chamada direta solicitada para $(masked_number "$normalized"); seleção de SIM gerida pelo Android, slot indicado=${slot}."
    termux-telephony-call "$normalized"
    return $?
  fi

  require_command am termux-tools
  log INFO "Abrindo discador para $(masked_number "$normalized"); SIM solicitado=$(sim_label "$sim") slot=${slot}."
  if am start -a android.intent.action.DIAL -d "tel:${normalized}" --ei "$GISELLE_SIM_EXTRA_KEY" "$slot"; then
    printf 'Discador aberto com dica de SIM %s (SIM %s). Confirme visualmente a linha antes de tocar em Ligar.\n' \
      "$(sim_label "$sim")" "$((slot + 1))"
    return 0
  fi
  printf 'Intent Huawei falhou; abrindo discador simples sem forçar o SIM.\n' >&2
  require_command termux-open-url termux-tools
  termux-open-url "tel:${normalized}"
}

usage() {
  cat <<EOF
Giselle Huawei node — driver local para Termux / EMUI 12

Comandos:
  config                         cria configuração privada em ~/.config/giselle/
  doctor                         verifica Termux:API, wake-lock e dependências
  start | stop | restart          inicia/para o daemon watchdog
  status [--json]                 estado local, bateria e slots configurados
  logs [--follow]                 mostra o log rotativo
  wake-lock | wake-unlock         solicita/libera o partial wake-lock do Termux
  emui-help                       abre detalhes do Termux e imprime os ajustes PowerGenie
  install-service                instala runit para reinício automático após falha
  install-boot                    instala hook local para Termux:Boot
  dial --sim movitel|tmcel --number +258... --confirm [--mode chooser|call]

Discagem segura:
  chooser (padrão) abre o discador Android com uma dica de slot Huawei. Verifique
  visualmente Movitel/TMcel e toque em Ligar no próprio aparelho.
  call usa termux-telephony-call e a seleção/default SIM configurada no Android;
  o Termux:API não oferece argumento portátil para fixar a assinatura da chamada.
  Requer GISELLE_ALLOW_DIRECT_CALL=1, --confirm e confirmação interativa.

A dica com.android.phone.extra.slot é específica do OEM/firmware e pode ser ignorada.
O script não consegue provar qual operadora o Android selecionou. Configure e teste
os slots em Configurações > Dual SIM; não use call direto até validar isso no EVE-LX9.

EOF
}

main() {
  local command="${1:-help}"
  shift || true
  case "$command" in help|config) ;; *) validate_configuration || return 64 ;; esac
  case "$command" in
    help|-h|--help) usage ;;
    config) write_config ;;
    doctor) show_doctor ;;
    start) start_daemon ;;
    stop) stop_daemon ;;
    restart) stop_daemon || true; start_daemon ;;
    status) show_status "${1:-}" ;;
    logs)
      mkdir -p "$LOG_DIR"
      if [[ "${1:-}" == '--follow' ]]; then tail -n 80 -f "$LOG_FILE"; else tail -n 80 "$LOG_FILE" 2>/dev/null || printf 'Ainda não há logs.\n'; fi
      ;;
    wake-lock) wake_lock_command ;;
    wake-unlock) wake_unlock_command ;;
    emui-help) open_emui_settings ;;
    install-service) install_service ;;
    install-boot) install_boot ;;
    dial) dial_command "$@" ;;
    _daemon) run_daemon ;;
    *) printf 'Comando desconhecido: %s\n\n' "$command" >&2; usage >&2; return 2 ;;
  esac
}

main "$@"
