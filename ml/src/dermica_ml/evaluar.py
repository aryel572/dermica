"""Compute classifier metrics and compare measurements with a saved manifest."""
import json
from pathlib import Path


def compute_metrics(probs, labels):
    """Calcula métricas binarias con BCC en el índice de clase cero.

    Recibe probabilidades por clase y etiquetas enteras, predice por máximo
    valor y devuelve escalares Python para exactitud, promedios macro, F1 por
    clase, sensibilidad/especificidad y AUC ROC/PR de BCC. Las métricas por
    clase usan ``zero_division=0``; AUC aún requiere etiquetas adecuadas y puede
    fallar si ``labels`` no contiene ambas clases. No valida explícitamente
    dimensiones o rangos de probabilidad: se espera la salida del modelo.
    """
    import numpy as np
    from sklearn.metrics import (accuracy_score, average_precision_score, f1_score,
                                 precision_score, recall_score, roc_auc_score)
    y, p = np.asarray(labels), np.asarray(probs)
    pred = p.argmax(axis=1)
    recalls = recall_score(y, pred, average=None, labels=[0, 1], zero_division=0)
    f1s = f1_score(y, pred, average=None, labels=[0, 1], zero_division=0)
    bcc = (y == 0).astype(int)
    return {"accuracy": float(accuracy_score(y, pred)),
            "precision_macro": float(precision_score(y, pred, average="macro", zero_division=0)),
            "recall_macro": float(recall_score(y, pred, average="macro", zero_division=0)),
            "f1_macro": float(f1_score(y, pred, average="macro", zero_division=0)),
            "f1_bcc": float(f1s[0]), "f1_no_bcc": float(f1s[1]),
            "sensitivity_bcc": float(recalls[0]), "specificity_no_bcc": float(recalls[1]),
            "auc_roc": float(roc_auc_score(bcc, p[:, 0])),
            "auc_pr": float(average_precision_score(bcc, p[:, 0]))}


def compare(metrics, manifest, tolerance=0.02):
    """Compara métricas coincidentes con un manifiesto mediante tolerancia absoluta.

    Devuelve por cada métrica medida que también figure en
    ``manifest["metrics"]`` el valor medido, el de referencia y un booleano
    que indica si la diferencia absoluta no supera ``tolerance``. Las claves
    ausentes en cualquiera de las entradas se omiten; una estructura de
    manifiesto sin ``metrics`` propaga ``KeyError``. No altera entradas ni
    decide por sí sola una aceptación global.
    """
    expected = manifest["metrics"]
    return {key: {"measured": value, "manifest": expected[key],
                  "within_tolerance": abs(value - expected[key]) <= tolerance}
            for key, value in metrics.items() if key in expected}


def main():
    """Lee dos documentos JSON de rutas posicionales e imprime su comparación.

    El analizador de argumentos proporciona las rutas de métricas y manifiesto;
    ambas se leen como texto y se decodifican antes de llamar a ``compare``.
    La salida es JSON indentado en stdout. Los errores de archivo o formato
    JSON se propagan como errores de ejecución.
    """
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("metrics", type=Path)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(json.loads(args.metrics.read_text()),
                             json.loads(args.manifest.read_text())), indent=2))


if __name__ == "__main__":
    main()
