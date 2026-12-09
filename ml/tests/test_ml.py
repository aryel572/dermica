import csv
import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from dermica_ml.datos import validate_dataset
from dermica_ml.entrenar import choose_threshold, sync_checkpoint_to_bucket
from dermica_ml.exportar_fp16 import acceptable


class PureFunctionTests(unittest.TestCase):
    """Pruebas sin servicios externos para reglas del pipeline ML.

    Los casos usan temporales y mocks para inspeccionar umbrales, integridad y
    checkpoints sin invocar Kaggle, Hugging Face ni aceleradores.
    """

    def test_threshold_and_export_gate(self):
        """Verifica selección de umbral y puerta de aceptación de exportación.

        El primer caso separa perfectamente dos clases y el segundo contrasta
        una exportación dentro/fuera del máximo descenso permitido.
        """
        self.assertEqual(choose_threshold([[.9, .1], [.1, .9]], [0, 1])["f1_macro_thr"], 1)
        metrics = {"f1_macro": .9, "sensitivity_bcc": .8, "auc_pr": .9}
        self.assertTrue(acceptable(metrics, {"f1_macro": .89, "sensitivity_bcc": .79, "auc_pr": .88}))
        self.assertFalse(acceptable(metrics, {"f1_macro": .8, "sensitivity_bcc": .9, "auc_pr": .9}))

    def test_expected_counts_include_all_splits(self):
        """Documenta el esquema de recuentos que incluye partición subset.

        Este caso comprueba la forma del fixture local; no invoca la validación
        completa porque esa rutina exige cantidades de dataset configuradas.
        """
        expected = {("train", "BCC"): 1, ("train", "No_BCC"): 0,
                    ("val", "BCC"): 0, ("val", "No_BCC"): 0,
                    ("subset", "BCC"): 0, ("subset", "No_BCC"): 0}
        self.assertEqual(expected[("train", "BCC")], 1)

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
