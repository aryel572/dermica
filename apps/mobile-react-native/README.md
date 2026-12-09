# Aplicación móvil React Native

Esta aplicación gestiona consentimiento, navegación, inferencia con el modelo ONNX, historial local, catálogo de subconjuntos y encuesta SUS. La selección de imagen se realiza en el dispositivo; el código envía respuestas de encuesta y selecciones de validación al Worker, no imágenes individuales para inferencia.

## Flujo principal

1. Se comprueba la versión de consentimiento guardada. Sin aceptación vigente, se muestra la pantalla de consentimiento.
2. Al aceptar, se carga historial/modelo instalado. El usuario puede descargar el modelo desde Configuración.
3. Una imagen elegida en galería se prepara para el ejecutor ONNX; una predicción válida se conserva en historial y abre el resultado.
4. La validación recorre imágenes del catálogo remoto, recoge el juicio del profesional y transmite únicamente las selecciones nombradas al Worker.
5. La encuesta SUS puede guardarse localmente para reintento cuando el envío falla.

## Código y pruebas

`App.tsx` conecta el estado global y las rutas. `src/core/` contiene lógica determinista de métricas y planificación; `src/data/` implementa persistencia y comunicaciones; `src/ml/` adapta imágenes y ejecuta inferencia. `__tests__/` cubre pantallas y utilidades.

```sh
npm test
npx tsc --noEmit
```

Las dependencias y scripts están declarados en `package.json`. El código depende de módulos nativos para la lectura/reescalado de imágenes y ejecución ONNX; una prueba de JavaScript no sustituye una compilación o ejecución en dispositivo.
