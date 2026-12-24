#!/usr/bin/env python3
"""Assemble a clean, self-contained Hugging Face Docker Space from this repo."""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ROOT_FILES = (
    ".dockerignore",
    "Dockerfile",
    "cockpit.html",
    "entrypoint.sh",
    "nginx.conf",
    "requirements.txt",
    "supervisord.conf",
    "server_core.py",
    "browser_api.py",
    "browser_engine.py",
    "huawei_node.sh",
)
SKIP_PARTS = {
    ".git", ".venv", "venv", "node_modules", "dist", "build", "__pycache__",
    ".pytest_cache", ".mypy_cache", ".ruff_cache",
}
# Top-level frontend entry excluded from a Docker Space bundle. The Capacitor
# project only exists so CI can run Gradle and produce an APK; `npm run build`
# never reads it, so shipping frontend/android/ would upload ~1 MB of Gradle
# wrapper binaries and launcher PNGs to the Hub on every deploy.
FRONTEND_SKIP_DIRS = {"android"}


class SpaceBuildError(RuntimeError):
    """Invalid input or unsafe Space output operation."""


def _yaml_string(value: str) -> str:
    # JSON double-quoted strings are also valid YAML scalars.
    return json.dumps(value, ensure_ascii=False)


def _safe_relative_output(source: Path, output: Path) -> Path:
    source = source.resolve()
    candidate = output.expanduser().absolute()
    if candidate.exists() and candidate.is_symlink():
        raise SpaceBuildError("refusing to write through a symlink output directory")
    output = candidate.resolve()
    if output == source:
        raise SpaceBuildError("output directory cannot be the source repository")
    if output in source.parents:
        raise SpaceBuildError("output cannot be an ancestor of the source repository")
    frontend = source / "frontend"
    if output == frontend or frontend in output.parents:
        raise SpaceBuildError("output cannot be inside frontend/ (it would enter the source scan)")
    return output


def _copy_frontend(source: Path, staging: Path) -> None:
    frontend = source / "frontend"
    if not frontend.is_dir():
        raise SpaceBuildError("frontend/ is missing")
    for item in frontend.rglob("*"):
        relative = item.relative_to(frontend)
        if any(part in SKIP_PARTS for part in relative.parts):
            continue
        # Skip the native Android project wholesale (see FRONTEND_SKIP_DIRS).
        if relative.parts and relative.parts[0] in FRONTEND_SKIP_DIRS:
            continue
        if item.is_symlink():
            raise SpaceBuildError(f"symlinks are not allowed in frontend/: {relative}")
        if not item.is_file():
            continue
        name = item.name.lower()
        if name == ".env" or name.startswith(".env.") or name.endswith((".pyc", ".pyo")):
            continue
        target = staging / "frontend" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(item, target)


def build_space(
    source: Path = ROOT,
    output: Path = ROOT / "build" / "giselle-space",
    *,
    title: str = "Giselle",
    description: str = "Assistente web com cockpit mobile, navegação controlada e IA keyless.",
    emoji: str = "🌐",
    license_name: str | None = None,
    force: bool = False,
) -> Path:
    """Build an offline-ready Space folder without copying local secrets or caches."""
    source = source.expanduser().resolve()
    if not source.is_dir():
        raise SpaceBuildError(f"source directory does not exist: {source}")
    if not title.strip() or len(title) > 100 or "\n" in title or "\r" in title:
        raise SpaceBuildError("title must be 1–100 characters on one line")
    if len(description) > 200 or "\n" in description or "\r" in description:
        raise SpaceBuildError("description must be at most 200 characters on one line")
    if not emoji or len(emoji) > 16 or "\n" in emoji or "\r" in emoji:
        raise SpaceBuildError("emoji must be a short, single-line value")
    if license_name and (len(license_name) > 40 or not all(c.isalnum() or c in "-" for c in license_name)):
        raise SpaceBuildError("license must be a short SPDX/Hugging Face identifier")

    output = _safe_relative_output(source, output)
    if output.exists() and not output.is_dir():
        raise SpaceBuildError("output path exists and is not a directory")
    if output.exists() and any(output.iterdir()) and not force:
        raise SpaceBuildError("output directory is not empty; use --force to update managed files")

    missing = [name for name in ROOT_FILES if not (source / name).is_file()]
    if missing:
        raise SpaceBuildError("required project files are missing: " + ", ".join(missing))
    if not (source / "README.md").is_file():
        raise SpaceBuildError("README.md is missing")

    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".giselle-space-", dir=output.parent) as temp_dir:
        staging = Path(temp_dir)
        for name in ROOT_FILES:
            shutil.copy2(source / name, staging / name)
        _copy_frontend(source, staging)

        metadata = [
            "---",
            f"title: {_yaml_string(title.strip())}",
            f"emoji: {_yaml_string(emoji)}",
            "colorFrom: blue",
            "colorTo: purple",
            "sdk: docker",
            "app_port: 7860",
        ]
        if license_name:
            metadata.append(f"license: {_yaml_string(license_name)}")
        metadata.append("---")
        generated_intro = (
            "\n".join(metadata)
            + "\n\n# " + title.strip()
            + "\n\n" + description.strip()
            + "\n\nEste Space Docker publica o cockpit e a API Giselle em uma única porta, `7860`. "
              "Configure `VNC_PASSWORD` e `BROWSER_API_TOKEN` em **Settings → Variables and secrets → Secrets**; "
              "adicione `HARDWARE_NODE_TOKEN` para ativar a ponte Termux. "
              "Não inclua segredos neste repositório.\n\n"
            + "## Endpoints\n\n"
              "- API: `/`\n- Cockpit PWA: `/cockpit/`\n- API/OpenAPI: `/docs`\n- Saúde: `/healthz` e `/readyz`\n- Chat OpenAI-compatible: `POST /api/v1/chat/completions` (`qwen-coder`, `llama`)\n- Agent Browser: `POST /api/v1/agent-browser/goals`, `/scrapes` e `/purchases`; status em `/api/v1/agent-browser/tasks/{task_id}`\n- Nó Termux: estado em `/api/v1/hardware/status`; comandos em `/api/v1/hardware/commands` exigem autorização humana, token do cockpit e polling autenticado do telefone\n- noVNC: `/vnc/`\n- WebSocket VNC: `/websockify`\n\n"
            + "## Componentes incluídos\n\n"
              "API FastAPI, cockpit React, navegador Playwright com aprovações humanas e o driver opcional "
              "`huawei_node.sh` para Termux (não executado dentro do Space). A IA usa Pollinations sem chave paga; "
              "modelos permitidos por padrão: `qwen-coder` e `llama`.\n\n"
            + "## Configuração e execução local\n\n"
              "Construa a imagem com `docker build -t giselle .`. Rode passando `VNC_PASSWORD` (8 caracteres "
              "ASCII alfanuméricos, `_` ou `-`) e `BROWSER_API_TOKEN` (mínimo 32 caracteres). Não é necessária "
              "chave paga para Pollinations. Downloads de navegador são desativados e ações sensíveis exigem "
              "aprovação humana no cockpit.\n"
        )
        (staging / "README.md").write_text(generated_intro, encoding="utf-8")

        output.mkdir(parents=True, exist_ok=True)
        for item in staging.rglob("*"):
            relative = item.relative_to(staging)
            target = output / relative
            if item.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.is_symlink():
                raise SpaceBuildError(f"refusing to overwrite symlink in output: {relative}")
            shutil.copy2(item, target)

    return output


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Gera uma pasta Hugging Face Space Docker a partir do projeto Giselle."
    )
    parser.add_argument("--source", type=Path, default=ROOT, help="raiz do projeto fonte")
    parser.add_argument("--output", type=Path, default=ROOT / "build" / "giselle-space", help="pasta Space gerada")
    parser.add_argument("--title", default="Giselle", help="título mostrado no Hub")
    parser.add_argument(
        "--description",
        default="Assistente web com cockpit mobile, navegação controlada e IA keyless.",
        help="descrição curta mostrada no README gerado",
    )
    parser.add_argument("--emoji", default="🌐", help="emoji de metadata do Space")
    parser.add_argument("--license", dest="license_name", help="identificador de licença (omitido por padrão)")
    parser.add_argument("--force", action="store_true", help="atualiza os arquivos gerenciados em uma pasta existente")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        destination = build_space(
            source=args.source,
            output=args.output,
            title=args.title,
            description=args.description,
            emoji=args.emoji,
            license_name=args.license_name,
            force=args.force,
        )
    except (OSError, SpaceBuildError) as exc:
        print(f"space_builder: erro: {exc}", file=sys.stderr)
        return 2
    print(f"Space Docker gerado em: {destination}")
    print("Próximo passo: crie um Space Docker no Hugging Face e envie o conteúdo desta pasta.")
    print("Configure VNC_PASSWORD e BROWSER_API_TOKEN como Secrets nas configurações do Space.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
