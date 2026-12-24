#!/usr/bin/env python3
"""One-command, standard-library launcher for Giselle's full local build.

It delegates dependency installation, tests, the React production build and the
Hugging Face Space assembly to the repository's tested bootstrap.sh pipeline.
An optional archive contains only the generated deploy bundle, never local .env
files or Git credentials.
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class BootstrapError(RuntimeError):
    """A safe preflight, build, or archive operation failed."""


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Valida e monta o ecossistema Giselle e o bundle Docker do Hugging Face."
    )
    parser.add_argument("--repo", type=Path, default=ROOT, help="raiz do repositório Giselle")
    parser.add_argument("--output", type=Path, default=ROOT / "build" / "giselle-space", help="destino do bundle")
    parser.add_argument("--title", default="Giselle", help="título do Hugging Face Space")
    parser.add_argument("--init-env", action="store_true", help="gera credenciais locais 0600 se .env.local não existir")
    parser.add_argument("--skip-install", action="store_true", help="usa dependências locais já instaladas")
    parser.add_argument("--skip-tests", action="store_true", help="não executa testes/compilação de verificação")
    parser.add_argument("--skip-frontend", action="store_true", help="não recompila o cockpit")
    parser.add_argument("--docker-build", action="store_true", help="constrói imagem se Docker CLI estiver disponível")
    parser.add_argument("--archive", type=Path, help="cria .tar.gz do bundle pronto (fora da pasta do bundle)")
    return parser


def _archive_bundle(bundle: Path, destination: Path) -> Path:
    bundle = bundle.resolve()
    destination = destination.expanduser().absolute()
    if destination.exists() and destination.is_symlink():
        raise BootstrapError("o destino do arquivo não pode ser um link simbólico")
    if bundle == destination.resolve() or bundle in destination.resolve().parents:
        raise BootstrapError("o arquivo precisa ficar fora da pasta do bundle")
    if not bundle.is_dir():
        raise BootstrapError(f"bundle não encontrado: {bundle}")
    tree = list(bundle.rglob("*"))
    for path in tree:
        if path.is_symlink():
            raise BootstrapError(f"link simbólico não permitido no bundle: {path.relative_to(bundle)}")
    files = sorted(path for path in tree if path.is_file())
    for path in files:
        if path.resolve() != bundle and bundle not in path.resolve().parents:
            raise BootstrapError(f"caminho escapou do bundle: {path}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(prefix=".giselle-", suffix=".tar.gz", dir=destination.parent, delete=False) as temp:
        temporary = Path(temp.name)
    try:
        with tarfile.open(temporary, mode="w:gz") as archive:
            for path in files:
                relative = path.relative_to(bundle)
                info = archive.gettarinfo(str(path), arcname=f"giselle-space/{relative.as_posix()}")
                if not info.isfile():
                    raise BootstrapError(f"tipo de arquivo não permitido no bundle: {relative}")
                with path.open("rb") as source:
                    archive.addfile(info, source)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return destination


def run(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    repo = args.repo.expanduser().resolve()
    if not (repo / "bootstrap.sh").is_file() or not (repo / "space_builder.py").is_file():
        raise BootstrapError("use --repo na raiz completa do projeto; bootstrap.sh e space_builder.py não foram encontrados")
    if not args.title.strip() or "\n" in args.title or "\r" in args.title:
        raise BootstrapError("o título precisa ser uma linha não vazia")

    shell = shutil.which("bash")
    if not shell:
        raise BootstrapError("Bash é necessário para executar a validação do nó Termux")
    command = [shell, str(repo / "bootstrap.sh"), "--space-dir", str(args.output.expanduser().absolute()), "--title", args.title]
    for option, enabled in (
        ("--init-env", args.init_env),
        ("--skip-install", args.skip_install),
        ("--skip-tests", args.skip_tests),
        ("--skip-frontend", args.skip_frontend),
        ("--docker-build", args.docker_build),
    ):
        if enabled:
            command.append(option)
    try:
        result = subprocess.run(command, cwd=repo, check=False)
    except OSError as exc:
        raise BootstrapError(f"não foi possível iniciar o bootstrap: {exc}") from exc
    if result.returncode:
        return result.returncode

    bundle = args.output.expanduser().absolute()
    if args.archive:
        archive = _archive_bundle(bundle, args.archive)
        print(f"Arquivo de deploy criado: {archive}")
    print(f"Giselle preparada. Bundle pronto para Hugging Face: {bundle}")
    return 0


def main() -> int:
    try:
        return run()
    except (BootstrapError, OSError, tarfile.TarError) as exc:
        print(f"bootstrap_giselle: erro: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
