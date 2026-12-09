# Conjuntos de datos y catálogo

El conjunto de entrenamiento vigente es [Basal Cell Carcinoma Dermoscopy Dataset en Kaggle](https://www.kaggle.com/datasets/aryel572/basal-cell-carcinoma-dermoscopy-dataset), versión 4 consultada el 9 de diciembre de 2026. Incluye 25.975 imágenes de entrenamiento y 6.601 de validación; su `metadata.csv` contiene solo `train` y `val`. El pipeline ML fija el SHA-256 de ese metadato para impedir que una descarga de otra versión cambie silenciosamente el conjunto auditado.

Los 60 subconjuntos de participación y sus etiquetas oficiales viven en el repositorio privado [aryel572/dermica-subconjuntos en Hugging Face](https://huggingface.co/datasets/aryel572/dermica-subconjuntos). No forman parte del Kaggle vigente ni del pipeline ML; el Worker conserva el acceso a las etiquetas oficiales. Consulte `docs/validacion-clinica.md` antes de interpretar métricas.
