# Servicios

La carpeta agrupa el Worker activo y un espejo FastAPI. Ambos exponen funciones de catálogo y descarga de modelos alojados en Hugging Face. El Worker también contiene rutas para la encuesta SUS y validaciones de subconjuntos con persistencia en D1 y actualización best-effort del repositorio de datos.

`worker/` es la implementación con soporte de encuesta/validación. `api-espejo/` ofrece una API menor, orientada a catálogo y descarga; no debe considerarse funcionalmente intercambiable sin revisar rutas.
