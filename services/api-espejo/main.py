"""API FastAPI espejo del catálogo Hugging Face y descarga transmitida de modelos móviles.

El módulo mantiene una caché de metadatos por proceso y no contiene las rutas de
encuestas o validación profesional implementadas por el Worker.
"""
import asyncio
import html
import os
import re
import time
from datetime import datetime, timezone
from pathlib import PurePosixPath
from urllib.parse import quote

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse

HF_REPO_ID = os.getenv("HF_REPO_ID", "aryel572/repo-models")
HF_TOKEN = os.getenv("HF_TOKEN", "")
HF_BRANCH = os.getenv("HF_BRANCH", "main")
HF_MOBILE_PREFIX = os.getenv("HF_MOBILE_PREFIX", "mobile").strip("/") or "mobile"
DOWNLOADABLE = {".onnx", ".json"}
PRIMARY_PRIORITY = {".onnx": 1}
CHECKPOINT_RE = re.compile(r"^epoch\d+\.pt$", re.IGNORECASE)
CACHE_TTL_SECONDS = 300
_started_at = time.monotonic()
_models_cache = {"at": 0.0, "items": []}

app = FastAPI(title="Dermica Models API")
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["GET"], allow_headers=["*"],
)


def _value(obj, name, default=None):
    """Lee un campo tanto de un objeto tipo diccionario como de un objeto normal.

    Devuelve ``default`` cuando el atributo/clave falta. Esta adaptación permite
    consumir las distintas formas de metadatos de la biblioteca remota sin
    imponer una representación concreta.
    """
    return obj.get(name, default) if isinstance(obj, dict) else getattr(obj, name, default)


def _updated_at(info):
    """Busca una fecha de modificación en los metadatos y la serializa si procede.

    Recorre nombres alternativos actuales y de commit; si el objeto expone
    ``isoformat`` utiliza ese formato. Cuando no hay fecha devuelve None o el
    valor original, que posteriormente puede resultar no ordenable si no es
    una cadena de fecha válida.
    """
    commit = _value(info, "last_commit") or _value(info, "lastCommit")
    value = (_value(info, "last_modified") or _value(info, "lastModified")
             or _value(commit, "created_at") or _value(commit, "createdAt")
             or _value(commit, "date"))
    return value.isoformat() if hasattr(value, "isoformat") else value


def list_model_files():
    """Consulta Hugging Face y forma metadatos ligeros de artefactos móviles.

    Filtra archivos bajo el prefijo configurado a extensiones ONNX/JSON,
    descarta `.gitattributes` y procura obtener tamaño/fecha mediante endpoints
    de detalle, con alternativa de recorrido de árbol. Si ambas consultas de
    detalle fallan, conserva rutas sin metadatos en vez de perder el catálogo.
    La importación de HfApi es diferida; errores de listado principal se
    propagan al llamador.
    """
    from huggingface_hub import HfApi

    api = HfApi(token=HF_TOKEN or None)
    names = api.list_repo_files(repo_id=HF_REPO_ID, repo_type="model", revision=HF_BRANCH)
    names = sorted(name for name in names
                   if (name == HF_MOBILE_PREFIX or name.startswith(HF_MOBILE_PREFIX + "/"))
                   and PurePosixPath(name).suffix.lower() in DOWNLOADABLE
                   and PurePosixPath(name).name != ".gitattributes")
    metadata = {}
    get_info = getattr(api, "get_paths_info", None)
    if callable(get_info) and names:
        try:
            metadata = {str(_value(info, "path")): info for info in
                        get_info(repo_id=HF_REPO_ID, paths=names, repo_type="model",
                                 revision=HF_BRANCH, expand=True)}
        except Exception:
            tree = getattr(api, "list_repo_tree", None)
            if callable(tree):
                try:
                    metadata = {str(_value(info, "path")): info for info in
                                tree(repo_id=HF_REPO_ID, recursive=True, expand=True,
                                     repo_type="model", revision=HF_BRANCH)}
                except Exception:
                    metadata = {}
    result = []
    for name in names:
        info = metadata.get(name)
        result.append({
            "path": name,
            "size_bytes": _value(info, "size"),
            "updated_at": _updated_at(info),
        })
    return result


def _date_key(value):
    """Convierte una fecha ISO parseable a segundos epoch en UTC o devuelve None.

    Acepta sufijo Z y fechas sin zona (interpretadas como UTC); fechas
    malformadas, desbordamientos y tipos incompatibles no interrumpen el
    ordenamiento del catálogo.
    """
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except (TypeError, ValueError, OverflowError):
        return None


def build_versions(files, limit=5):
    """Agrupa ficheros y escoge el ONNX primario de cada versión.

    Deriva la versión del primer directorio bajo el prefijo móvil, descarta
    grupos sin ONNX utilizable, excluye checkpoints epoch*.pt de la selección
    primaria y desempata por tamaño, fecha y ruta. Mantiene todos los ficheros
    de la versión en la lista descriptiva, ordena versiones por fecha/nombre y
    devuelve como máximo ``limit`` elementos.
    """
    groups = {}
    for item in files:
        path = item["path"]
        rel = path[len(HF_MOBILE_PREFIX) + 1:] if path.startswith(HF_MOBILE_PREFIX + "/") else path
        parts = PurePosixPath(rel).parts
        version = parts[0] if len(parts) > 1 else "root"
        groups.setdefault(version, []).append(item)
    versions = []
    for version, entries in groups.items():
        artifacts = [
            item for item in entries
            if PurePosixPath(item["path"]).suffix.lower() in PRIMARY_PRIORITY
            and not CHECKPOINT_RE.fullmatch(PurePosixPath(item["path"]).name)
        ]
        if not artifacts:
            continue
        primary = max(
            artifacts,
            key=lambda item: (
                PRIMARY_PRIORITY[PurePosixPath(item["path"]).suffix.lower()],
                item.get("size_bytes") if item.get("size_bytes") is not None else -1,
                _date_key(item.get("updated_at")) or 0,
                item["path"],
            ),
        )
        updated_values = [_date_key(item.get("updated_at")) for item in entries]
        latest_date = max((v for v in updated_values if v is not None), default=None)
        updated_at = max(
            (item.get("updated_at") for item in entries if _date_key(item.get("updated_at")) is not None),
            key=_date_key, default=None,
        )
        versions.append({
            "version": version,
            "updated_at": updated_at,
            "_sort_date": latest_date,
            "files": [{key: item.get(key) for key in ("path", "size_bytes", "download_url")}
                      for item in sorted(entries, key=lambda item: item["path"])],
            "primary": {key: primary.get(key) for key in ("path", "size_bytes", "download_url")},
        })
    versions.sort(key=lambda item: (item["_sort_date"] is not None,
                                    item["_sort_date"] or item["version"],
                                    item["version"]), reverse=True)
    for item in versions:
        item.pop("_sort_date")
    return versions[:limit]


async def get_model_files():
    """Lee la caché local o la renueva al vencer su TTL y añade rutas de descarga.

    La consulta bloqueante a Hugging Face se desplaza a un hilo. La caché vive
    en memoria de proceso y no coordina distintas réplicas; cada llamada devuelve
    una lista nueva enriquecida con URL relativa.
    """
    now = time.monotonic()
    if now - _models_cache["at"] >= CACHE_TTL_SECONDS:
        items = await asyncio.to_thread(list_model_files)
        _models_cache.update(at=now, items=items)
    return [
        {**item, "download_url": "/download/" + quote(item["path"], safe="/")}
        for item in _models_cache["items"]
    ]


def _listed_path(path, models):
    """Rechaza traversal y exige coincidencia literal con el catálogo filtrado.

    No admite ruta absoluta, barras invertidas, componentes vacíos, `.` o `..`,
    rutas fuera del prefijo móvil ni artefactos no enumerados.
    """
    if not path or path.startswith("/") or "\\" in path:
        return False
    if not (path == HF_MOBILE_PREFIX or path.startswith(HF_MOBILE_PREFIX + "/")):
        return False
    parts = path.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return False
    return any(item["path"] == path for item in models)


@app.get("/health")
async def health():
    """Devuelve estado básico del proceso sin consultar servicios externos."""
    return {"status": "ok", "service": "dermica-mobile-models", "repo": HF_REPO_ID,
            "mobile_prefix": HF_MOBILE_PREFIX,
            "uptime_s": int(time.monotonic() - _started_at)}


@app.get("/models")
async def models():
    """Expone los metadatos actuales del catálogo móvil."""
    return await get_model_files()


@app.get("/models/{path:path}")
async def model_metadata(path: str):
    """Devuelve metadatos exactos de un recurso o responde 404 si no está listado."""
    for item in await get_model_files():
        if item["path"] == path:
            return item
    raise HTTPException(status_code=404, detail="model not found")


@app.get("/versions")
async def versions():
    """Presenta las versiones agrupadas a partir del catálogo en caché."""
    return build_versions(await get_model_files())


@app.get("/versions/latest")
@app.get("/mobile/models/latest")
async def latest_version():
    """Devuelve la versión ordenada como más reciente o un 404 si no hay ONNX."""
    available = build_versions(await get_model_files())
    if not available:
        raise HTTPException(status_code=404, detail="no model versions found")
    return available[0]


async def _proxy_download(path: str, request: Request):
    """Transmite un artefacto listado y cierra recursos upstream al finalizar.

    Aplica validación de ruta antes de abrir conexión, propaga Range y token si
    existen, y libera respuesta/cliente tanto en error como al terminar el
    generador. El contenido se transmite en bruto. El endpoint actual crea GET
    upstream; no reenvía todos los encabezados posibles del cliente.
    """
    models_list = await get_model_files()
    if not _listed_path(path, models_list):
        raise HTTPException(status_code=404, detail="model not found")
    safe_path = quote(path, safe="/")
    url = f"https://huggingface.co/{quote(HF_REPO_ID, safe='/')}/resolve/{quote(HF_BRANCH, safe='')}/{safe_path}"
    headers = {}
    if request.headers.get("range"):
        headers["Range"] = request.headers["range"]
    if HF_TOKEN:
        headers["Authorization"] = f"Bearer {HF_TOKEN}"
    client = None
    try:
        client = httpx.AsyncClient(follow_redirects=True, timeout=None)
        upstream = await client.send(client.build_request("GET", url, headers=headers), stream=True)
        if upstream.status_code >= 400:
            await upstream.aclose()
            await client.aclose()
            return JSONResponse(status_code=502, content={"detail": "upstream download failed"})
    except httpx.HTTPError:
        if client is not None:
            await client.aclose()
        return JSONResponse(status_code=502, content={"detail": "upstream download failed"})

    response_headers = {}
    content_type = upstream.headers.get("content-type")
    content_length = upstream.headers.get("content-length")
    if content_type:
        response_headers["Content-Type"] = content_type
    if content_length:
        response_headers["Content-Length"] = content_length
    for header in ("Content-Range", "Accept-Ranges", "Content-Encoding"):
        if upstream.headers.get(header):
            response_headers[header] = upstream.headers[header]
    basename = re.sub(r'[\r\n"\\]', "_", PurePosixPath(path).name)
    response_headers["Content-Disposition"] = f'attachment; filename="{basename}"'

    async def stream_body():
        try:
            async for chunk in upstream.aiter_raw():
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(stream_body(), status_code=upstream.status_code,
                             headers=response_headers)


@app.get("/download/latest")
@app.get("/mobile/models/latest/download")
async def download_latest(request: Request):
    """Resuelve el artefacto primario de la versión más reciente y lo transmite."""
    available = build_versions(await get_model_files())
    if not available:
        raise HTTPException(status_code=404, detail="no model versions found")
    return await _proxy_download(available[0]["primary"]["path"], request)


@app.get("/download/{path:path}")
async def download(path: str, request: Request):
    """Delegación de la ruta de descarga para un artefacto solicitado."""
    return await _proxy_download(path, request)


@app.get("/", response_class=HTMLResponse)
async def index():
    """Genera una página HTML de enlaces escapados al catálogo disponible."""
    items = await get_model_files()
    links = "".join(
        f'<li><a href="{html.escape(item["download_url"], quote=True)}">'
        f'{html.escape(item["path"])}</a></li>' for item in items
    )
    return HTMLResponse("<!doctype html><html><head><title>Dérmica Models</title></head>"
                        "<body><h1>Dérmica Mobile Models</h1><p><a href='/mobile/models/latest'>Latest version</a> "
                        "| <a href='/mobile/models/latest/download'>Download latest</a></p><ul>" + links +
                        "</ul></body></html>")
