#!/usr/bin/env python3
"""Sube el dataset de Kaggle desde cero, por fases, una versión por fase.

La primera fase crea el dataset en la cuenta indicada con --owner: este
script lo sube de nuevo en este orden (cada fase es UNA ejecución, esperando tu
confirmación entre fases):

    Fase 1 (creación, v1): metadata.csv limpio (9 columnas, sin subset_id),
        README.md y LICENSE.txt. Al terminar, aplicas a mano las
        descripciones de columna en la pestaña Data de la web.
    Fase 2 (v2): añade train/ (train.zip).
    Fase 3 (v3): añade val/ (val.zip) y SHA256SUMS.txt con cada archivo.
    Fase 4 (v4): pulido final de README/descripción con el historial
        completo de versiones y reaplicación de ajustes.

Uso:

    python3 scripts/kaggle-subir-fases.py --phase 1 --owner <tu-usuario-nuevo>
    python3 scripts/kaggle-subir-fases.py --phase 2
    python3 scripts/kaggle-subir-fases.py --phase 3
    python3 scripts/kaggle-subir-fases.py --phase 4

    python3 scripts/kaggle-subir-fases.py --dry-run --all   # solo muestra el plan

Tras cada fase se reaplican los ajustes con `datasets metadata --update`
(licencia en nombre visible, portada, fuentes declaradas, frecuencia
esperada `never`). El dataset permanece privado durante las fases 1–3 y la
fase 4 lo publica. El notebook EDA se publica por separado; este script no
lo sube ni modifica.

Fuente de verdad local: ~/dermica-dataset-local (copia completa guardada).
Las carpetas de fase se construyen con hardlinks en
~/ .cache/dermica/kaggle_fases (mismo disco, sin duplicar espacio).
"""

import argparse
import csv
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path

SLUG = "basal-cell-carcinoma-dermoscopy-dataset"
LOCAL = Path.home() / "dermica-dataset-local"
PHASE_ROOT = Path.home() / ".cache" / "dermica" / "kaggle_fases"
KAGGLE_BIN = Path.home() / ".config/dermica/quant-venv/bin/kaggle"
EXPECTED_BEFORE = {2: 1, 3: 2, 4: 3}  
SOURCES = (
    "BCN20000 (Hospital Clinic de Barcelona, https://www.clinicbarcelona.org); "
    "HAM10000 (Tschandl et al., Medical University of Vienna - "
    "https://www.kaggle.com/datasets/kmader/ham10000); "
    "MILK10K / ISIC Archive (https://www.isic-archive.com)"
)
COLUMNS = [
    ("file_name", "Path of the image inside the dataset, e.g. train/BCC/000001.jpg"),
    ("split", "Dataset split: train or val"),
    ("label", "Class label: BCC or No_BCC"),
    ("diagnosis_ref", "Reference diagnosis text from the source archive"),
    ("confirm_type", "How the diagnosis was confirmed (histopathology, follow-up, consensus, etc.)"),
    ("source", "Source archive: BCN20000, HAM10000 or MILK10K"),
    ("image_id", "Original image identifier in the source archive (ISIC id)"),
    ("lesion_key", "Lesion grouping key used for the grouped train/validation split"),
    ("file_sha256", "SHA-256 hash of the image file"),
]


def kaggle_bin():
    """Resuelve el ejecutable Kaggle priorizando PATH y luego el entorno privado.

    Si no se encuentra ninguna ruta conocida devuelve el nombre ``kaggle`` para
    que la resolución final quede a cargo del sistema al ejecutar el proceso.
    """
    return shutil.which("kaggle") or (str(KAGGLE_BIN) if KAGGLE_BIN.exists() else "kaggle")


def run(args, check=True):
    """Ejecuta un comando, muestra su invocación y una cola acotada de salida.

    ``args`` es la lista de argumentos del proceso y ``check`` decide si un
    código distinto de cero detiene el script. Devuelve el resultado completo;
    los secretos no deberían incluirse en argumentos porque la invocación se
    imprime.
    """
    print("+ $", " ".join(args), flush=True)
    result = subprocess.run(args, capture_output=True, text=True)
    tail = "\n".join((result.stdout + result.stderr).splitlines()[-6:])
    if tail.strip():
        print(tail)
    if check and result.returncode != 0:
        raise SystemExit(f"falló ({result.returncode}) al ejecutar: {' '.join(args[:3])} ...")
    return result


def credential_username():
    """Lee el nombre de usuario de la configuración estándar Kaggle o devuelve None."""
    cred = Path.home() / ".kaggle" / "credentials.json"
    try:
        return json.loads(cred.read_text()).get("username")
    except Exception:
        return None


def dataset_ref(owner=None):
    """Forma la referencia owner/slug usando metadata local o el usuario configurado."""
    meta = json.loads((LOCAL / "dataset-metadata.json").read_text())
    current_owner = meta.get("id", "/").split("/")[0]
    if current_owner == "OWNER":
        current_owner = credential_username() or current_owner
    return f"{owner or current_owner}/{SLUG}"


def current_version(ref):
    """Consulta la versión remota y devuelve su número entero o None si no se interpreta."""
    out = run([kaggle_bin(), "datasets", "status", ref, "--format", "json"], check=False).stdout
    try:
        return int(json.loads(out.strip().splitlines()[-1])["current_version_number"])
    except Exception:
        return None  


def wait_ready(ref, min_version):
    """Espera hasta 20 minutos a que Kaggle publique la versión requerida.

    Consulta hasta 80 veces separadas por 15 segundos; los fallos transitorios
    se tratan como estado aún no disponible. Al agotar el plazo termina con
    indicación de revisar el estado remoto.
    """
    for _ in range(80):
        try:
            version = current_version(ref)
        except Exception:
            version = None
        if version is not None and version >= min_version:
            print(f"versión {version} lista")
            return version
        time.sleep(15)
    raise SystemExit("la versión no quedó lista a tiempo; revisa el estado en Kaggle")


def base_metadata(owner):
    """Construye metadatos Kaggle con licencia, palabras clave y recursos declarados."""
    meta = json.loads((LOCAL / "dataset-metadata.json").read_text())
    meta["id"] = f"{owner}/{SLUG}"
    meta["isPrivate"] = True
    meta["licenses"] = [{"name": "CC-BY-NC-4.0"}]
    meta["keywords"] = ["classification", "healthcare", "computer vision"]
    meta["resources"] = [
        {
            "path": "metadata.csv",
            "description": "One row per image with split, label, source archive and file SHA-256 (32,576 rows: train and val).",
            "schema": {"fields": [{"name": n, "description": d, "type": "string"} for n, d in COLUMNS]},
        },
        {"path": "LICENSE.txt", "description": "CC BY-NC 4.0 licence text and attribution notices for MILK10K/ISIC, BCN20000 and HAM10000."},
        {"path": "README.md", "description": "Dataset summary, provenance, method, file counts and column definitions."},
    ]
    return meta


def link(target, source):
    """Crea un hardlink de origen en destino, reemplazando antes un destino existente."""
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() or target.is_symlink():
        target.unlink()
    shutil.copy2(source, target) if target.suffix == ".md" and source.name == "README.md" else None
    if target.exists():
        target.unlink()
    target.hardlink_to(source)


def build_phase_dir(number, owner):
    """Construye en caché local la carpeta de la fase de publicación solicitada.

    Recrea el destino de esa fase, copia README/licencia/metadatos y agrega
    particiones y checksums según número de fase. Usa hardlinks para ahorrar
    espacio y puede eliminar recursivamente el directorio generado previo de
    esa misma fase. La fuente local se considera autoritativa y debe existir.
    """
    phase_dir = PHASE_ROOT / f"fase{number}"
    if phase_dir.exists():
        shutil.rmtree(phase_dir)
    phase_dir.mkdir(parents=True)
    meta = base_metadata(owner)
    readme = (LOCAL / "README.md").read_text()
    history = {
        1: "- v1: Initial release (metadata and documentation; images follow in later versions).",
        2: "- v2: Added train split (train.zip).",
        3: "- v3: Added val split (val.zip) and SHA256SUMS.txt covering every file.",
        4: "- v4: Final metadata polish (file and column descriptions verified).",
    }
    if number >= 4 and "- v4:" not in readme:
        readme = readme.replace("- v3:", f"{history[4]}\n- v3:")
        meta["description"] = readme
    (phase_dir / "README.md").write_text(readme)
    for name in ("metadata.csv", "LICENSE.txt"):
        link(phase_dir / name, LOCAL / name)
    if number >= 2:
        subprocess.run(["cp", "-al", str(LOCAL / "train"), str(phase_dir / "train")], check=True)
    if number >= 3:
        subprocess.run(["cp", "-al", str(LOCAL / "val"), str(phase_dir / "val")], check=True)
        lines = []
        files = [phase_dir / "metadata.csv", phase_dir / "README.md", phase_dir / "LICENSE.txt"]
        files += sorted(phase_dir.rglob("*.jpg"))
        for path in files:
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            lines.append(f"{digest}  {path.relative_to(phase_dir).as_posix()}")
        (phase_dir / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n")
        meta.setdefault("resources", []).append(
            {"path": "SHA256SUMS.txt", "description": "SHA-256 hash of every file in this release."}
        )
        if "- v3:" not in readme:
            pass
    (phase_dir / "dataset-metadata.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False))
    shutil.copy(LOCAL / "dataset-cover-image.png", phase_dir / "dataset-cover-image.png")
    return phase_dir


def apply_settings(ref, phase_dir, phase):
    """Aplica metadatos y mantiene privacidad hasta que la fase 4 publique el dataset."""
    tmp = Path(tempfile.mkdtemp(prefix="kaggle_settings_fase_"))
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    meta = json.loads((phase_dir / "dataset-metadata.json").read_text())
    meta["licenses"] = [{"name": "CC BY-NC 4.0"}]
    
    meta["isPrivate"] = phase < 4
    meta["expectedUpdateFrequency"] = "never"
    meta["userSpecifiedSources"] = SOURCES
    (tmp / "dataset-metadata.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False))
    shutil.copy(phase_dir / "dataset-cover-image.png", tmp / "dataset-cover-image.png")
    run([kaggle_bin(), "datasets", "metadata", "--update", ref, "-p", str(tmp)])


def check_clean_csv():
    """Exige ausencia de subset_id y recuentos de train/val predefinidos."""
    with (LOCAL / "metadata.csv").open(newline="") as stream:
        reader = csv.DictReader(stream)
        assert "subset_id" not in (reader.fieldnames or []), "subset_id sigue presente en el CSV"
        rows = list(reader)
    counts = Counter(r["split"] for r in rows)
    assert counts == {"train": 25975, "val": 6601}, counts
    print("CSV limpio OK:", dict(counts))


def upload_phase(number, owner=None):
    """Verifica estado remoto y aplica una sola fase de creación o actualización.

    La fase inicial requiere propietario y dataset inexistente; fases posteriores
    exigen la versión previa exacta, evitando aplicar fuera de orden. Cada fase
    construye archivos, invoca la CLI, espera propagación y actualiza ajustes.
    Puede modificar dataset remoto y termina sin subir si el estado no coincide.
    """
    check_clean_csv()
    ref = dataset_ref(owner)
    if number == 1:
        if not owner:
            raise SystemExit("la fase 1 necesita --owner <tu-usuario-en-la-cuenta-nueva>")
        if current_version(ref) is not None:
            raise SystemExit(f"{ref} ya existe; la fase 1 es solo para la creación inicial")
        phase_dir = build_phase_dir(1, owner)
        run([kaggle_bin(), "datasets", "create", "-p", str(phase_dir), "-r", "zip"])
        version = wait_ready(ref, 1)
        local_meta = json.loads((LOCAL / "dataset-metadata.json").read_text())
        local_meta["id"] = ref
        (LOCAL / "dataset-metadata.json").write_text(json.dumps(local_meta, indent=2, ensure_ascii=False))
    else:
        expected = EXPECTED_BEFORE[number]
        current = current_version(ref)
        if current != expected:
            raise SystemExit(f"se esperaba la versión {expected} y está la {current}; no se sube nada")
        phase_dir = build_phase_dir(number, ref.split("/")[0])
        notes = {2: "v2: Add train split", 3: "v3: Add val split and SHA256SUMS.txt", 4: "v4: Final metadata polish"}
        run([kaggle_bin(), "datasets", "version", "-p", str(phase_dir), "-r", "zip", "-m", notes[number]])
        version = wait_ready(ref, expected + 1)
    apply_settings(ref, phase_dir, number)
    print(f"FASE {number} APLICADA -> versión {version} de {ref}. "
          "Espera la confirmación del usuario para continuar.")


def main():
    """Analiza opciones de fase, simulación o secuencia interactiva y ejecuta el plan."""
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--phase", type=int, choices=[1, 2, 3, 4])
    group.add_argument("--all", action="store_true")
    parser.add_argument("--dry-run", action="store_true", help="solo muestra el plan; no sube nada")
    parser.add_argument("--owner", help="usuario en la cuenta nueva (obligatorio en la fase 1)")
    args = parser.parse_args()
    if not (args.phase or args.all or args.dry_run):
        parser.error("indica --phase N, --all o --dry-run")
    if args.dry_run:
        print("PLAN DESDE CERO (cuenta nueva; privado en fases 1–3, público en fase 4):")
        print("  Fase 1 -> v1: crea el dataset con metadata.csv limpio (9 columnas) + README + LICENSE; ajustes aplicados.")
        print("  Fase 2 -> v2: añade train/.")
        print("  Fase 3 -> v3: añade val/ + SHA256SUMS.txt.")
        print("  Fase 4 -> v4: pulido final de metadatos.")
        print("  Entre fases: el usuario añade a mano las descripciones de columna (pestaña Data).")
        print("  Fase 4: se publica el dataset; el notebook de EDA se gestiona por separado.")
        return 0
    if args.phase:
        upload_phase(args.phase, owner=args.owner)
    else:
        owner = args.owner
        for number in (1, 2, 3, 4):
            upload_phase(number, owner=owner)
            owner = None
            if number < 4:
                input("Pulsa Enter cuando el usuario confirme que la fase quedó aplicada...")
    return 0


if __name__ == "__main__":
    sys.exit(main())
