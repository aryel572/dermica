# Dermica

Dermica es un conjunto de componentes de software para apoyar el tamizaje de carcinoma basocelular (BCC) a partir de imágenes dermatoscópicas. El repositorio contiene una aplicación Android nativa, servicios de catálogo y recepción de datos, contratos compartidos, conjuntos de datos y herramientas de aprendizaje automático. La interfaz presenta las predicciones como apoyo y no como diagnóstico médico.

## Componentes

- `apps/mobile-android/`: aplicación Android Kotlin con interfaz Compose, descarga y ejecución local ONNX, historial y participación en validaciones.
- `services/worker/`: servicio Cloudflare Worker para exponer el catálogo y las descargas alojadas en Hugging Face, registrar encuestas y gestionar las validaciones de subconjuntos.
- `packages/`: contrato JSON de la API y textos localizados.
- `ml/`: preparación del conjunto de datos, entrenamiento, evaluación y exportación ONNX FP16.
- `datasets/subsets-catalogo/`: utilidad de publicación de subconjuntos en Hugging Face.
- `scripts/`: preparación del entorno, validación conjunta y carga por fases a Kaggle.
- `docs/`: arquitectura, despliegue, validación clínica y decisiones deducibles del código.

## Desarrollo y validación

La instalación reproducible de cada componente se hace con
`bash scripts/setup.sh --all` (o por componente: `--ml`, `--android`,
`--worker`; `--dry-run` solo muestra el plan). El script crea
`~/.config/dermica/project.env` desde [`.env.example`](.env.example) si no
existe —nunca lo sobrescribe—; completa ahí tus credenciales y cárgalo con
`set -a; source ~/.config/dermica/project.env; set +a`. Dependencias del
entorno ML: se instalan con el `environment.yml` de `ml/` (Miniconda, entorno
`dermica-ml`), que el propio `setup.sh --ml` crea e instala.

Las comprobaciones previstas por el proyecto, todas juntas, son:

```sh
bash scripts/verificar-todo.sh   # uploader, Worker/SQLite, Android y ML
```

o por componente:

```sh
(cd datasets/subsets-catalogo && python3 -m unittest discover -s tests)
(cd services/worker && node --test tests/test_cloudflare_worker.mjs)
python3 services/worker/scripts/verify_d1_migration.py
(cd apps/mobile-android && ./gradlew test)
conda run -n dermica-ml python -m pytest -q ml/tests
```

Las llamadas a Kaggle y a Colab son externas y no forman parte de una validación local segura. No se deben utilizar credenciales reales en pruebas. Para configuración privada, el proceso de entrenamiento lee variables de entorno; no añada tokens al repositorio ni los imprima.

## Límites observables

El modelo clasifica por la probabilidad más alta entre `BCC` y `No_BCC`. El código no demuestra por sí mismo validez clínica, autorización regulatoria ni generalización a población o equipos distintos de los usados para preparar los datos. La validación de subconjuntos requiere que el Worker acceda a las etiquetas oficiales privadas.
