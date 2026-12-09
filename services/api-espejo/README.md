# API espejo FastAPI

`main.py` publica salud, lista y metadatos de modelos, versiones y descargas transmitidas desde Hugging Face. El listado se mantiene en caché en memoria por proceso, por lo que cada instancia puede refrescarse en momentos distintos. Las descargas se permiten solo para artefactos que figuran en el catálogo filtrado y conservan encabezados de rango disponibles.

La implementación no incluye las rutas `/survey` ni `/subsets` del Worker. El token Hugging Face se toma de `HF_TOKEN`; configúrelo fuera del código. Las dependencias Python están en `requirements.txt`.

Prueba unitaria: `python3 -m unittest discover -s tests` ejecutado desde esta carpeta o desde la raíz apuntando a `services/api-espejo/tests`.
