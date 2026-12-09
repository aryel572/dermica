#!/usr/bin/env python3
"""Publica subconjuntos de validación en un repositorio privado de Hugging Face.

Layout written to the remote repo:
    subsets/<subset_id>/ISIC_*.jpg        client-visible images
    private/ground_truth/<subset_id>.json server-only ground truth
    manifest.json                        id, size and sha256 of every image

The token is read from the environment or from ~/.config/dermica/project.env
and is never printed.
"""
import argparse
import hashlib
import json
import os
import tempfile
from pathlib import Path

from huggingface_hub import CommitOperationAdd, HfApi


def load_token():
    """Obtiene credencial HF desde entorno o archivo privado, sin imprimirla.

    Da preferencia a ``HF_SUBSETS_TOKEN`` y luego ``HF_TOKEN``; si faltan,
    busca asignaciones de esas claves en ``~/.config/dermica/project.env``.
    Devuelve el token o termina con mensaje si no hay credencial. El archivo se
    lee íntegro y los errores de lectura se propagan.
    """
    token = os.environ.get("HF_SUBSETS_TOKEN") or os.environ.get("HF_TOKEN")
    if token:
        return token
    env_file = Path.home() / ".config/dermica/project.env"
    for line in env_file.read_text().splitlines():
        line = line.strip()
        if line.startswith(("HF_SUBSETS_TOKEN=", "HF_TOKEN=")):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit("No HF token found in environment or project.env")


def sha256(path):
    """Calcula SHA-256 de una imagen mediante lectura por bloques de 1 MiB.

    Recibe un Path y devuelve hexadecimal sin mantener el archivo completo en
    memoria; errores de archivo se propagan.
    """
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build_plan(source):
    """Crea manifiesto y operaciones de carga públicas/privadas desde carpetas locales.

    Solo inspecciona directorios `subset_*` y archivos `ISIC_*.jpg`; calcula
    tamaño y hash de cada imagen, planifica su ubicación pública y, cuando
    existe, agrega la verdad de terreno a `private/ground_truth`. Devuelve datos
    y operaciones sin realizar peticiones ni modificar la fuente. No valida que
    cada grupo contenga la cantidad esperada de imágenes o etiquetas.
    """
    subsets = sorted(p for p in source.iterdir() if p.is_dir() and p.name.startswith("subset_"))
    manifest = {"subsets": []}
    operations = []
    for subset in subsets:
        images = sorted(subset.glob("ISIC_*.jpg"))
        entry = {"id": subset.name, "imageCount": len(images), "images": []}
        for image in images:
            entry["images"].append(
                {"name": image.name, "size_bytes": image.stat().st_size, "sha256": sha256(image)}
            )
            operations.append(
                CommitOperationAdd(path_in_repo=f"subsets/{subset.name}/{image.name}", path_or_fileobj=str(image))
            )
        ground_truth = subset / "ground_truth.json"
        if ground_truth.exists():
            operations.append(
                CommitOperationAdd(
                    path_in_repo=f"private/ground_truth/{subset.name}.json",
                    path_or_fileobj=str(ground_truth),
                )
            )
        manifest["subsets"].append(entry)
    return manifest, operations


def main():
    """Prepara una carga opcionalmente limitada y publica operaciones por lotes.

    Analiza origen/repositorio/tipo/límite/tamaño y modo simulación; la
    simulación solo informa conteos. La ejecución real obtiene token, crea
    repositorio privado si falta, escribe manifiesto temporal, envía lotes de
    operaciones y publica el manifiesto final. Las llamadas pueden crear o
    modificar recursos remotos y requieren revisión previa de parámetros.
    """
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default="~/dermica-subconjuntos-local",
                        help="local folder with subset_001..060 (each with ground_truth.json)")
    parser.add_argument("--repo-id", default="aryel572/dermica-subconjuntos")
    parser.add_argument("--repo-type", default="model", choices=["model", "dataset"])
    parser.add_argument("--batch", type=int, default=10, help="subsets per commit")
    parser.add_argument("--limit", type=int, default=0, help="only the first N subsets (testing)")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    source = Path(args.source).expanduser()
    manifest, operations = build_plan(source)
    if args.limit:
        keep = {f"subset_{i:03d}" for i in range(1, args.limit + 1)}
        manifest["subsets"] = [s for s in manifest["subsets"] if s["id"] in keep]
        operations = [op for op in operations if op.path_in_repo.split("/")[1] in keep or op.path_in_repo.startswith("private/ground_truth/") and op.path_in_repo.split("/")[-1].removesuffix(".json") in keep]

    print(f"subsets: {len(manifest['subsets'])} | imágenes: {sum(s['imageCount'] for s in manifest['subsets'])} | operaciones: {len(operations)}")
    if args.dry_run:
        return

    token = load_token()
    api = HfApi(token=token)
    api.create_repo(repo_id=args.repo_id, repo_type=args.repo_type, private=True, exist_ok=True)

    manifest_path = Path(tempfile.gettempdir()) / "dermica-subsets-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2))

    per_batch = args.batch * 16
    for start in range(0, len(operations), per_batch):
        chunk = operations[start:start + per_batch]
        api.create_commit(
            repo_id=args.repo_id,
            repo_type=args.repo_type,
            operations=chunk,
            commit_message=f"Upload subsets batch {start // per_batch + 1}",
        )
        print(f"commit {start // per_batch + 1}: {len(chunk)} archivos subidos")

    api.upload_file(
        path_or_fileobj=str(manifest_path),
        path_in_repo="manifest.json",
        repo_id=args.repo_id,
        repo_type=args.repo_type,
        commit_message="Upload manifest",
    )
    print("manifest.json subido")


if __name__ == "__main__":
    main()
