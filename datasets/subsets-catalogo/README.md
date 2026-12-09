# Publicación del catálogo de subconjuntos

`subir_a_hf.py` implementa la preparación/carga del catálogo de subconjuntos en Hugging Face. El Worker consulta el repositorio configurado para ofrecer imágenes y manifiestos. La carga requiere credenciales y acceso al repositorio externo; el código debe ejecutarse solo con variables/credenciales suministradas de forma segura.

Los archivos `validacion.json` representan estado o metadatos remotos según el flujo de publicación; no se deben confundir con las etiquetas oficiales privadas usadas por el Worker.
