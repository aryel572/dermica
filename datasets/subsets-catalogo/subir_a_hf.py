#!/usr/bin/env python3
"""Publica subconjuntos de validación en un repositorio privado de Hugging Face.

Layout written to the remote repo:
    subsets/<GROUP>/<subset_id>/ISIC_*.jpg        client-visible images
    private/ground_truth/<subset_id>.json          server-only ground truth
    manifest.json                        groups -> subsets -> image metadata

The token is read from the environment or from ~/.config/dermica/project.env
and is never printed.
"""
import argparse
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

from huggingface_hub import CommitOperationAdd, HfApi, hf_hub_download

GROUPS = ("EXPERIMENTAL", "CONTROL")
GROUP_RANGES = {"EXPERIMENTAL": (1, 30), "CONTROL": (31, 60)}
EXPECTED_IDS = {
    group: frozenset(f"subset_{number:03d}" for number in range(start, end + 1))
    for group, (start, end) in GROUP_RANGES.items()
}


def group_for_id(subset_id):
    """Mapea IDs globales 001–060 al brazo oficial; rechaza el resto."""
    match = re.fullmatch(r"subset_(\d{3})", subset_id)
    if not match:
        return None
    number = int(match.group(1))
    return next((group for group, (start, end) in GROUP_RANGES.items() if start <= number <= end), None)


def validate_discovered_ids(discovered):
    """Rechaza IDs repetidos en una publicación aunque el origen se componga externamente."""
    seen = set()
    for _, subset in discovered:
        if subset.name in seen:
            raise ValueError(f"duplicate subset ID: {subset.name}")
        seen.add(subset.name)
    return discovered


def discover_subsets(source, groups=None):
    """Reconoce origen agrupado o plano y rechaza duplicados/IDs fuera de rango."""
    groups = tuple(groups or GROUPS)
    source = Path(source)
    grouped = [(group, source / group) for group in GROUPS if (source / group).is_dir()]
    flat = [path for path in sorted(source.iterdir()) if path.is_dir() and path.name.startswith("subset_")] if source.is_dir() else []
    if grouped and flat:
        raise ValueError("source mixes grouped and flat subset layouts")
    discovered = []
    if grouped:
        for group, directory in grouped:
            if group not in groups:
                continue
            for subset in sorted(directory.iterdir()):
                if subset.is_dir() and subset.name.startswith("subset_"):
                    mapped = group_for_id(subset.name)
                    if mapped is None:
                        raise ValueError(f"subset ID out of official range: {subset.name}")
                    if mapped != group:
                        raise ValueError(f"{subset.name} belongs to {mapped}, not {group}")
                    discovered.append((group, subset))
    else:
        for subset in flat:
            group = group_for_id(subset.name)
            if group is None:
                raise ValueError(f"subset ID out of official range: {subset.name}")
            discovered.append((group, subset))
    if not discovered:
        raise ValueError("source must contain grouped or flat subset_NNN folders")
    validate_discovered_ids(discovered)
    return [(group, subset) for group, subset in discovered if group in groups]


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


def build_plan(source, limit=0, groups=None):
    """Crea manifiesto y operaciones de carga públicas/privadas desde carpetas locales.

    Inspecciona layout agrupado o plano; calcula hashes, valida verdad oficial y
    construye operaciones sin peticiones ni cambios remotos. `groups` limita el
    plan a brazos completos para publicación incremental.
    """
    groups = tuple(groups or GROUPS)
    if not groups or any(group not in GROUPS for group in groups) or len(set(groups)) != len(groups):
        raise ValueError("groups must be unique values from EXPERIMENTAL/CONTROL")
    subsets = discover_subsets(source, groups)
    if not subsets:
        raise ValueError("source contains no subsets for the requested groups")
    if limit > 0:
        subsets = subsets[:limit]
    manifest = {"groups": {group: {"subsets": []} for group in groups}}
    operations = []
    truths = {}
    for group, subset in subsets:
        images = sorted(subset.glob("ISIC_*.jpg"))
        if len(images) != 15:
            raise ValueError(f"{group}/{subset.name} must contain exactly 15 ISIC_*.jpg images")
        entry = {"id": subset.name, "imageCount": len(images), "images": []}
        for image in images:
            entry["images"].append(
                {"name": image.name, "size_bytes": image.stat().st_size, "sha256": sha256(image)}
            )
            operations.append(
                CommitOperationAdd(path_in_repo=f"subsets/{group}/{subset.name}/{image.name}", path_or_fileobj=str(image))
            )
        ground_truth = subset / "ground_truth.json"
        if not ground_truth.is_file():
            raise ValueError(f"missing ground_truth.json for {group}/{subset.name}")
        truth = json.loads(ground_truth.read_text(encoding="utf-8"))
        image_names = {image.name for image in images}
        if not isinstance(truth, dict) or set(truth) != image_names or any(
            label not in {"BCC", "NO_BCC"} for label in truth.values()
        ):
            raise ValueError(f"ground_truth.json does not exactly label the 15 images in {group}/{subset.name}")
        if subset.name in truths and truths[subset.name][0] != truth:
            raise ValueError(f"conflicting ground_truth.json files for {subset.name}")
        truths.setdefault(subset.name, (truth, ground_truth))
        manifest["groups"][group]["subsets"].append(entry)
    for subset_id, (_, ground_truth) in sorted(truths.items()):
        operations.append(
            CommitOperationAdd(
                path_in_repo=f"private/ground_truth/{subset_id}.json",
                path_or_fileobj=str(ground_truth),
            )
        )
    return manifest, operations


def merge_group_manifest(existing, update, selected_groups):
    """Reemplaza solo los grupos indicados y exige que los demás sigan completos."""
    selected_groups = tuple(selected_groups)
    if not selected_groups or any(group not in GROUPS for group in selected_groups) or len(set(selected_groups)) != len(selected_groups):
        raise ValueError("selected_groups must contain unique official groups")
    if not isinstance(existing, dict) or not isinstance(existing.get("groups"), dict):
        raise ValueError("remote manifest is missing its groups object")
    merged = dict(existing)
    merged_groups = dict(existing["groups"])
    updated_groups = update.get("groups", {})
    for group in GROUPS:
        if group in selected_groups:
            if group not in updated_groups:
                raise ValueError(f"update manifest is missing {group}")
            update_ids = {item.get("id") for item in updated_groups[group].get("subsets", [])}
            if update_ids != EXPECTED_IDS[group]:
                raise ValueError(f"update manifest must contain the complete {group} group")
            merged_groups[group] = updated_groups[group]
        else:
            current_ids = {item.get("id") for item in merged_groups.get(group, {}).get("subsets", [])}
            if current_ids != EXPECTED_IDS[group]:
                raise ValueError(f"remote manifest must contain the complete {group} group before incremental upload")
    merged["groups"] = merged_groups
    return merged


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
                        help="folder containing EXPERIMENTAL/ and CONTROL/ subset_* directories")
    parser.add_argument("--repo-id", default="aryel572/dermica-subconjuntos")
    parser.add_argument("--repo-type", default="dataset", choices=["model", "dataset"])
    parser.add_argument("--batch", type=int, default=10, help="subsets per commit")
    parser.add_argument("--limit", type=int, default=0, help="inspect only the first N subsets; requires --dry-run")
    parser.add_argument("--groups", nargs="+", choices=GROUPS, help="publish complete selected group(s); one group merges with the remote manifest")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if args.batch < 1:
        parser.error("--batch debe ser al menos 1")
    if args.limit < 0:
        parser.error("--limit no puede ser negativo")
    if args.limit and not args.dry_run:
        parser.error("--limit solo puede usarse con --dry-run; publicar requiere el catálogo completo")
    selected_groups = tuple(args.groups or GROUPS)
    if args.groups and len(set(selected_groups)) != len(selected_groups):
        parser.error("--groups no puede repetir brazos")

    source = Path(args.source).expanduser()
    manifest, operations = build_plan(source, limit=args.limit, groups=selected_groups)

    subsets = [subset for group in selected_groups for subset in manifest["groups"][group]["subsets"]]
    if not args.limit:
        actual_ids = {group: {subset["id"] for subset in manifest["groups"][group]["subsets"]} for group in selected_groups}
        if any(actual_ids[group] != EXPECTED_IDS[group] for group in selected_groups):
            raise ValueError("publication requires every official subset ID in each selected group")
    print(f"subsets: {len(subsets)} | imágenes: {sum(s['imageCount'] for s in subsets)} | operaciones: {len(operations)}")
    if args.dry_run:
        return

    token = load_token()
    api = HfApi(token=token)
    api.create_repo(repo_id=args.repo_id, repo_type=args.repo_type, private=True, exist_ok=True)

    if args.groups and len(selected_groups) == 1:
        current_manifest_path = hf_hub_download(
            repo_id=args.repo_id, filename="manifest.json", repo_type=args.repo_type, token=token,
        )
        existing_manifest = json.loads(Path(current_manifest_path).read_text(encoding="utf-8"))
        manifest = merge_group_manifest(existing_manifest, manifest, selected_groups)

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
