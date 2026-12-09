









const DEFAULT_MOBILE_PREFIX = "mobile";
const DOWNLOADABLE = new Set([".onnx", ".json"]);
const PRIMARY_PRIORITY = { ".onnx": 1 };
const CHECKPOINT_RE = /^epoch\d+\.pt$/i;
const TREE_CACHE_TTL = 300;
const TREE_PAGE_LIMIT = 1000;
const TREE_MAX_PAGES = 20;
const startedAt = performance.now();

/**
 * Obtiene y normaliza el prefijo remoto bajo el que el Worker busca modelos móviles.
 * Acepta la configuración `HF_MOBILE_PREFIX`, elimina barras iniciales/finales
 * y usa `mobile` cuando el valor está vacío o no se proporciona. El prefijo así
 * calculado se reutiliza para restringir catálogo, versiones y descargas.
 */
function mobilePrefix(env = {}) {

  const raw = String(env.HF_MOBILE_PREFIX || DEFAULT_MOBILE_PREFIX).replace(/^\/+|\/+$/g, "");
  return raw || DEFAULT_MOBILE_PREFIX;
}

/**
 * Comprueba si una ruta corresponde exactamente al prefijo o a un descendiente.
 * No normaliza la entrada: distingue prefijos con componentes, por lo que
 * `mobile-old/x` no se confunde con `mobile/x`. Devuelve falso para valores que
 * no son cadenas.
 */
function isMobilePath(path, prefix = DEFAULT_MOBILE_PREFIX) {
  return typeof path === "string" && (path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * Deriva la versión a partir del primer directorio bajo el prefijo móvil.
 * Los artefactos ubicados directamente en la raíz se agrupan como `root`.
 * Acepta rutas fuera del prefijo sin rechazarlas, tomando la ruta recibida
 * como relativa; el filtrado de seguridad se realiza por separado.
 */
export function versionOf(path, prefix = DEFAULT_MOBILE_PREFIX) {

  const rel = isMobilePath(path, prefix) ? path.slice(prefix.length + 1) : path;
  const parts = rel.split("/").filter(Boolean);
  return parts.length > 1 ? parts[0] : "root";
}

/**
 * Extrae la extensión final en minúsculas, o una cadena vacía si no hay punto.
 * Se usa para filtrar los formatos descargables y priorizar artefactos. No
 * interpreta puntos que pertenezcan a directorios, pues busca en la ruta entera.
 */
function extOf(path) {
  const i = path.lastIndexOf(".");
  return i >= 0 ? path.slice(i).toLowerCase() : "";
}

/**
 * Devuelve el último componente de una ruta separada por barras.
 * Si la ruta termina en barra, el resultado vacío se sustituye por la propia
 * entrada; se usa tanto para nombres de archivo como para excluir checkpoints.
 */
function baseName(path) {
  return path.split("/").pop() || path;
}

/**
 * Codifica cada componente de una ruta conservando sus separadores.
 * La codificación independiente evita que caracteres reservados de un nombre
 * alteren la estructura de la URL, sin convertir las barras de directorio en
 * parte del nombre de un único segmento.
 */
function encodePath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

/**
 * Decodifica una ruta recibida y conserva literalmente la entrada malformada.
 * Esta tolerancia permite que la validación posterior responda con un error de
 * recurso no encontrado en lugar de interrumpir la petición por una secuencia
 * porcentual inválida.
 */
function decodePath(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Construye una respuesta JSON con CORS abierto y estado configurable.
 * Serializa el valor recibido y fija `Content-Type`; cualquier fallo de
 * serialización se propaga al controlador envolvente.
 */
function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}

/**
 * Genera una respuesta de versión más reciente con caché breve solo al éxito.
 * Los errores conservan la política de la respuesta JSON base sin el encabezado
 * de caché añadido.
 */
function latestResponse(data, status = 200) {
  const response = jsonResponse(data, status);
  if (status === 200) response.headers.set("Cache-Control", "public, max-age=60");
  return response;
}

/**
 * Convierte una fecha parseable a milisegundos y representa valores inválidos con null.
 * Permite ordenar versiones con fechas heterogéneas; los valores vacíos y los
 * textos no reconocidos no reciben una fecha artificial.
 */
function dateKey(value) {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

/**
 * Compara lexicográficamente dos tuplas del mismo orden de prioridad.
 * Devuelve -1, 0 o 1 al primer componente distinto; si todos coinciden,
 * devuelve cero. La función no comprueba longitudes ni tipos comparables,
 * que deben mantenerse consistentes por quien construye las claves.
 */
function compareTuples(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

/**
 * Valida que una ruta segura aparezca literalmente en el catálogo permitido.
 * Rechaza ruta vacía/absoluta, barras invertidas, segmentos vacíos, punto y
 * punto-parent, exige el prefijo móvil y una coincidencia exacta. Así, una ruta
 * codificada o una variante no enumerada no habilita descargas arbitrarias.
 */
export function isListedPath(path, files, prefix = DEFAULT_MOBILE_PREFIX) {

  if (!path || path.startsWith("/") || path.includes("\\")) return false;
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;


  if (!isMobilePath(path, prefix)) return false;
  return files.some((item) => item.path === path);
}

/**
 * Agrupa artefactos por versión y selecciona un ONNX primario determinista.
 * Solo considera rutas dentro del prefijo y archivos con extensión de prioridad;
 * excluye checkpoints epoch*.pt, lista los ficheros ordenados por ruta y ordena
 * versiones por fecha disponible, nombre y desempate estable. Devuelve como
 * máximo `limit` grupos; versiones sin artefacto primario no aparecen.
 */
export function buildVersions(files, limit = 5, prefix = DEFAULT_MOBILE_PREFIX) {

  const groups = new Map();
  for (const item of files) {
    if (!isMobilePath(item.path, prefix)) continue;
    const version = versionOf(item.path, prefix);
    if (!groups.has(version)) groups.set(version, []);
    groups.get(version).push(item);
  }

  const versions = [];
  for (const [version, entries] of groups) {
    const artifacts = entries.filter(
      (item) =>
        PRIMARY_PRIORITY[extOf(item.path)] !== undefined &&
        !CHECKPOINT_RE.test(baseName(item.path)),
    );
    if (!artifacts.length) continue;

    const primaryKey = (item) => [
      PRIMARY_PRIORITY[extOf(item.path)] || 0,
      item.size_bytes ?? -1,
      dateKey(item.updated_at) ?? 0,
      item.path,
    ];
    const primary = artifacts.reduce((best, item) =>
      compareTuples(primaryKey(item), primaryKey(best)) > 0 ? item : best,
    );

    const dates = entries.map((item) => dateKey(item.updated_at)).filter((v) => v !== null);
    const latestDate = dates.length ? Math.max(...dates) : null;
    const dated = entries.filter((item) => dateKey(item.updated_at) !== null);
    const updatedAt = dated.length
      ? dated.reduce((best, item) =>
          dateKey(item.updated_at) > dateKey(best.updated_at) ? item : best,
        ).updated_at
      : null;

    const pick = (item) => ({
      path: item.path,
      size_bytes: item.size_bytes ?? null,
      download_url: item.download_url,
    });
    versions.push({
      version,
      updated_at: updatedAt,
      _sort: [
        latestDate !== null ? 1 : 0,
        latestDate !== null ? latestDate : version,
        version,
      ],
      files: [...entries].sort((a, b) => a.path.localeCompare(b.path)).map(pick),
      primary: pick(primary),
    });
  }

  versions.sort((a, b) => compareTuples(b._sort, a._sort));
  for (const item of versions) delete item._sort;
  return versions.slice(0, limit);
}

/**
 * Obtiene el identificador del repositorio de modelos o el valor operativo predeterminado.
 * No valida la sintaxis del repositorio; el valor se codifica al construir las
 * URLs de Hugging Face.
 */
function repoOf(env) {
  return env.HF_REPO_ID || "aryel572/repo-models";
}

/**
 * Selecciona la rama de modelos configurada y, si falta, usa `main`.
 * La rama se trata como segmento URL codificable y no como ruta arbitraria.
 */
function branchOf(env) {
  return env.HF_BRANCH || "main";
}

/**
 * Obtiene el repositorio de conjuntos de datos de subconjuntos o su valor por defecto.
 * La función centraliza el destino usado tanto para enumerar como descargar.
 */
function subsetsRepoOf(env) {
  return env.HF_SUBSETS_REPO_ID || "aryel572/dermica-subconjuntos";
}

/**
 * Elige primero el token específico de subconjuntos y luego el token general.
 * Devuelve un valor falsy si ambos faltan; los llamadores omiten entonces la
 * cabecera Authorization y dependen de que el recurso sea público.
 */
function subsetsTokenOf(env) {
  return env.HF_SUBSETS_TOKEN || env.HF_TOKEN;
}

/**
 * Descarga todas las páginas de un endpoint `tree` de Hugging Face.
 * Sigue el enlace `rel=next`, comprueba que permanezca en el mismo host y ruta,
 * y limita el número de páginas para evitar bucles o catálogos sin límite.
 */
export function nextTreePageUrl(linkHeader, currentUrl, baseUrl = currentUrl) {
  const match = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(linkHeader || "");
  if (!match) return null;
  const current = new URL(currentUrl);
  const base = new URL(baseUrl);
  const next = new URL(match[1], current);
  if (next.origin !== base.origin || next.pathname !== base.pathname) {
    throw new Error("Invalid Hugging Face tree pagination target");
  }
  return next.href;
}

export async function fetchTreePages(url, headers, label, fetchImpl = fetch) {
  const base = new URL(url);
  let next = base.href;
  const seen = new Set();
  const items = [];
  for (let page = 0; next && page < TREE_MAX_PAGES; page++) {
    const current = new URL(next);
    if (current.origin !== base.origin || current.pathname !== base.pathname || seen.has(current.href)) {
      throw new Error(`Invalid ${label} tree pagination link`);
    }
    seen.add(current.href);
    const response = await fetchImpl(current.href, { headers });
    if (!response.ok) throw new Error(`HF ${label} tree ${response.status}`);
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error(`Invalid HF ${label} tree response`);
    items.push(...entries);
    const candidate = nextTreePageUrl(response.headers.get("Link"), current.href, base.href);
    if (candidate && seen.has(candidate)) throw new Error(`HF ${label} tree pagination loop`);
    next = candidate;
  }
  if (next) throw new Error(`HF ${label} tree exceeded ${TREE_MAX_PAGES} pages`);
  return items;
}

const SUBSET_GROUPS = ["EXPERIMENTAL", "CONTROL"];
const SQL_SUBSET_ROW = "SELECT group_name, subset_id, tp, tn, fp, fn, ta, nfs, peo, validated_at FROM subset_validations WHERE subset_id = ? AND group_name IN (?, 'LEGACY') ORDER BY CASE WHEN group_name = ? THEN 0 ELSE 1 END LIMIT 1";
const SQL_SUBSET_ROWS = "SELECT group_name, subset_id, tp, tn, fp, fn, ta, nfs, peo, validated_at FROM subset_validations";
const SQL_SUBSET_INSERT = "INSERT INTO subset_validations (group_name,subset_id,tp,tn,fp,fn,ta,nfs,peo,validated_at,app_version,consent_version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)";

/**
 * Normaliza un grupo de subconjuntos a mayúsculas y lo valida contra los dos
 * grupos admitidos. Devuelve null para cualquier otro valor.
 */
function normalizedGroup(value) {
  const group = String(value || "").toUpperCase();
  return SUBSET_GROUPS.includes(group) ? group : null;
}

/**
 * Extrae el grupo de una ruta `subsets/<GRUPO>/<id>/<archivo>` y el id del
 * subconjunto; ambas rutas son relativas al espacio de nombres `subsets`.
 */
function groupOfPath(path) { return path.split("/")[1]; }
function idOfPath(path) { return path.split("/")[2]; }

/**
 * Recupera el árbol remoto y conserva solo imágenes JPG y manifiestos permitidos
 * dentro de los grupos EXPERIMENTAL/CONTROL. Usa la Cache API (60 s) para no
 * volver a descargar y parsear el árbol en cada petición, añade autorización
 * opcional, falla ante respuestas HTTP no exitosas y, si se indica `group`,
 * limita el resultado a ese grupo. Un repositorio sin archivos coincidentes
 * produce una lista vacía.
 */
async function subsetTree(env, group, ctx) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(`https://dermica-cache.local/hf-subsets-tree/${encodePath(subsetsRepoOf(env))}/${encodeURIComponent(env.HF_SUBSETS_BRANCH || "main")}`);
  let files = null;
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) files = await hit.json();
  }
  if (files === null) {
    const headers = {};
    if (subsetsTokenOf(env)) headers.Authorization = `Bearer ${subsetsTokenOf(env)}`;
    const url = `https://huggingface.co/api/datasets/${encodePath(subsetsRepoOf(env))}/tree/${encodeURIComponent(env.HF_SUBSETS_BRANCH || "main")}/subsets?recursive=true&limit=${TREE_PAGE_LIMIT}`;
    files = (await fetchTreePages(url, headers, "subsets")).filter((x) => x.type === "file" &&
      /^subsets\/(EXPERIMENTAL|CONTROL)\/subset_\d{3}\/(?:[^/]+\.jpg|validacion\.json)$/i.test(x.path));
    if (cache) {
      const stored = new Response(JSON.stringify(files), { headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" } });
      if (ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, stored));
      else await cache.put(cacheKey, stored);
    }
  }
  return group ? files.filter((x) => groupOfPath(x.path).toUpperCase() === group) : files;
}

/**
 * Construye el catálogo de subconjuntos de un grupo (o de ambos si se omite),
 * derivando el estado de D1 y reconciliando con el `validacion.json` del grupo
 * cuando no hay fila. Cada elemento incluye su grupo y sus métricas si ya fue
 * validado; los subconjuntos sin imágenes no aparecen.
 */
async function subsetCatalog(env, group, ctx) {
  const tree = await subsetTree(env, group, ctx);
  const rows = env.SURVEY_DB ? await subsetRows(env.SURVEY_DB) : new Map();
  const byKey = new Map();
  for (const item of tree) {
    const key = `${groupOfPath(item.path)}/${idOfPath(item.path)}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(item);
  }
  const out = [];
  for (const [key, items] of [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [groupName, id] = key.split("/");
    const images = items.filter((x) => x.path.endsWith(".jpg"));
    if (!images.length) continue;
    let row = rows.get(`${groupName}/${id}`) || rows.get(`LEGACY/${id}`) || null;
    if (!row) {
      const marker = items.find((x) => x.path.endsWith("validacion.json"));
      if (marker) {
        try {
          const saved = await subsetJson(env, marker.path);
          if (saved?.metrics) row = { subset_id: id, ...saved.metrics, validated_at: saved.validatedAt };
        } catch {  }
      }
    }
    out.push({ id, group: groupName, imageCount: images.length, status: row ? "VALIDATED" : "AVAILABLE",
      ...(row ? { metrics: subsetMetrics(row), validatedAt: row.validated_at } : {}) });
  }
  return out;
}

/**
 * Lee de D1 la única fila de validación correspondiente a brazo e identificador.
 * La consulta parametrizada evita interpolar valores como SQL y devuelve null
 * si no hay registro.
 */
function subsetRow(db, group, id) {
  return db.prepare(SQL_SUBSET_ROW).bind(id, group, group).first();
}

/**
 * Carga en una sola consulta todas las validaciones registradas y las indexa
 * por clave compuesta de grupo e identificador. Evita una consulta a D1 por
 * cada subconjunto al construir el catálogo (30 por grupo, 60 en total), manteniendo el
 * mismo formato de fila que `subsetRow`.
 */
async function subsetRows(db) {
  const result = await db.prepare(SQL_SUBSET_ROWS).all();
  return new Map((result?.results || []).map((row) => [`${row.group_name}/${row.subset_id}`, row]));
}

/**
 * Proyecta una fila almacenada a los conteos y métricas que expone la API.
 * Omite datos administrativos como fecha y versiones para conservar una
 * respuesta pública compacta.
 */
function subsetMetrics(row) {
  return { tp: row.tp, tn: row.tn, fp: row.fp, fn: row.fn, ta: row.ta, nfs: row.nfs, peo: row.peo };
}

/**
 * Descarga y decodifica como JSON un archivo del dataset remoto de subconjuntos.
 * Usa token opcional, codifica cada parte de la ruta y sigue redirecciones.
 * Una respuesta HTTP fallida genera un error que el llamador decide gestionar.
 */
async function subsetJson(env, path) {
  const headers = {};
  if (subsetsTokenOf(env)) headers.Authorization = `Bearer ${subsetsTokenOf(env)}`;
  const url = `https://huggingface.co/datasets/${encodePath(subsetsRepoOf(env))}/resolve/${encodeURIComponent(env.HF_SUBSETS_BRANCH || "main")}/${encodePath(path)}`;
  const res = await fetch(url, { headers, redirect: "follow" });
  if (!res.ok) throw new Error(`HF subsets file ${res.status}`);
  return res.json();
}

/**
 * Hash FNV-1a de 32 bits en hexadecimal, usado como ETag opaco y barato de
 * comparar. No es un hash criptográfico: solo detecta cambios del cuerpo para
 * permitir respuestas 304 sin reenviar el JSON.
 */
function weakEtag(body) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    hash ^= body.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `"${hash.toString(16)}"`;
}

/**
 * Devuelve una respuesta JSON con ETag y soporte de If-None-Match: si el cliente
 * ya tiene ese cuerpo responde 304 sin payload. Conserva `max-age=0` para que el
 * cliente revalide en vez de servir datos de catálogo obsoletos.
 */
function etagResponse(request, body) {
  const etag = weakEtag(body);
  const headers = { "Content-Type": "application/json", ETag: etag, "Cache-Control": "max-age=0" };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}

/**
 * Construye (o reutiliza) el catálogo de un grupo y lo cachea 30 s en la Cache
 * API. Evita repetir la descarga del árbol y las consultas a D1 en entradas
 * seguidas a la pantalla de participación; la validación invalida estas claves.
 */
async function cachedCatalog(request, env, ctx, group) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://dermica-cache.local/subsets-catalog/${group || "ALL"}`);
  let body = null;
  const refresh = async () => {
    const freshBody = JSON.stringify(await subsetCatalog(env, group, ctx));
    if (cache) await cache.put(key, new Response(JSON.stringify({ timestamp: Date.now(), body: freshBody }), { headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" } }));
    return freshBody;
  };
  if (cache) {
    const hit = await cache.match(key);
    if (hit) {
      const stored = await hit.json();
      const age = Date.now() - stored.timestamp;
      if (age < 30000) body = stored.body;
      else if (age <= 60000) {
        body = stored.body;
        const work = refresh();
        if (ctx?.waitUntil) ctx.waitUntil(work);
        else await work;
      }
    }
  }
  if (body === null) {
    body = await refresh();
  }
  return etagResponse(request, body);
}

/**
 * Invalida el catálogo de ambos grupos y el árbol remoto tras registrar una
 * validación, para que la siguiente consulta refleje el estado VALIDATED sin
 * esperar al TTL. Es best-effort: sin Cache API disponible no hace nada.
 */
async function invalidateSubsetCache(env) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  if (!cache) return;
  const keys = ["ALL", "EXPERIMENTAL", "CONTROL"].map((g) => new Request(`https://dermica-cache.local/subsets-catalog/${g}`));
  keys.push(new Request(`https://dermica-cache.local/hf-subsets-tree/${encodePath(subsetsRepoOf(env))}/${encodeURIComponent(env.HF_SUBSETS_BRANCH || "main")}`));
  await Promise.all(keys.map((k) => cache.delete(k)));
}

/**
 * Atiende catálogo, detalle, descarga y envío de validaciones de subconjuntos.
 * Para escrituras valida cuerpo, cobertura exacta de imágenes y verdad oficial,
 * calcula matriz de confusión, inserta una sola validación en D1 y luego intenta
 * publicar el resultado en Hugging Face. Devuelve null para rutas no reconocidas
 * dentro del espacio de nombres. El guardado remoto público es best-effort; el
 * registro en D1 es la fuente que gobierna conflictos y respuestas posteriores.
 */
async function handleSubsets(request, env, ctx, pathname) {
  const parts = pathname.split("/").filter(Boolean).map(decodePath);
  const group = parts.length > 1 ? normalizedGroup(parts[1]) : null;
  const id = parts.length > 2 ? parts[2] : null;
  const file = parts.length === 5 && parts[3] === "files" ? parts[4] : null;
  const validation = parts.length === 4 && parts[3] === "validations";
  if (pathname === "/subsets") return cachedCatalog(request, env, ctx, null);
  if (parts.length === 2 && !group) return jsonResponse({ detail: "invalid group" }, 400);
  if (group && parts.length === 2 && request.method === "GET") return cachedCatalog(request, env, ctx, group);
  if (!group || !/^subset_\d{3}$/.test(id || "")) return null;
  const prefix = `subsets/${group}/${id}/`;
  if (request.method === "POST" && validation) {
    if (!env.SURVEY_DB) return jsonResponse({ detail: "subset storage not configured" }, 503);
    const prior = await subsetRow(env.SURVEY_DB, group, id);
    if (prior) return jsonResponse({ detail: "already_validated", metrics: subsetMetrics(prior) }, 409);
    let body;
    try { body = await request.json(); } catch { return jsonResponse({ detail: "invalid json" }, 400); }
    const images = (await subsetTree(env, group, ctx)).filter((x) => x.path.startsWith(prefix) && x.path.endsWith(".jpg"));
    if (!images.length) return jsonResponse({ detail: "subset not found" }, 404);
    const selections = body?.selections;
    const imageNames = images.map((x) => baseName(x.path));
    if (!selections || typeof selections !== "object" || Array.isArray(selections) ||
        Object.keys(selections).length !== imageNames.length ||
        imageNames.some((name) => !Object.hasOwn(selections, name) || !["BCC", "NO_BCC"].includes(selections[name])) ||
        Object.keys(selections).some((name) => !imageNames.includes(name))) {
      return jsonResponse({ detail: "selections must exactly match subset images" }, 400);
    }
    const truth = await subsetJson(env, `private/ground_truth/${id}.json`);
    const names = images.map((x) => baseName(x.path)).filter((name) => Object.hasOwn(truth, name));
    if (!selections || typeof selections !== "object" || Array.isArray(selections) ||
        Object.keys(selections).length !== names.length ||
        names.some((name) => !Object.hasOwn(selections, name) || !["BCC", "NO_BCC"].includes(selections[name])) ||
        Object.keys(selections).some((name) => !names.includes(name))) {
      return jsonResponse({ detail: "selections must exactly match official images" }, 400);
    }
    let tp = 0, tn = 0, fp = 0, fn = 0;
    for (const name of names) {
      const actual = truth[name] === "BCC";
      const predicted = selections[name] === "BCC";
      if (actual && predicted) tp++;
      else if (actual) fn++;
      else if (predicted) fp++;
      else tn++;
    }
    const total = names.length;

    const metrics = { tp, tn, fp, fn, ta: 100 * (tp + tn) / total, nfs: fp, peo: tp + fn ? 100 * fn / (tp + fn) : 0 };
    const validatedAt = new Date().toISOString();
    try {
      await env.SURVEY_DB.prepare(SQL_SUBSET_INSERT)
        .bind(group, id, tp, tn, fp, fn, metrics.ta, metrics.nfs, metrics.peo, validatedAt, body.appVersion ?? null, body.consentVersion ?? null).run();
    } catch {
      const winner = await subsetRow(env.SURVEY_DB, group, id);
      if (winner) return jsonResponse({ detail: "already_validated", metrics: subsetMetrics(winner) }, 409);
      throw new Error("subset validation insert failed");
    }
    const savedValidation = { subsetId: id, group, status: "VALIDADO", metrics, validatedAt, appVersion: body.appVersion ?? null, consentVersion: body.consentVersion ?? null };
    try {
      const token = subsetsTokenOf(env);
      const repo = subsetsRepoOf(env);
      await fetch(`https://huggingface.co/api/datasets/${encodePath(repo)}/commit/${encodeURIComponent(env.HF_SUBSETS_BRANCH || "main")}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ summary: `Validacion ${group}/${id}`, operations: [{ operation: "addOrUpdate", path: `${prefix}validacion.json`, content: btoa(unescape(encodeURIComponent(JSON.stringify(savedValidation)))) }] }),
      });
    } catch {  }
    if (ctx?.waitUntil) ctx.waitUntil(invalidateSubsetCache(env));
    else await invalidateSubsetCache(env);
    return jsonResponse({ subsetId: id, status: "VALIDATED", metrics }, 201);
  }

  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (file) {
    const name = file;
    if (!/^[^/\\]+\.jpg$/i.test(name) || name === "." || name === "..") return jsonResponse({ detail: "subset image not found" }, 404);
    return proxySubsetDownload(`${prefix}${name}`, request, env);
  }
  const tree = await subsetTree(env, group, ctx);
  if (parts.length === 3) {
    const images = tree.filter((x) => x.path.startsWith(prefix) && x.path.endsWith(".jpg"));
    if (!images.length) return jsonResponse({ detail: "subset not found" }, 404);
    return etagResponse(request, JSON.stringify({ id, group, images: images.map((x) => ({ name: baseName(x.path), size_bytes: x.size ?? x.lfs?.size ?? null, downloadUrl: `/subsets/${group}/${id}/files/${encodeURIComponent(baseName(x.path))}` })) }));
  }
  return null;
}

/**
 * Transmite una imagen del dataset conservando soporte de rango y respuestas HEAD.
 * Añade credenciales si están configuradas, devuelve redirecciones upstream y
 * transforma errores HTTP upstream en 502. La respuesta se transmite sin
 * almacenar el cuerpo en memoria y limita los encabezados reenviados.
 */
async function proxySubsetDownload(path, request, env) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const redirectKey = new Request(`https://dermica-cache.local/hf-subsets-redirect/${encodePath(path)}`);
  if (cache) {
    const hit = await cache.match(redirectKey);
    if (hit) {
      const stored = await hit.json();
      if (Date.now() - stored.timestamp < 60000) return new Response(null, { status: 302, headers: { Location: stored.location, "Access-Control-Allow-Origin": "*" } });
    }
  }
  const headers = {};
  if (subsetsTokenOf(env)) headers.Authorization = `Bearer ${subsetsTokenOf(env)}`;
  for (const name of ["range", "if-range"]) if (request.headers.get(name)) headers[name] = request.headers.get(name);
  const upstream = await fetch(`https://huggingface.co/datasets/${encodePath(subsetsRepoOf(env))}/resolve/${encodeURIComponent(env.HF_SUBSETS_BRANCH || "main")}/${encodePath(path)}`, { headers, redirect: "manual", method: request.method });
  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get("location"); upstream.body?.cancel().catch(() => {});
    if (cache && location) await cache.put(redirectKey, new Response(JSON.stringify({ timestamp: Date.now(), location }), { headers: { "Cache-Control": "max-age=60" } }));
    return new Response(null, { status: 302, headers: { ...(location ? { Location: location } : {}), "Access-Control-Allow-Origin": "*" } });
  }
  if (upstream.status >= 400) { upstream.body?.cancel().catch(() => {}); return jsonResponse({ detail: upstream.status === 404 ? "subset image not found" : "upstream download failed" }, upstream.status === 404 ? 404 : 502); }
  const out = new Headers();
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) if (upstream.headers.get(name)) out.set(name, upstream.headers.get(name));
  out.set("Cache-Control", "public, max-age=300, stale-while-revalidate=3600");
  out.set("Access-Control-Allow-Origin", "*");
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: out });
}

/**
 * Obtiene y filtra el árbol del repositorio de modelos con caché Cloudflare.
 * Conserva archivos ONNX/JSON bajo el prefijo móvil, con tamaño y fecha cuando
 * están disponibles. El caché puede no existir en ejecución local; en ese caso
 * consulta Hugging Face directamente. La red y errores HTTP se propagan.
 */
async function getTreeFiles(env, ctx) {

  const prefix = mobilePrefix(env);
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(`https://dermica-cache.local/hf-tree/${prefix}`);
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return await hit.json();
  }

  const headers = {};
  if (env.HF_TOKEN) headers.Authorization = `Bearer ${env.HF_TOKEN}`;

  const url =
    `https://huggingface.co/api/models/${encodePath(repoOf(env))}` +
    `/tree/${encodeURIComponent(branchOf(env))}/${encodePath(prefix)}?recursive=true&limit=${TREE_PAGE_LIMIT}`;
  const items = await fetchTreePages(url, headers, "models");

  const files = items
    .filter(
      (item) =>
        item.type === "file" &&
        isMobilePath(item.path || "", prefix) &&
        DOWNLOADABLE.has(extOf(item.path || "")) &&
        baseName(item.path) !== ".gitattributes",
    )
    .map((item) => ({
      path: item.path,
      size_bytes: item.size ?? item.lfs?.size ?? null,
      updated_at: item.lastModified ?? item.updatedAt ?? null,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));

  if (cache) {
    const response = new Response(JSON.stringify(files), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": `public, max-age=${TREE_CACHE_TTL}`,
      },
    });
    if (ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, response));
  }
  return files;
}

/**
 * Añade a cada metadato la ruta local del Worker para descargarlo.
 * No modifica la lista original ni valida de nuevo sus elementos, porque se
 * aplica al catálogo ya filtrado.
 */
function withDownloadUrl(files) {
  return files.map((item) => ({
    ...item,
    download_url: `/download/${encodePath(item.path)}`,
  }));
}

/**
 * Descarga por streaming un artefacto de modelo listado y soporta peticiones de rango.
 * Rechaza rutas que no sean coincidencia exacta en el catálogo, añade el token
 * opcional, sigue el comportamiento de redirección manual y filtra encabezados.
 * HEAD omite el cuerpo; un fallo upstream se traduce a 502 sin cargar el archivo
 * completo en memoria.
 */
async function proxyDownload(path, request, env, files) {
  if (!isListedPath(path, files, mobilePrefix(env))) return jsonResponse({ detail: "model not found" }, 404);

  const upstreamUrl =
    `https://huggingface.co/${encodePath(repoOf(env))}` +
    `/resolve/${encodeURIComponent(branchOf(env))}/${encodePath(path)}`;
  const headers = {};
  if (env.HF_TOKEN) headers.Authorization = `Bearer ${env.HF_TOKEN}`;
  for (const name of ["range", "if-range"]) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }

  const upstream = await fetch(upstreamUrl, { headers, redirect: "manual", method: request.method });
  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get("location");
    upstream.body?.cancel().catch(() => {});
    return new Response(null, {
      status: 302,
      headers: {
        ...(location ? { Location: location } : {}),
        "Access-Control-Allow-Origin": "*",
      },
    });
  }
  if (upstream.status >= 400) {
    upstream.body?.cancel().catch(() => {});
    return jsonResponse({ detail: "upstream download failed" }, 502);
  }

  const outHeaders = new Headers();
  for (const name of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "content-encoding",
    "etag",
    "last-modified",
  ]) {
    const value = upstream.headers.get(name);
    if (value) outHeaders.set(name, value);
  }
  const filename = baseName(path).replace(/[\r\n"\\]/g, "_");
  outHeaders.set("Content-Disposition", `attachment; filename="${filename}"`);
  outHeaders.set("Access-Control-Allow-Origin", "*");
  if (upstream.status === 200 || upstream.status === 206) {
    outHeaders.set("Cache-Control", "public, max-age=300, stale-while-revalidate=3600");
  }

  /* El cuerpo upstream se transmite directamente: almacenarlo por completo
   * duplicaría en memoria el tamaño de los modelos, que pueden ser grandes. */
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: outHeaders });
}

/**
 * Valida y almacena una respuesta SUS sin puntuarla ni analizarla.
 * Requiere D1, diez enteros de 1 a 5 y un nombre de hasta 120 caracteres salvo
 * cuando la respuesta es anónima. Conserva triggerType conocido y sustituye
 * valores desconocidos por `unknown`; versiones ausentes se guardan como null.
 * Los errores de JSON y validación se responden como 400, falta de D1 como 503.
 */
async function handleSurvey(request, env) {
  if (!env.SURVEY_DB) return jsonResponse({ detail: "survey storage not configured" }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ detail: "invalid json" }, 400);
  }
  const scores = body?.scores;
  const anonymous = body?.anonymous === true;
  const name = anonymous ? null : (typeof body?.name === "string" ? body.name.trim() : "");
  const validScores = Array.isArray(scores) && scores.length === 10 &&
    scores.every((n) => Number.isInteger(n) && n >= 1 && n <= 5);
  if (!validScores) return jsonResponse({ detail: "scores must be 10 integers in [1,5]" }, 400);
  if (!anonymous && (!name || name.length > 120)) {
    return jsonResponse({ detail: "name required when not anonymous" }, 400);
  }
  const triggerType = ["image", "subset", "unknown"].includes(body?.triggerType)
    ? body.triggerType : "unknown";
  const result = await env.SURVEY_DB.prepare(
    `INSERT INTO survey_responses
       (respondent_name, anonymous, q1, q2, q3, q4, q5, q6, q7, q8, q9, q10,
        trigger_type, app_version, consent_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    name, anonymous ? 1 : 0, ...scores, triggerType,
    body?.appVersion ?? null, body?.consentVersion ?? null,
  ).run();
  return jsonResponse({ ok: true, id: result?.meta?.last_row_id ?? null }, 201);
}

/**
 * Enruta peticiones HTTP del Worker, controla métodos y convierte fallos externos en 502.
 * Acepta OPTIONS para CORS, restringe escrituras a encuesta y validaciones,
 * resuelve salud, subconjuntos, catálogo, versiones y descargas. `env` puede
 * faltar en pruebas y `ctx` habilita caché no bloqueante. Las rutas desconocidas
 * devuelven 404; errores atrapados en el flujo central se ocultan tras un error
 * upstream genérico para no filtrar detalles internos.
 */
export async function handleRequest(request, env = {}, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
        "Access-Control-Allow-Headers": "*",
      },
    });
  }
  if (!["GET", "HEAD"].includes(request.method) &&
      !(request.method === "POST" && (path === "/survey" || /^\/subsets\/(EXPERIMENTAL|CONTROL)\/subset_\d{3}\/validations$/i.test(path)))) {
    return jsonResponse({ detail: "method not allowed" }, 405);
  }

  try {
    if (path === "/health") {
      return jsonResponse({
        status: "ok",
        service: "dermica-mobile-models",
        repo: repoOf(env),
        mobile_prefix: mobilePrefix(env),
        runtime: "cloudflare-workers",
        uptime_s: Math.floor((performance.now() - startedAt) / 1000),
      });
    }

    if (path === "/survey") return await handleSurvey(request, env);
    if (path === "/subsets" || path.startsWith("/subsets/")) {
      const response = await handleSubsets(request, env, ctx, path);
      if (response) return response;
    }

    const files = withDownloadUrl(await getTreeFiles(env, ctx));

    if (path === "/") {
      const links = files
        .map(
          (item) =>
            `<li><a href="${item.download_url}">${item.path}</a></li>`,
        )
        .join("");
      const html =
        "<!doctype html><html><head><title>Dérmica Mobile Models</title></head>" +
        "<body><h1>Dérmica Mobile Models</h1><p><a href='/mobile/models/latest'>Latest version</a> " +
        "| <a href='/mobile/models/latest/download'>Download latest</a></p><ul>" +
        links +
        "</ul></body></html>";
      return new Response(html, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (path === "/models") return jsonResponse(files);

    if (path.startsWith("/models/")) {
      const wanted = decodePath(path.slice("/models/".length));
      const found = files.find((item) => item.path === wanted);
      return found ? jsonResponse(found) : jsonResponse({ detail: "model not found" }, 404);
    }

    if (path === "/versions") return jsonResponse(buildVersions(files, 5, mobilePrefix(env)));

    if (path === "/versions/latest" || path === "/mobile/models/latest") {
      const available = buildVersions(files, 5, mobilePrefix(env));
      return available.length
        ? latestResponse(available[0])
        : jsonResponse({ detail: "no model versions found" }, 404);
    }

    if (path === "/download/latest" || path === "/mobile/models/latest/download") {
      const available = buildVersions(files, 5, mobilePrefix(env));
      if (!available.length) {
        return jsonResponse({ detail: "no model versions found" }, 404);
      }
      return proxyDownload(available[0].primary.path, request, env, files);
    }

    if (path.startsWith("/download/")) {
      return proxyDownload(decodePath(path.slice("/download/".length)), request, env, files);
    }

    return jsonResponse({ detail: "not found" }, 404);
  } catch {
    return jsonResponse({ detail: "upstream error" }, 502);
  }
}

export default {
  /**
   * Adaptador de entrada requerido por Cloudflare: delega el ciclo HTTP en el enrutador común.
   * Reenvía sin transformar Request, bindings ni contexto, de modo que las
   * pruebas pueden invocar directamente la misma función `handleRequest`.
   */
  fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
