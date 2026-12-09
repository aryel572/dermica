"""Download, validate, hash-check, and prepare Kaggle-derived image metadata."""
import csv
import hashlib
import json
import os
import shutil
import subprocess
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
EXPECTED = {("train", "BCC"): 4823, ("train", "No_BCC"): 21152,
            ("val", "BCC"): 1186, ("val", "No_BCC"): 5415}
DATASET_VERSION = 4
EXPECTED_METADATA_SHA256 = "3b2170e05f73f9fb0ecc1d2dd403bb37ad1de4a09f7b172c8eb2a7ecd0ab145c"
FIELDS = {"file_name", "split", "label", "source", "image_id",
          "lesion_key", "file_sha256", "diagnosis_ref", "confirm_type"}


def sha256_file(path):
    """Calcula el SHA-256 de un archivo sin cargarlo completo en memoria.

    Recibe una ruta que puede ser cualquier objeto aceptado por ``Path`` y
    devuelve la suma hexadecimal. Lee bloques de 1 MiB hasta el fin del archivo;
    por ello el consumo de memoria queda acotado y un archivo vacío produce el
    hash estándar de una entrada vacía. Los errores de apertura o lectura se
    propagan para que la validación no considere íntegro un archivo inaccesible.
    """
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def validate_dataset(root, expected=None):
    """Valida esquema, integridad, aislamiento y cantidades del conjunto.

    ``root`` es la carpeta que contiene ``metadata.csv`` y las imágenes;
    ``expected`` permite sustituir los recuentos fijos de entrenamiento y
    validación. Devuelve las filas parseadas y un contador por partición/clase.
    Comprueba columnas requeridas, nombres e identificadores únicos, valores
    permitidos, rutas confinadas a la raíz, existencia y SHA-256, las cantidades
    oficiales y el aislamiento de lesiones entre train y val. Solo acepta esas
    dos particiones; los subconjuntos de estudio se mantienen en Hugging Face y
    no entran en el pipeline de entrenamiento. Los errores se expresan como
    ``ValueError`` con contexto.
    """
    root = Path(root).resolve()
    with (root / "metadata.csv").open(newline="", encoding="utf-8-sig") as stream:
        reader = csv.DictReader(stream)
        if not FIELDS.issubset(reader.fieldnames or []):
            raise ValueError("metadata.csv header inválido")
        rows = list(reader)
    counts, seen, seen_image_ids = Counter(), set(), set()
    lesions_by_split = {"train": set(), "val": set()}
    for row in rows:
        name, split, label = row["file_name"], row["split"], row["label"]
        image_id = row["image_id"]
        if (not name or name in seen or not image_id or image_id in seen_image_ids or
                split not in ("train", "val") or label not in ("BCC", "No_BCC")):
            raise ValueError(f"fila inválida: {name}")
        seen.add(name)
        seen_image_ids.add(image_id)
        path = (root / name).resolve()
        if root not in path.parents or not path.is_file():
            raise ValueError(f"archivo inexistente o ruta inválida: {name}")
        if sha256_file(path) != row["file_sha256"]:
            raise ValueError(f"hash inválido: {name}")
        counts[split, label] += 1
        key = row["lesion_key"]
        if key:
            lesions_by_split[split].add(key)
    if lesions_by_split["train"] & lesions_by_split["val"]:
        raise ValueError("solapamiento de lesiones entre train y val")
    if any(counts[key] != value for key, value in (expected or EXPECTED).items()):
        raise ValueError(f"conteos inesperados: {dict(counts)}")
    return rows, counts


def prepare():
    """Prepara enlaces simbólicos para las particiones de entrenamiento y validación.

    Busca primero metadatos bajo ``data/raw/kaggle`` y, si no existen, descarga
    el conjunto indicado por variables de entorno mediante la CLI de Kaggle.
    Requiere un slug válido y credenciales en el entorno, sin incluirlas en la
    salida. Valida todos los archivos antes de eliminar/recrear la carpeta
    preparada y crea enlaces solo para ``train`` y ``val``; las imágenes subset
    quedan excluidas. Escribe un resumen JSON y lo devuelve. La operación puede
    reemplazar ``data/prepared/data`` existente, y propaga fallos de descarga,
    validación o sistema de archivos.
    """
    raw = DATA / "raw" / "kaggle"
    metadata = next(iter(sorted(raw.rglob("metadata.csv"))), None) if raw.exists() else None
    if metadata is None:
        env = dict(os.environ)
        slug = env.get("KAGGLE_DATASET_SLUG", "").strip()
        if "/" not in slug:
            slug = f'{env.get("KAGGLE_USERNAME", "").strip()}/{slug}' if slug else ""
        token = env.get("KAGGLE_API_TOKEN") or env.get("KAGGLE_KEY")
        if not slug or not token:
            raise RuntimeError("configurá KAGGLE_DATASET_SLUG y credenciales Kaggle en el entorno")
        raw.mkdir(parents=True, exist_ok=True)
        subprocess.run(["kaggle", "datasets", "download", slug, "-p", str(raw), "--unzip"],
                       check=True, env={**env, "KAGGLE_API_TOKEN": token}, capture_output=True)
        metadata = next(iter(sorted(raw.rglob("metadata.csv"))), None)
    if metadata is None:
        raise FileNotFoundError("metadata.csv no encontrada en ml/data/raw/kaggle")
    if sha256_file(metadata) != EXPECTED_METADATA_SHA256:
        raise ValueError(f"metadata.csv no corresponde a Kaggle v{DATASET_VERSION} auditado; actualiza explícitamente la versión y sus invariantes")
    source_root = metadata.parent
    rows, counts = validate_dataset(source_root)
    target = DATA / "prepared" / "data"
    if target.exists():
        shutil.rmtree(target)
    for row in rows:
        src = source_root / row["file_name"]
        dest = target / row["split"] / row["label"] / src.name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.symlink_to(src.resolve())
    output = ROOT / "outputs"
    output.mkdir(exist_ok=True)
    summary = {"counts": {f"{s}:{l}": n for (s, l), n in sorted(counts.items())},
               "train": 25975, "val": 6601}
    (DATA / "prepared" / "summary.json").write_text(json.dumps(summary, indent=2))
    return summary


if __name__ == "__main__":
    print(json.dumps(prepare(), indent=2))
