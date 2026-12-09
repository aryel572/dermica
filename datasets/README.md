# Conjuntos de datos y catálogo

La carpeta contiene recursos asociados a Kaggle y utilidades para catalogar/publicar subconjuntos. `subsets-catalogo/` prepara la carga de subconjuntos etiquetados a Hugging Face; `kaggle-notebook/` conserva notebook y metadatos de Kaggle. Los datos originales y sus licencias/manifiestos aparecen bajo `ml/data/raw/kaggle/`.

Los subconjuntos de validación deben mantenerse separados de los datos de entrenamiento y no se deben usar como sustituto de una cohorte clínica independiente. Consulte `docs/validacion-clinica.md` antes de interpretar métricas.
