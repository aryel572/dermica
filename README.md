# Dermica

Dermica es un conjunto de componentes de software para apoyar el tamizaje de carcinoma basocelular (BCC) a partir de imágenes dermatoscópicas. El repositorio contiene aplicaciones móviles, servicios de catálogo y recepción de datos, contratos compartidos y herramientas de aprendizaje automático. La interfaz presenta las predicciones como apoyo y no como diagnóstico médico.

## Componentes

- `apps/mobile-react-native/`: aplicación móvil React Native que descarga el modelo ONNX, procesa imágenes localmente, conserva historial y permite participar en validaciones.
- `apps/mobile-android/` y `apps/mobile-ios/`: elementos nativos para las plataformas móviles. Android aporta, entre otras funciones, acceso a píxeles JPEG para la inferencia.
- `services/worker/`: servicio Cloudflare Worker para exponer el catálogo y las descargas alojadas en Hugging Face, registrar encuestas y gestionar las validaciones de subconjuntos.
- `services/api-espejo/`: API FastAPI de catálogo y descarga que refleja parte del servicio de modelos; no implementa todas las rutas de Worker.
- `packages/`: contrato JSON de la API y textos localizados.
- `ml/`: preparación del conjunto de datos, entrenamiento, evaluación y exportación ONNX FP16.
- `datasets/subsets-catalogo/`: utilidad de publicación de subconjuntos en Hugging Face.
- `scripts/`: preparación del entorno, validación conjunta y carga por fases a Kaggle.
- `docs/`: arquitectura, despliegue, validación clínica y decisiones deducibles del código.

## Desarrollo y validación

La instalación reproducible de cada componente se hace con
`bash scripts/setup.sh --all` (o por componente: `--ml`, `--rn`, `--android`,
`--worker`, `--espejo`; `--dry-run` solo muestra el plan). El script crea
`~/.config/dermica/project.env` desde [`.env.example`](.env.example) si no
existe —nunca lo sobrescribe—; completa ahí tus credenciales y cárgalo con
`set -a; source ~/.config/dermica/project.env; set +a`. Dependencias del
entorno ML: se instalan con el `environment.yml` de `ml/` (Miniconda, entorno
`dermica-ml`), que el propio `setup.sh --ml` crea e instala.

Las comprobaciones previstas por el proyecto, todas juntas, son:

```sh
bash scripts/verificar-todo.sh   # RN (jest + tsc), Worker, espejo FastAPI, Android (gradle test) y ML
```

o por componente:

```sh
cd apps/mobile-react-native && npm test && npx tsc --noEmit
cd ../../services/worker && node --test tests/test_cloudflare_worker.mjs
cd ../api-espejo && python3 -m unittest discover -s tests
cd ../../apps/mobile-android && ./gradlew test
cd ../../ml && python3 -m unittest discover -s tests   # con el entorno dermica-ml activado
```

Las llamadas a Kaggle y a Colab son externas y no forman parte de una validación local segura. No se deben utilizar credenciales reales en pruebas. Para configuración privada, el proceso de entrenamiento lee variables de entorno; no añada tokens al repositorio ni los imprima.

## Límites observables

El modelo clasifica según sus clases y umbrales registrados en sus artefactos. El código no demuestra por sí mismo validez clínica, autorización regulatoria ni generalización a población o equipos distintos de los usados para preparar los datos. La validación de subconjuntos requiere que exista un conjunto oficial de etiquetas accesible al Worker. El API-espejo expone la parte de catálogo/descarga y no sustituye al Worker en encuestas y validaciones.
