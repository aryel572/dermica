"""Valida y publica el ONNX móvil junto con su manifiesto en un solo commit HF."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path

from .datos import ROOT


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def validate_mobile_artifacts(model_path, manifest_path):
    """Valida nombres, estado de exportación, tamaño y hash antes de publicar."""
    model_path, manifest_path = Path(model_path), Path(manifest_path)
    if model_path.name != "model.onnx" or manifest_path.name != "model_manifest.json":
        raise ValueError("mobile artifacts must be named model.onnx and model_manifest.json")
    if not model_path.is_file() or not manifest_path.is_file():
        raise ValueError("ONNX model and manifest must both exist as files")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or manifest.get("fp16_accepted") is not True:
        raise ValueError("manifest must mark the FP16 export as accepted")
    if not isinstance(manifest.get("diagnostic_threshold"), dict) or manifest["diagnostic_threshold"].get("purpose") != "diagnostic_only":
        raise ValueError("manifest must include the diagnostic-only threshold metrics")
    expected_size = manifest.get("float16_size_bytes")
    if not isinstance(expected_size, int) or expected_size <= 0 or model_path.stat().st_size != expected_size:
        raise ValueError("manifest float16_size_bytes does not match model.onnx")
    expected_hash = manifest.get("float16_sha256")
    if not isinstance(expected_hash, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", expected_hash):
        raise ValueError("manifest float16_sha256 must be a 64-character SHA-256")
    actual_hash = sha256(model_path)
    if actual_hash.lower() != expected_hash.lower():
        raise ValueError("manifest float16_sha256 does not match model.onnx")
    return manifest, actual_hash, expected_size


def load_token():
    token = os.environ.get("HF_TOKEN")
    if token:
        return token
    env_file = Path.home() / ".config/dermica/project.env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("HF_TOKEN="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit("No HF_TOKEN found in environment or ~/.config/dermica/project.env")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, default=ROOT / "outputs/model.onnx")
    parser.add_argument("--manifest", type=Path, default=ROOT / "outputs/model_manifest.json")
    parser.add_argument("--repo-id", default=os.environ.get("HF_REPO_ID", "aryel572/repo-models"))
    parser.add_argument("--version", default="v1", help="mobile version folder, e.g. v1")
    parser.add_argument("--revision", default="main")
    parser.add_argument("--publish", action="store_true", help="upload both files in one Hugging Face commit")
    args = parser.parse_args(argv)
    if not re.fullmatch(r"v[0-9]+", args.version):
        parser.error("--version must be a version folder such as v1")

    _, digest, size = validate_mobile_artifacts(args.model, args.manifest)
    prefix = f"mobile/{args.version}"
    print(f"validación OK: {prefix}/model.onnx ({size} bytes, sha256 {digest})")
    if not args.publish:
        print("sin cambios remotos; agrega --publish para subir ambos archivos en un solo commit")
        return

    from huggingface_hub import CommitOperationAdd, HfApi

    api = HfApi(token=load_token())
    api.create_commit(
        repo_id=args.repo_id,
        repo_type="model",
        revision=args.revision,
        operations=[
            CommitOperationAdd(path_in_repo=f"{prefix}/model.onnx", path_or_fileobj=str(args.model)),
            CommitOperationAdd(path_in_repo=f"{prefix}/model_manifest.json", path_or_fileobj=str(args.manifest)),
        ],
        commit_message=f"Publish validated mobile model {args.version} with manifest",
    )
    print(f"commit publicado en {args.repo_id}@{args.revision}:{prefix}")


if __name__ == "__main__":
    main()
