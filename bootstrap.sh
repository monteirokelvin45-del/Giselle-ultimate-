#!/usr/bin/env bash
# End-to-end local bootstrap: dependencies, tests, cockpit build and HF Space bundle.
set -Eeuo pipefail
IFS=$'\n\t'
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
SPACE_DIR="$ROOT/build/giselle-space"
SPACE_TITLE="Giselle"
INIT_ENV=0
SKIP_INSTALL=0
SKIP_TESTS=0
SKIP_FRONTEND=0
DOCKER_BUILD=0

usage() {
  cat <<'EOF'
Uso: ./bootstrap.sh [opções]

Prepara o ambiente local, valida backend/driver, compila o cockpit e gera um
bundle Docker para Hugging Face Spaces. Não faz upload nem publica segredos.

Opções:
  --space-dir PATH     destino do bundle Space (padrão: build/giselle-space)
  --title TITLE        título do Space
  --init-env           cria .env.local local com credenciais aleatórias (não sobrescreve)
  --docker-build       também constrói a imagem Docker localmente
  --skip-install       não cria/instala dependências no .venv nem roda npm ci
  --skip-tests         pula testes e compilação Python
  --skip-frontend      pula npm ci e build Vite
  -h, --help           mostra esta ajuda

Depois do bundle, crie um Space com SDK Docker, porta 7860, envie o conteúdo da
pasta de saída e configure VNC_PASSWORD, BROWSER_API_TOKEN e, para o telefone,
HARDWARE_NODE_TOKEN como Secrets no Hub.
EOF
}

while (($#)); do
  case "$1" in
    --space-dir)
      (($# >= 2)) || { echo 'Falta caminho para --space-dir.' >&2; exit 2; }
      SPACE_DIR="$2"; shift 2 ;;
    --title)
      (($# >= 2)) || { echo 'Falta título para --title.' >&2; exit 2; }
      SPACE_TITLE="$2"; shift 2 ;;
    --init-env) INIT_ENV=1; shift ;;
    --docker-build) DOCKER_BUILD=1; shift ;;
    --skip-install) SKIP_INSTALL=1; shift ;;
    --skip-tests) SKIP_TESTS=1; shift ;;
    --skip-frontend) SKIP_FRONTEND=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Opção desconhecida: $1" >&2; usage >&2; exit 2 ;;
  esac
done

command -v python3 >/dev/null 2>&1 || { echo 'Python 3.10+ é necessário.' >&2; exit 1; }
command -v bash >/dev/null 2>&1 || { echo 'Bash é necessário.' >&2; exit 1; }
[[ -f "$ROOT/requirements.txt" && -f "$ROOT/frontend/package-lock.json" ]] || {
  echo 'Execute bootstrap.sh na raiz completa do repositório Giselle.' >&2
  exit 1
}

if (( INIT_ENV )); then
  ENV_FILE="$ROOT/.env.local"
  if [[ -e "$ENV_FILE" ]]; then
    echo "Não vou sobrescrever $ENV_FILE; mantenha suas credenciais existentes." >&2
    exit 1
  fi
  python3 - "$ENV_FILE" <<'PY'
import os
import secrets
import string
import sys
path = sys.argv[1]
password = ''.join(secrets.choice(string.ascii_letters + string.digits + '_-') for _ in range(8))
token = secrets.token_urlsafe(48)
hardware_token = secrets.token_urlsafe(48)
content = (
    '# Credenciais locais para docker run --env-file .env.local; não enviar ao Hub/Git.\n'
    f'VNC_PASSWORD={password}\n'
    f'BROWSER_API_TOKEN={token}\n'
    f'HARDWARE_NODE_TOKEN={hardware_token}\n'
)
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, 'w', encoding='utf-8') as stream:
    stream.write(content)
print(f'Credenciais locais criadas com permissão 0600: {path}')
PY
fi

if (( SKIP_INSTALL )); then
  if [[ -x "$ROOT/.venv/bin/python" ]]; then PYTHON="$ROOT/.venv/bin/python"; else PYTHON=python3; fi
else
  if [[ ! -x "$ROOT/.venv/bin/python" ]]; then
    echo '[bootstrap] criando .venv'
    python3 -m venv "$ROOT/.venv"
  fi
  PYTHON="$ROOT/.venv/bin/python"
  echo '[bootstrap] instalando dependências Python'
  "$PYTHON" -m pip install --upgrade pip
  "$PYTHON" -m pip install -r "$ROOT/requirements.txt"
fi

if (( ! SKIP_FRONTEND )); then
  command -v npm >/dev/null 2>&1 || { echo 'Node.js/npm são necessários para compilar o cockpit.' >&2; exit 1; }
  echo '[bootstrap] instalando dependências do cockpit'
  npm --prefix "$ROOT/frontend" ci
  echo '[bootstrap] executando testes do cockpit'
  npm --prefix "$ROOT/frontend" test
  echo '[bootstrap] compilando cockpit'
  npm --prefix "$ROOT/frontend" run build
fi

if (( ! SKIP_TESTS )); then
  echo '[bootstrap] checando sintaxe do driver Termux'
  bash -n "$ROOT/huawei_node.sh"
  bash "$ROOT/tests/test_huawei_node.sh"
  echo '[bootstrap] compilando Python e executando testes backend + builder'
  "$PYTHON" -m py_compile \
    "$ROOT/server_core.py" "$ROOT/browser_api.py" "$ROOT/browser_engine.py" \
    "$ROOT/space_builder.py" "$ROOT/bootstrap_giselle.py" "$ROOT/tests/test_bootstrap_giselle.py" "$ROOT/tests/test_ai_gateway_integration.py" "$ROOT/tests/test_huawei_node.py" "$ROOT/tests/test_hardware_bridge.py" "$ROOT/tests/test_space_builder.py" "$ROOT/tests/test_spaces.py" "$ROOT/tests/test_server_core.py" "$ROOT/tests/test_agent_browser.py"
  "$PYTHON" -m unittest tests.test_browser_policy tests.test_huawei_node tests.test_hardware_bridge tests.test_ai_gateway_integration tests.test_bootstrap_giselle tests.test_space_builder tests.test_spaces tests.test_server_core tests.test_agent_browser -v
fi

echo '[bootstrap] gerando bundle Hugging Face Docker Space'
"$PYTHON" "$ROOT/space_builder.py" --source "$ROOT" --output "$SPACE_DIR" --title "$SPACE_TITLE" --force

if (( DOCKER_BUILD )); then
  command -v docker >/dev/null 2>&1 || { echo '--docker-build foi pedido, mas Docker não está instalado/disponível.' >&2; exit 1; }
  echo '[bootstrap] construindo imagem Docker (pode baixar camadas e Chromium)'
  docker build -t giselle:latest "$SPACE_DIR"
fi

printf '\nPronto. Bundle: %s\n' "$SPACE_DIR"
printf 'No Hugging Face, crie um Space SDK Docker (porta 7860), envie o bundle e configure VNC_PASSWORD e BROWSER_API_TOKEN; adicione HARDWARE_NODE_TOKEN para conectar o telefone.\n'
if (( INIT_ENV )); then
  printf 'Ambiente local: %s/.env.local (não compartilhe nem faça commit).\n' "$ROOT"
fi
