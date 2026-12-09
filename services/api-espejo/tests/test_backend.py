import importlib.util
import sys
import types
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
FASTAPI_AVAILABLE = importlib.util.find_spec("fastapi") is not None


@unittest.skipUnless(FASTAPI_AVAILABLE, "FastAPI no instalado; backend tests omitidos")
class BackendTests(unittest.TestCase):
    """Agrupa pruebas offline de rutas y filtrado del API espejo.

    Las sustituciones de Hugging Face son locales, por lo que los casos no
    requieren credenciales ni alteran recursos externos.
    """

    @classmethod
    def setUpClass(cls):
        """Carga una vez la app y cliente de prueba con la raíz del espejo en sys.path.

        Conserva ambos objetos en atributos de clase para reutilizarlos en cada
        método de prueba.
        """
        sys.path.insert(0, str(ROOT))
        from fastapi.testclient import TestClient
        import main
        cls.main = main
        cls.client = TestClient(main.app)

    def setUp(self):
        """Expira caché local antes de cada caso para forzar resultados aislados.

        La lista vacía evita que un resultado anterior influya en el siguiente test.
        """
        self.main._models_cache.update(at=0, items=[])

    def test_health_does_not_query_hf(self):
        """Verifica que /health responde sin tocar la API de Hugging Face.

        El mock lanza si se consulta el catálogo y la respuesta debe incluir
        estado, nombre de servicio, prefijo y tiempo de actividad.
        """
        with patch.object(self.main, "list_model_files", side_effect=AssertionError("HF touched")):
            response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "ok")
        self.assertEqual(response.json()["service"], "dermica-mobile-models")
        self.assertEqual(response.json()["mobile_prefix"], "mobile")
        self.assertIn("uptime_s", response.json())

    def test_catalog_filters_heavy_and_serializes_metadata(self):
        """Comprueba filtro de catálogo, metadatos serializados y URL pública de descarga.

        El cliente falso ofrece formatos pesados, extensiones no permitidas y dos
        archivos móviles válidos; la ruta HTTP se verifica contra el mismo catálogo.
        """
        fake = types.ModuleType("huggingface_hub")

        class FakeApi:
            def __init__(self, **kwargs):
                """Doble sin credenciales que imita la creación del cliente HF.

                Los parámetros se ignoran para no depender de la configuración real.
                """
                pass

            def list_repo_files(self, **kwargs):
                """Proporciona mezcla de artefactos válidos y archivos no móviles/no permitidos.

                El listado permite comprobar filtrado por prefijo y extensión.
                """
                return ["heavy/v1/best_model.pt", ".gitattributes", "notes.txt",
                        "mobile/v1/model.onnx", "mobile/v1/model_manifest.json"]

            def get_paths_info(self, **kwargs):
                """Devuelve tamaño y fecha ficticios para cada ruta solicitada.

                Las rutas retornadas coinciden con paths pedidas por el servicio.
                """
                class Info:
                    def __init__(self, path, size):
                        """Crea metadatos mínimos con fecha de commit fija.

                        El tamaño y la ruta permiten probar normalización de respuesta.
                        """
                        self.path, self.size = path, size
                        self.last_commit = types.SimpleNamespace(
                            created_at=datetime(2025, 1, 1, tzinfo=timezone.utc))
                return [Info(path, 123) for path in kwargs["paths"]]

        fake.HfApi = FakeApi
        with patch.dict(sys.modules, {"huggingface_hub": fake}):
            items = self.main.list_model_files()
        self.assertEqual([item["path"] for item in items],
                         ["mobile/v1/model.onnx", "mobile/v1/model_manifest.json"])
        self.assertEqual(items[0]["size_bytes"], 123)
        with patch.object(self.main, "list_model_files", return_value=items):
            response = self.client.get("/models")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[0]["download_url"], "/download/mobile/v1/model.onnx")
        self.assertIn("updated_at", response.json()[0])

    def test_model_metadata_mobile_only(self):
        """Exige coincidencia de metadatos únicamente para recursos móviles listados.

        Comprueba tanto una ruta válida como dos variantes ausentes que deben
        terminar en 404.
        """
        items = [{"path": "mobile/v1/model.onnx", "size_bytes": 8, "updated_at": None}]
        with patch.object(self.main, "list_model_files", return_value=items):
            self.assertEqual(self.client.get("/models/mobile/v1/model.onnx").json()["size_bytes"], 8)
            self.assertEqual(self.client.get("/models/heavy/v1/best_model.pt").status_code, 404)
            self.assertEqual(self.client.get("/models/mobile/v1/missing.onnx").status_code, 404)

    def test_download_rejects_heavy_unlisted_and_traversal_before_http(self):
        """Confirma rechazo previo a red para rutas pesadas, ausentes y traversal.

        El cliente HTTP se configura para fallar si se abre una conexión,
        verificando que la validación de catálogo sucede primero.
        """
        items = [{"path": "mobile/v1/model.onnx", "size_bytes": 8, "updated_at": None}]
        with patch.object(self.main, "list_model_files", return_value=items), \
             patch.object(self.main.httpx, "AsyncClient", side_effect=AssertionError("upstream called")):
            self.assertEqual(self.client.get("/download/heavy/v1/best_model.pt").status_code, 404)
            self.assertEqual(self.client.get("/download/mobile/v1/missing.onnx").status_code, 404)
            self.assertEqual(self.client.get("/download/%2E%2E/secret.pt").status_code, 404)
            self.assertEqual(self.client.get("/download/%2e%2e%2fsecret.pt").status_code, 404)

    def _version_fixture(self):
        """Construye versiones fechadas junto con checkpoint, manifiesto y artefacto pesado.

        El fixture permite contrastar orden cronológico, selección primaria y
        exclusión del repositorio no móvil.
        """
        files = []
        for number in range(1, 8):
            stamp = f"2026-01-{number:02d}T12:00:00+00:00"
            files.append({"path": f"mobile/v{number}/model.onnx", "size_bytes": 100 + number,
                          "updated_at": stamp,
                          "download_url": f"/download/mobile/v{number}/model.onnx"})
        files.extend([
            {"path": "mobile/v7/epoch006.pt", "size_bytes": 999,
             "updated_at": "2026-01-07T14:00:00+00:00",
             "download_url": "/download/mobile/v7/epoch006.pt"},
            {"path": "mobile/v7/model_manifest.json", "size_bytes": 4,
             "updated_at": "2026-01-07T11:00:00+00:00",
             "download_url": "/download/mobile/v7/model_manifest.json"},
            {"path": "heavy/v1/best_model.pt", "size_bytes": 500,
             "updated_at": "2026-01-08T12:00:00+00:00",
             "download_url": "/download/heavy/v1/best_model.pt"},
        ])
        return files

    def test_latest_five_versions_and_primary_is_onnx_mobile(self):
        """Verifica límite de cinco versiones y prioridad del ONNX móvil como primario.

        Asegura que los checkpoints se describen pero nunca desplazan al ONNX
        principal, incluso si su tamaño/fecha aparentan mayor prioridad.
        """
        files = self._version_fixture()
        with patch.object(self.main, "list_model_files", return_value=files):
            response = self.client.get("/versions")
            latest = self.client.get("/mobile/models/latest")
        self.assertEqual([item["version"] for item in response.json()],
                         ["v7", "v6", "v5", "v4", "v3"])
        self.assertEqual(latest.status_code, 200)
        self.assertEqual(latest.json()["primary"]["path"], "mobile/v7/model.onnx")
        self.assertIn("mobile/v7/epoch006.pt",
                      [item["path"] for item in latest.json()["files"]])
        self.assertNotIn("convnext_tiny_mixup_serio", [item["version"] for item in response.json()])

    def test_download_latest_mobile_uses_latest_primary(self):
        """Comprueba que descarga latest delega el primario de versión más reciente.

        El proxy falso registra su invocación y devuelve la ruta elegida sin red.
        """
        files = self._version_fixture()
        async def fake_proxy(path, request):
            """Devuelve ruta elegida para observar la delegación sin abrir red externa.

            El cuerpo JSON expone el path resuelto y permite comprobar la llamada.
            """
            from fastapi.responses import JSONResponse
            return JSONResponse({"selected": path})
        with patch.object(self.main, "list_model_files", return_value=files), \
             patch.object(self.main, "_proxy_download", side_effect=fake_proxy) as proxy:
            response = self.client.get("/mobile/models/latest/download", headers={"Range": "bytes=0-3"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["selected"], "mobile/v7/model.onnx")
        proxy.assert_awaited_once()

    def test_latest_routes_404_without_mobile_versions(self):
        """Asegura 404 para latest cuando solo existen artefactos pesados no móviles.

        El proxy se sustituye por un error centinela para probar que no debe
        participar en una respuesta sin versión elegible.
        """
        files = [{"path": "heavy/v1/best_model.pt", "size_bytes": 20, "updated_at": None,
                  "download_url": "/download/heavy/v1/best_model.pt"}]
        with patch.object(self.main, "list_model_files", return_value=files), \
             patch.object(self.main, "_proxy_download", side_effect=AssertionError("proxy called")):
            self.assertEqual(self.client.get("/mobile/models/latest").status_code, 404)
            self.assertEqual(self.client.get("/mobile/models/latest/download").status_code, 404)


if __name__ == "__main__":
    unittest.main()
