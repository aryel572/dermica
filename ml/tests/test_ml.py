import csv
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from dermica_ml.datos import EXPECTED, validate_dataset
from dermica_ml.entrenar import diagnostic_thresholds, sync_checkpoint_to_bucket, with_diagnostic_threshold
from dermica_ml.exportar_fp16 import acceptable, with_export_metadata
from dermica_ml.publicar_mobile import validate_mobile_artifacts


class PureFunctionTests(unittest.TestCase):
    """Pruebas sin servicios externos para reglas del pipeline ML.

    Los casos usan temporales y mocks para inspeccionar umbrales, integridad y
    checkpoints sin invocar Kaggle, Hugging Face ni aceleradores.
    """

    def test_export_gate(self):
        """Verifica el límite de regresión permitido para la exportación FP16."""
        metrics = {"f1_macro": .9, "sensitivity_bcc": .8, "auc_pr": .9}
        self.assertTrue(acceptable(metrics, {"f1_macro": .89, "sensitivity_bcc": .79, "auc_pr": .88}))
        self.assertFalse(acceptable(metrics, {"f1_macro": .8, "sensitivity_bcc": .9, "auc_pr": .9}))

    def test_training_manifest_keeps_threshold_as_diagnostic_only(self):
        """Confirma ambos resúmenes de umbral sin cambiar el clasificador argmax."""
        result = diagnostic_thresholds([[.9, .1], [.8, .2], [.1, .9], [.2, .8]], [0, 0, 1, 1])
        self.assertEqual(result["purpose"], "diagnostic_only")
        self.assertEqual(result["argmax_0_5"]["threshold"], .5)
        self.assertEqual(result["argmax_0_5"]["f1_macro"], 1.0)
        self.assertIn("sensitivity_bcc", result["best_f1_macro"])
        self.assertIn("specificity_no_bcc", result["best_f1_macro"])

    def test_exported_manifest_keeps_diagnostics_outside_classification_contract(self):
        """Entrenamiento/export conservan el bloque informativo en JSON."""
        probs = [[.9, .1], [.8, .2], [.1, .9], [.2, .8]]
        labels = [0, 0, 1, 1]
        manifest = with_diagnostic_threshold({"metrics": {"f1_macro": 1.0}}, probs, labels)
        manifest = with_export_metadata(manifest, {"f1_macro": 1.0}, True, "a" * 64, 1234)
        encoded = json.dumps(manifest)
        self.assertIn('"purpose": "diagnostic_only"', encoded)
        self.assertEqual(manifest["diagnostic_threshold"]["argmax_0_5"]["threshold"], .5)
        self.assertEqual(manifest["float16_sha256"], "a" * 64)

    def test_mobile_publisher_validates_name_size_hash_and_fp16_gate(self):
        """La pareja de archivos se acepta solo si manifiesto y ONNX coinciden."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            model = root / "model.onnx"
            model.write_bytes(b"onnx test bytes")
            digest = hashlib.sha256(model.read_bytes()).hexdigest()
            manifest = root / "model_manifest.json"
            metadata = {"fp16_accepted": True, "float16_size_bytes": model.stat().st_size,
                        "float16_sha256": digest,
                        "diagnostic_threshold": {"purpose": "diagnostic_only"}}
            manifest.write_text(json.dumps(metadata))
            _, actual_hash, actual_size = validate_mobile_artifacts(model, manifest)
            self.assertEqual((actual_hash, actual_size), (digest, model.stat().st_size))
            manifest.write_text(json.dumps({**metadata, "float16_sha256": "0" * 64}))
            with self.assertRaisesRegex(ValueError, "does not match"):
                validate_mobile_artifacts(model, manifest)
            manifest.write_text(json.dumps({**metadata, "fp16_accepted": False}))
            with self.assertRaisesRegex(ValueError, "accepted"):
                validate_mobile_artifacts(model, manifest)

    def test_expected_counts_pin_kaggle_v4_train_and_val(self):
        """Fija los recuentos oficiales y excluye subconjuntos del pipeline ML."""
        self.assertEqual(set(split for split, _ in EXPECTED), {"train", "val"})
        self.assertEqual(sum(EXPECTED.values()), 32576)
        self.assertEqual(EXPECTED[("train", "BCC")], 4823)
        self.assertEqual(EXPECTED[("train", "No_BCC")], 21152)
        self.assertEqual(EXPECTED[("val", "BCC")], 1186)
        self.assertEqual(EXPECTED[("val", "No_BCC")], 5415)

    def test_validate_without_subset_id_column(self):
        """Comprueba que el CSV principal puede omitir subset_id cuando no contiene subsets.

        Crea un archivo temporal con hash correspondiente y recuentos sustituidos
        para validar esquema, lectura y conteo sin necesitar el dataset real.
        """
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            image = root / "train" / "BCC" / "a.jpg"
            image.parent.mkdir(parents=True)
            image.write_bytes(b"fake-jpeg")
            digest = hashlib.sha256(b"fake-jpeg").hexdigest()
            fields = ["file_name", "split", "label", "diagnosis_ref", "confirm_type",
                      "source", "image_id", "lesion_key", "file_sha256"]
            with (root / "metadata.csv").open("w", newline="") as stream:
                writer = csv.DictWriter(stream, fieldnames=fields)
                writer.writeheader()
                writer.writerow({"file_name": "train/BCC/a.jpg", "split": "train", "label": "BCC",
                                 "diagnosis_ref": "basal cell carcinoma", "confirm_type": "consensus",
                                 "source": "HAM10000", "image_id": "ISIC_1", "lesion_key": "L1",
                                 "file_sha256": digest})
            expected = {("train", "BCC"): 1, ("train", "No_BCC"): 0, ("val", "BCC"): 0, ("val", "No_BCC"): 0}
            rows, counts = validate_dataset(root, expected=expected)
            self.assertEqual(len(rows), 1)
            self.assertEqual(counts[("train", "BCC")], 1)

    def test_checkpoint_sync_uploads_and_deletes_local(self):
        """Verifica que la sincronización elimina checkpoint solo tras carga exitosa.

        Un mock exitoso debe borrar el temporal; ante código distinto de cero,
        la función devuelve falso y conserva el archivo para recuperación.
        """
        import dermica_ml.entrenar as entrenar

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "epoch002.pt"
            path.write_bytes(b"checkpoint")
            with patch.object(entrenar.subprocess, "run", return_value=type("R", (), {"returncode": 0})()):
                self.assertTrue(entrenar.sync_checkpoint_to_bucket(path, 2, bucket="aryel572/dermica-checkpoints"))
            self.assertFalse(path.exists())
            path.write_bytes(b"checkpoint")
            with patch.object(entrenar.subprocess, "run", return_value=type("R", (), {"returncode": 1, "stdout": "", "stderr": "boom"})()):
                self.assertFalse(entrenar.sync_checkpoint_to_bucket(path, 2, bucket="aryel572/dermica-checkpoints"))
            self.assertTrue(path.exists())


if __name__ == "__main__":
    unittest.main()
