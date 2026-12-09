# Scripts auxiliares

`setup.sh` prepara dependencias/entorno según sus pasos declarados, `verificar-todo.sh` centraliza comprobaciones locales y `kaggle-subir-fases.py` orquesta una carga por fases a Kaggle. Los scripts que invocan servicios externos pueden modificar recursos remotos; revise el contenido y configure credenciales antes de ejecutarlos. Las pruebas automáticas no deben invocar Kaggle ni Colab reales.
