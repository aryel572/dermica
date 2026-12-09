"""Train a fixed ConvNeXt-Tiny binary classifier and write its model manifest."""
import copy
import json
import os
import random
import shutil
import subprocess
import sys
import time
from pathlib import Path

from .datos import ROOT
from .evaluar import compute_metrics

SEED, EPOCHS, PATIENCE, BATCH, SIZE = 42, 20, 6, 32, 224
LABELS = ["BCC", "No_BCC"]


def diagnostic_thresholds(probs, labels):
    """Resume métricas BCC para argmax 0.5 y el mejor F1 macro observado.

    El umbral se guarda solo como diagnóstico de entrenamiento; no cambia la
    evaluación, la exportación ni la clasificación de Android.
    """
    if len(probs) == 0 or len(probs) != len(labels):
        raise ValueError("probabilities and labels must be non-empty and aligned")
    p_bcc = [float(row[0]) for row in probs]
    y = [int(label) for label in labels]

    def summarize(threshold):
        pred = [0 if probability >= threshold else 1 for probability in p_bcc]
        tp = sum(actual == 0 and guess == 0 for actual, guess in zip(y, pred))
        fn = sum(actual == 0 and guess == 1 for actual, guess in zip(y, pred))
        fp = sum(actual == 1 and guess == 0 for actual, guess in zip(y, pred))
        tn = sum(actual == 1 and guess == 1 for actual, guess in zip(y, pred))
        f1_bcc = 2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else 0.0
        f1_no_bcc = 2 * tn / (2 * tn + fn + fp) if 2 * tn + fn + fp else 0.0
        return {
            "threshold": float(threshold),
            "f1_macro": (f1_bcc + f1_no_bcc) / 2,
            "sensitivity_bcc": tp / (tp + fn) if tp + fn else 0.0,
            "specificity_no_bcc": tn / (tn + fp) if tn + fp else 0.0,
        }

    argmax = summarize(0.5)
    candidates = [summarize(step / 100) for step in range(5, 96)]
    best = max(candidates, key=lambda result: (result["f1_macro"], -abs(result["threshold"] - 0.5)))
    return {"purpose": "diagnostic_only", "argmax_0_5": argmax, "best_f1_macro": best}


def with_diagnostic_threshold(manifest, probs, labels):
    """Devuelve el manifiesto con métricas informativas, sin alterar predicciones."""
    result = dict(manifest)
    result["diagnostic_threshold"] = diagnostic_thresholds(probs, labels)
    return result


def sync_checkpoint_to_bucket(path, epoch, bucket=None):
    """Sube un checkpoint a un bucket HF opcional y elimina la copia local al éxito.

    ``path`` identifica el artefacto, ``epoch`` forma el nombre remoto y
    ``bucket`` puede indicar el destino o dejar que se consulte
    ``DERMICA_CHECKPOINT_BUCKET``. Devuelve ``False`` si no hay bucket o si falla
    la CLI, conservando entonces el archivo local; tras una copia exitosa lo
    elimina y devuelve ``True``. La elección del ejecutable busca el entorno
    activo, PATH y una ruta de reserva. El fallo se informa con una porción
    acotada del mensaje de error y no detiene el entrenamiento.
    """
    bucket = bucket or os.environ.get("DERMICA_CHECKPOINT_BUCKET")
    if not bucket:
        return False
    env_hf = Path(sys.executable).parent / "hf"
    hf = shutil.which("hf") or (str(env_hf) if env_hf.exists() else str(Path.home() / ".config/dermica/quant-venv/bin/hf"))
    dest = f"hf://buckets/{bucket}/epoch{epoch:03d}.pt"
    result = subprocess.run([hf, "buckets", "cp", str(path), dest], capture_output=True, text=True)
    if result.returncode != 0:
        print(f"aviso: no se pudo subir el checkpoint a {dest}: {(result.stderr or result.stdout)[-200:]}", flush=True)
        return False
    Path(path).unlink()
    print(f"checkpoint epoch{epoch:03d} subido a {dest} y borrado en local", flush=True)
    return True


def main():
    """Entrena, selecciona y persiste un clasificador binario ConvNeXt-Tiny.

    Inicializa semillas, transformaciones, cargadores, ponderación de clases,
    optimizador y planificación de tasa; ejecuta hasta ``EPOCHS`` con mixup,
    precisión mixta si hay CUDA, clipping y promedio móvil de pesos. Evalúa
    cada época, guarda la mejor según F1 macro y detiene tras ``PATIENCE``
    épocas sin mejora. Genera checkpoints periódicos y puede sincronizarlos a
    un bucket. Finalmente guarda pesos y manifiesto con configuración y
    métricas. Requiere datos preparados y dependencias ML; falla ante orden de
    clases inesperado. Aunque la semilla se fija, no se fuerza determinismo
    estricto de todos los kernels ni se garantiza reproducibilidad bit a bit.
    """
    import numpy as np
    import timm
    import torch
    import torch.nn as nn
    from torch.utils.data import DataLoader
    from torchvision import datasets, transforms

    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = timm.create_model("convnext_tiny", pretrained=True, num_classes=2)
    config = timm.data.resolve_model_data_config(model)
    mean, std = tuple(config["mean"]), tuple(config["std"])
    train_tf = transforms.Compose([transforms.RandomResizedCrop(SIZE, scale=(.8, 1)),
        transforms.RandomHorizontalFlip(), transforms.RandomVerticalFlip(),
        transforms.RandomRotation(15), transforms.ColorJitter(.2, .2, .2),
        transforms.ToTensor(), transforms.Normalize(mean, std)])
    val_tf = transforms.Compose([transforms.Resize((SIZE, SIZE)), transforms.ToTensor(),
                                 transforms.Normalize(mean, std)])
    data = ROOT / "data/prepared/data"
    train_ds = datasets.ImageFolder(data / "train", transform=train_tf)
    val_ds = datasets.ImageFolder(data / "val", transform=val_tf)
    if train_ds.classes != LABELS or val_ds.classes != LABELS:
        raise ValueError(f"orden de clases inválido: {train_ds.classes}/{val_ds.classes}")
    workers = 4
    train_loader = DataLoader(train_ds, batch_size=BATCH, shuffle=True, num_workers=workers,
                              pin_memory=device.type == "cuda")
    val_loader = DataLoader(val_ds, batch_size=32, shuffle=False, num_workers=workers)
    counts = torch.bincount(torch.tensor(train_ds.targets), minlength=2).float()
    class_weights = (counts.sum() / (2 * counts.clamp_min(1)))
    class_weights = (class_weights / class_weights.mean()).to(device)
    criterion = nn.CrossEntropyLoss(weight=class_weights)
    model.to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-4, weight_decay=.05)
    steps = max(1, len(train_loader))
    scheduler = torch.optim.lr_scheduler.SequentialLR(optimizer, [
        torch.optim.lr_scheduler.LinearLR(optimizer, start_factor=.1, total_iters=steps),
        torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=19 * steps)],
        milestones=[steps])
    scaler = torch.amp.GradScaler("cuda", enabled=device.type == "cuda")
    ema = {k: v.detach().cpu().float().clone() for k, v in model.state_dict().items()
           if v.is_floating_point()}
    outputs = ROOT / "outputs"
    checkpoints = outputs / "checkpoints"
    checkpoints.mkdir(parents=True, exist_ok=True)
    best_score, best_state, best_epoch, no_improve = -1, None, 0, 0
    started = time.time()

    def evaluate(net):
        """Obtiene probabilidades y etiquetas del split de validación sin gradientes.

        Cambia ``net`` a modo evaluación, recorre el cargador sin actualizar
        pesos y devuelve matrices NumPy concatenadas. Supone que el conjunto no
        está vacío; si lo está, ``torch.cat`` falla en lugar de emitir métricas
        engañosas. El dispositivo de entrada es el mismo elegido para entrenar.
        """
        net.eval()
        probs, labels = [], []
        with torch.no_grad():
            for x, y in val_loader:
                probs.append(torch.softmax(net(x.to(device)).float(), 1).cpu())
                labels.append(y)
        return torch.cat(probs).numpy(), torch.cat(labels).numpy()

    for epoch in range(1, EPOCHS + 1):
        model.train()
        for x, y in train_loader:
            x, y = x.to(device), y.to(device)
            lam = float(torch.distributions.Beta(.2, .2).sample())
            idx = torch.randperm(x.size(0), device=device)
            mixed = lam * x + (1 - lam) * x[idx]
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast("cuda", enabled=device.type == "cuda"):
                logits = model(mixed)
                loss = lam * criterion(logits, y) + (1 - lam) * criterion(logits, y[idx])
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            scale_before = scaler.get_scale()
            scaler.step(optimizer)
            scaler.update()
            if scale_before <= scaler.get_scale():
                scheduler.step()
        with torch.no_grad():
            for key, value in model.state_dict().items():
                if value.is_floating_point():
                    ema[key].mul_(.999).add_(value.detach().cpu().float(), alpha=.001)
        averaged = copy.deepcopy(model)
        averaged.load_state_dict({**model.state_dict(), **ema})
        probs, labels = evaluate(averaged)
        score = compute_metrics(probs, labels)["f1_macro"]
        print(f"epoch {epoch}/{EPOCHS} f1_macro={score:.4f}", flush=True)
        if score > best_score:
            best_score, best_epoch, no_improve = score, epoch, 0
            best_state = {k: v.detach().cpu().clone() for k, v in averaged.state_dict().items()}
        else:
            no_improve += 1
        if epoch % 2 == 0:
            checkpoint_path = checkpoints / f"epoch{epoch:03d}.pt"
            torch.save({"epoch": epoch, "model": model.state_dict(),
                        "optimizer": optimizer.state_dict()}, checkpoint_path)
            sync_checkpoint_to_bucket(checkpoint_path, epoch)
        if no_improve >= PATIENCE:
            break
    model.load_state_dict(best_state)
    probs, labels = evaluate(model)
    metrics = compute_metrics(probs, labels)
    model_dir = outputs / "models"
    model_dir.mkdir(parents=True, exist_ok=True)
    artifact = model_dir / "model.pt"
    torch.save({"state_dict": model.state_dict(), "arch": "convnext_tiny",
                "num_classes": 2, "class_names": LABELS}, artifact)
    manifest = {"arch": "convnext_tiny", "image_size": SIZE, "mean": mean, "std": std,
                "class_names": LABELS, "metrics": metrics,
                "best_epoch": best_epoch,
                "train_images": len(train_ds), "val_images": len(val_ds),
                "train_seconds": round(time.time() - started, 1)}
    manifest = with_diagnostic_threshold(manifest, probs, labels)
    (model_dir / "model_manifest.json").write_text(json.dumps(manifest, indent=2))
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
