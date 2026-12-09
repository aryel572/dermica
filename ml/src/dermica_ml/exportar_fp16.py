"""Export ONNX FP16 and gate the artifact against validation-metric regressions."""
import hashlib
import json
from pathlib import Path

from .datos import ROOT
from .entrenar import SIZE, with_diagnostic_threshold
from .evaluar import compute_metrics

MAX_F1_DROP = 0.02


def acceptable(source, exported, max_f1_drop=MAX_F1_DROP):
    """Determina si la exportación respeta límites absolutos de regresión.

    Compara F1 macro, sensibilidad BCC y AUC-PR exportados con sus valores de
    referencia y acepta solo si cada valor queda como máximo
    ``max_f1_drop`` por debajo. La tolerancia por omisión es 0,02. No impone
    límite a mejoras ni compara otras métricas; requiere las seis claves
    nombradas y propaga ``KeyError`` si faltan.
    """
    return (exported["f1_macro"] >= source["f1_macro"] - max_f1_drop
            and exported["sensitivity_bcc"] >= source["sensitivity_bcc"] - max_f1_drop
            and exported["auc_pr"] >= source["auc_pr"] - max_f1_drop)


def with_export_metadata(manifest, metrics, accepted, sha256, size_bytes):
    """Añade resultados FP16 conservando diagnóstico y metadatos de entrenamiento."""
    result = dict(manifest)
    result.update({
        "fp16_metrics": metrics,
        "fp16_accepted": bool(accepted),
        "float16_sha256": sha256,
        "float16_size_bytes": int(size_bytes),
    })
    return result


def main():
    """Exporta el modelo a ONNX FP16 y evalúa regresiones en validación.

    Carga pesos/manifiesto, exporta logits ONNX con lote dinámico, infiere
    formas, convierte pesos a FP16 y ejecuta el artefacto con el proveedor CPU
    sobre las imágenes de validación normalizadas. Actualiza el manifiesto con
    métricas y decisión de aceptación; si alguna métrica principal excede la
    caída permitida, lanza ``RuntimeError`` después de escribir el resultado.
    Requiere modelo entrenado, datos preparados y dependencias de exportación.
    No publica por sí misma el artefacto ni acredita equivalencia clínica.
    """
    import numpy as np
    import onnx
    import onnxruntime as ort
    import torch
    import timm
    from torchvision import datasets, transforms

    model_dir = ROOT / "outputs/models"
    manifest_path = model_dir / "model_manifest.json"
    manifest = json.loads(manifest_path.read_text())
    model = timm.create_model("convnext_tiny", pretrained=False, num_classes=2)
    model.load_state_dict(torch.load(model_dir / "model.pt", map_location="cpu",
                                     weights_only=True)["state_dict"])
    model.eval()
    out = ROOT / "outputs/model.onnx"
    torch.onnx.export(model, torch.zeros(1, 3, SIZE, SIZE), str(out),
                      input_names=["input"], output_names=["logits"],
                      dynamic_axes={"input": {0: "batch"}, "logits": {0: "batch"}},
                      opset_version=17, dynamo=False)
    graph = onnx.load(out)
    onnx.save_model(onnx.shape_inference.infer_shapes(graph), out)
    model_fp16 = onnx.load(out)
    from onnxconverter_common import float16
    model_fp16 = float16.convert_float_to_float16(model_fp16)
    onnx.save_model(model_fp16, out)
    tf = transforms.Compose([transforms.Resize((SIZE, SIZE)), transforms.ToTensor(),
                              transforms.Normalize(tuple(manifest["mean"]), tuple(manifest["std"]))])
    ds = datasets.ImageFolder(ROOT / "data/prepared/data/val", transform=tf)
    session = ort.InferenceSession(str(out), providers=["CPUExecutionProvider"])
    probs, labels = [], []
    for image, label in ds:
        result = session.run(None, {session.get_inputs()[0].name:
                                    np.asarray(image.unsqueeze(0), dtype=np.float16)})[0]
        logits = torch.as_tensor(result, dtype=torch.float32)
        probs.append(torch.softmax(logits, 1).numpy()[0])
        labels.append(label)
    metrics = compute_metrics(probs, labels)
    digest = hashlib.sha256()
    with out.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    manifest = with_diagnostic_threshold(manifest, probs, labels)
    manifest = with_export_metadata(
        manifest, metrics, acceptable(manifest["metrics"], metrics), digest.hexdigest(), out.stat().st_size,
    )
    (ROOT / "outputs/model_manifest.json").write_text(json.dumps(manifest, indent=2))
    if not manifest["fp16_accepted"]:
        raise RuntimeError(f"métricas exportadas no alcanzan umbral: {metrics}")


if __name__ == "__main__":
    main()
