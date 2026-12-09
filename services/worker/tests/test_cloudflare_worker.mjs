import test from "node:test";
import assert from "node:assert/strict";

import worker, { buildVersions, fetchTreePages, isListedPath, nextTreePageUrl } from "../src/index.js";

function mockCache() {
  const entries = new Map();
  globalThis.caches = { default: {
    async match(key) { return entries.get(String(key.url))?.clone(); },
    async put(key, response) { entries.set(String(key.url), response.clone()); },
    async delete(key) { return entries.delete(String(key.url)); },
  } };
  return entries;
}

const ENV = {
  HF_TOKEN: "tok-test",
  HF_REPO_ID: "aryel572/repo-models",
  HF_BRANCH: "main",
};

const TREE = [
  { type: "file", path: ".gitattributes", size: 1519 },
  { type: "file", path: "heavy/v1/best_model.pt", size: 111357575 },
  { type: "file", path: "convnext_tiny_mixup_serio/metrics.json", size: 1266 },
  { type: "file", path: "mobile/v1/model.onnx", size: 55750097 },
  { type: "file", path: "mobile/v1/model_manifest.json", size: 1161 },
  { type: "file", path: "mobile/v1/epoch010.pt", size: 445449383 },
  { type: "folder", path: "mobile/v1", size: null },
];

test("HF tree pagination parses rel=next and accepts only the same host and path", () => {
  const base = "https://huggingface.co/api/datasets/owner/repo/tree/main/subsets?recursive=true&limit=1000";
  const next = "https://huggingface.co/api/datasets/owner/repo/tree/main/subsets?recursive=true&limit=1000&cursor=abc";
  assert.equal(nextTreePageUrl(`<${next}>; rel=\"next\"`, base, base), next);
  assert.equal(nextTreePageUrl(`<${next}>; rel=\"prev\"`, base, base), null);
  assert.throws(() => nextTreePageUrl("<https://evil.example/tree>; rel=\"next\"", base, base), /Invalid Hugging Face/);
  assert.throws(() => nextTreePageUrl("</other/path?cursor=x>; rel=\"next\"", base, base), /Invalid Hugging Face/);
});

test("HF tree pagination fails on loops without repeating requests", async () => {
  const base = "https://huggingface.co/api/datasets/owner/repo/tree/main/subsets?recursive=true&limit=1000";
  let requests = 0;
  const fakeFetch = async () => {
    requests++;
    return new Response(JSON.stringify([{ type: "file", path: "subsets/a.jpg" }]), {
      headers: { Link: `<${base}>; rel=\"next\"` },
    });
  };
  await assert.rejects(fetchTreePages(base, {}, "test", fakeFetch), /pagination loop/);
  assert.equal(requests, 1);
});

/**
 * Sustituye fetch global por respuestas deterministas para árbol y descarga HF.
 * Conserva URL/opciones de la descarga en `captured` para verificar cabeceras y
 * rango, y rechaza cualquier ruta no prevista para detectar llamadas inesperadas.
 */
function stubFetch(captured) {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/tree/")) return Response.json(TREE);
    if (u.includes("/resolve/")) {
      captured.url = u;
      captured.init = init;
      const range = init.headers?.range;
      return new Response("MODELBYTES", {
        status: range ? 206 : 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": "10",
          ...(range ? { "Content-Range": "bytes 0-9/111357575" } : {}),
        },
      });
    }
    throw new Error(`unexpected fetch: ${u}`);
  };
}

/**
 * Comprueba que el catálogo agrupa solo archivos móviles y elige ONNX primario.
 * El fixture también contiene checkpoint, cuyo tamaño mayor no debe convertirlo
 * en artefacto descargable principal.
 */
test("buildVersions: solo prefijo móvil, primario .onnx y excluye checkpoints", () => {
  const files = TREE.filter((i) => i.type === "file" && i.path.startsWith("mobile/")).map((i) => ({
    path: i.path,
    size_bytes: i.size,
    updated_at: null,
    download_url: `/download/${i.path}`,
  }));
  const versions = buildVersions(files);
  assert.equal(versions[0].version, "v1");
  assert.equal(versions[0].primary.path, "mobile/v1/model.onnx");
  assert.equal(versions[0].primary.size_bytes, 55750097);
  assert.equal(versions.length, 1);
});

/**
 * Verifica bloqueo de traversal, rutas fuera de catálogo y modelos pesados.
 * Incluye separadores absolutos/invertidos y una ruta móvil no enumerada.
 */
test("isListedPath: rechaza traversal, pesados y exige catálogo", () => {
  const files = [{ path: "mobile/v1/model.onnx" }];
  assert.equal(isListedPath("mobile/v1/model.onnx", files), true);
  assert.equal(isListedPath("heavy/v1/best_model.pt", files), false);
  assert.equal(isListedPath("../etc/passwd", files), false);
  assert.equal(isListedPath("/mobile/v1/model.onnx", files), false);
  assert.equal(isListedPath("mobile\\v1\\model.onnx", files), false);
  assert.equal(isListedPath("mobile/v1/nope.onnx", files), false);
});

/**
 * Comprueba rutas de salud, versión reciente y metadatos de un modelo listado.
 * Asegura códigos de error para recursos pesados/inexistentes y caché breve de latest.
 */
test("handler: /health, /versions/latest y /models/{path}", async () => {
  stubFetch({});
  const health = await worker.fetch(new Request("http://w/health"), ENV);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).service, "dermica-mobile-models");

  const latest = await worker.fetch(new Request("http://w/mobile/models/latest"), ENV);
  assert.equal(latest.status, 200);
  assert.equal(latest.headers.get("cache-control"), "public, max-age=60");
  assert.equal((await latest.json()).version, "v1");

  const one = await worker.fetch(new Request("http://w/models/mobile/v1/model.onnx"), ENV);
  assert.equal(one.status, 200);
  assert.equal((await one.json()).path, "mobile/v1/model.onnx");

  const heavy = await worker.fetch(new Request("http://w/models/heavy/v1/best_model.pt"), ENV);
  assert.equal(heavy.status, 404);
  const missing = await worker.fetch(new Request("http://w/models/mobile/v1/nope.onnx"), ENV);
  assert.equal(missing.status, 404);
});

/**
 * Comprueba proxy de descarga con rango, autenticación y encabezados de archivo.
 * El upstream simulado devuelve 206 y el cuerpo se consume para confirmar
 * transferencia; el token solo se verifica en la solicitud upstream.
 */
test("handler: /download/latest proxya en streaming con Range y Authorization", async () => {
  const captured = {};
  stubFetch(captured);
  const req = new Request("http://w/mobile/models/latest/download", {
    headers: { Range: "bytes=0-9" },
  });
  const res = await worker.fetch(req, ENV);
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("cache-control"), "public, max-age=300, stale-while-revalidate=3600");
  assert.equal(res.headers.get("content-range"), "bytes 0-9/111357575");
  assert.match(res.headers.get("content-disposition"), /model\.onnx/);
  assert.equal(captured.init.headers.Authorization, "Bearer tok-test");
  assert.equal(captured.init.headers.range, "bytes=0-9");
  assert.equal(await res.text(), "MODELBYTES");
});

/**
 * Verifica redirección manual y traducción de error upstream sin cachear fallos.
 * Asegura que la ubicación firmada se conserva y que un 404 remoto se convierte
 * en 502 sin encabezado Cache-Control público.
 */
test("download: redirects to HF without exposing token; errors are not publicly cached", async () => {
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes("/tree/")) return Response.json(TREE);
    if (String(url).includes("/resolve/")) {
      assert.equal(init.redirect, "manual");
      return new Response(null, { status: 302, headers: { Location: "https://cdn.example/signed?sig=private" } });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  const redirected = await worker.fetch(new Request("http://w/download/mobile/v1/model.onnx"), ENV);
  assert.equal(redirected.status, 302);
  assert.equal(redirected.headers.get("location"), "https://cdn.example/signed?sig=private");
  assert.equal(redirected.headers.get("cache-control"), null);

  globalThis.fetch = async (url) => String(url).includes("/tree/")
    ? Response.json(TREE)
    : new Response("failure", { status: 404 });
  const failed = await worker.fetch(new Request("http://w/download/mobile/v1/model.onnx"), ENV);
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get("cache-control"), null);
});

/**
 * Comprueba validación y persistencia simulada de una encuesta anónima.
 * Inspecciona argumentos SQL enlazados y verifica que un formulario incompleto
 * se rechaza con 400.
 */
test("handler: POST /survey valida y guarda en D1 (fake)", async () => {
  const captured = {};
  const env = {
    ...ENV,
    SURVEY_DB: {
      prepare(sql) {
        captured.sql = sql;
        return {
          bind(...args) {
            captured.args = args;
            return { run: async () => ({ meta: { last_row_id: 7 } }) };
          },
        };
      },
    },
  };
  const ok = await worker.fetch(new Request("http://w/survey", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: null, anonymous: true, scores: [5,4,5,2,4,2,5,2,4,2], triggerType: "image" }),
  }), env);
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).id, 7);
  assert.equal(captured.args[0], null);
  assert.equal(captured.args[1], 1);
  assert.deepEqual(captured.args.slice(2, 12), [5,4,5,2,4,2,5,2,4,2]);

  const bad = await worker.fetch(new Request("http://w/survey", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "", anonymous: false, scores: [1,2,3] }),
  }), env);
  assert.equal(bad.status, 400);
});

/**
 * Comprueba que una ruta con traversal se rechaza antes de consultar Hugging Face.
 * La ausencia de URL capturada asegura que la frontera de validación precede a red.
 */
test("handler: /download con traversal devuelve 404 sin llamar a HF", async () => {
  const captured = {};
  stubFetch(captured);
  const res = await worker.fetch(new Request("http://w/download/%2E%2E/secret.pt"), ENV);
  assert.equal(res.status, 404);
  assert.equal(captured.url, undefined);
});

/**
 * Verifica que la ruta de un checkpoint pesado no puede descargarse desde el catálogo móvil.
 * Aunque el cliente solicite rango, no debe realizarse ninguna petición upstream.
 */
test("handler: la carpeta pesada no es descargable por la API móvil", async () => {
  const captured = {};
  stubFetch(captured);
  const res = await worker.fetch(
    new Request("http://w/download/heavy/v1/best_model.pt", {headers: {Range: "bytes=0-9"}}),
    ENV,
  );
  assert.equal(res.status, 404);
  assert.equal(captured.url, undefined);
});

/**
 * Comprueba catálogo, manifiesto sin verdad privada y proxy de imágenes con Range.
 * Usa árbol remoto simulado para confirmar cantidad por subconjunto, redirección
 * y conservación del Content-Range en la descarga parcial.
 */
test("subsets: catálogo, manifiesto privado y proxy de imagen", async () => {
  const subsetTree = [
    ...Array.from({ length: 2 }, (_, i) => ({ type: "file", path: `subsets/EXPERIMENTAL/subset_001/ISIC_${i}.jpg`, size: 20 })),
    { type: "file", path: "subsets/CONTROL/subset_031/ISIC_C.jpg", size: 30 },
    { type: "file", path: "subsets/CONTROL/subset_031/validacion.json", size: 20 },
  ];
  let mode = "redirect";
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/tree/")) return Response.json(subsetTree);
    if (u.includes("/resolve/") && u.includes(".jpg")) return mode === "redirect"
      ? new Response(null, { status: 302, headers: { Location: "https://cdn.test/image" } })
      : new Response("bytes", { status: 206, headers: { "Content-Range": "bytes 0-4/20" } });
    throw new Error(`unexpected fetch ${u}`);
  };
  const env = { ...ENV, HF_SUBSETS_TOKEN: "subset-secret", SURVEY_DB: { prepare: () => ({ bind: () => ({ first: async () => null }), all: async () => ({ results: [] }) }) } };
  const catalog = await worker.fetch(new Request("http://w/subsets/experimental"), env);
  assert.equal(catalog.headers.get("cache-control"), "max-age=0");
  assert.deepEqual((await catalog.json()).map(x => [x.id, x.group]), [["subset_001", "EXPERIMENTAL"]]);
  const control = await worker.fetch(new Request("http://w/subsets/CONTROL"), env);
  assert.deepEqual((await control.json()).map(x => [x.id, x.group]), [["subset_031", "CONTROL"]]);
  const compat = await worker.fetch(new Request("http://w/subsets"), env);
  assert.deepEqual((await compat.json()).map(x => x.group), ["CONTROL", "EXPERIMENTAL"]);
  assert.equal((await worker.fetch(new Request("http://w/subsets/foo"), env)).status, 400);
  const manifest = await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL/subset_001"), env);
  const json = await manifest.json();
  assert.equal(json.images.length, 2);
  assert.equal(json.group, "EXPERIMENTAL");
  assert.equal(JSON.stringify(json).includes("ground_truth"), false);
  const redirected = await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL/subset_001/files/ISIC_0.jpg"), env);
  assert.equal(redirected.status, 302);
  mode = "range";
  const ranged = await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL/subset_001/files/ISIC_0.jpg", { headers: { Range: "bytes=0-4" } }), env);
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get("content-range"), "bytes 0-4/20");
});

/**
 * Verifica validación end-to-end simulada: métricas, escritura D1, publicación HF y conflicto.
 * Incluye selección incompleta y asegura que un duplicado no genera una segunda
 * publicación remota.
 */
test("subsets: validación calcula métricas, inserta y publica una sola vez", async () => {
  const names = ["ISIC_C.jpg"];
  const truth = { "ISIC_C.jpg": "BCC" };
  const imageTree = names.map((n) => ({ type: "file", path: `subsets/CONTROL/subset_031/${n}`, size: 10 }));
  let row = null, pushes = 0, pushed = null;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/tree/")) return Response.json(imageTree);
    if (u.includes("/resolve/") && u.includes("ground_truth")) return Response.json(truth);
    if (u.includes("/api/datasets/") && u.includes("/commit/")) { pushes++; pushed = JSON.parse(init.body); return Response.json({ ok: true }); }
    throw new Error(`unexpected fetch ${u}`);
  };
  const db = { prepare(sql) { return { all: async () => ({ results: row ? [row] : [] }), bind(...args) { return sql.startsWith("SELECT")
    ? { first: async () => row?.subset_id === args[0] && (row?.group_name === args[1] || row?.group_name === "LEGACY") ? row : null }
    : { run: async () => { row = { group_name: args[0], subset_id: args[1], tp: args[2], tn: args[3], fp: args[4], fn: args[5], ta: args[6], nfs: args[7], peo: args[8], validated_at: args[9] }; } }; } }; } };
  const env = { ...ENV, HF_SUBSETS_TOKEN: "subset-secret", SURVEY_DB: db };
  const selections = { "ISIC_C.jpg": "BCC" };
  const request = () => new Request("http://w/subsets/CONTROL/subset_031/validations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selections }) });
  const res = await worker.fetch(request(), env);
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).metrics, { tp: 1, tn: 0, fp: 0, fn: 0, ta: 100, nfs: 0, peo: 0 });
  assert.equal(pushes, 1);
  assert.equal(pushed.operations[0].path, "subsets/CONTROL/subset_031/validacion.json");
  const saved = JSON.parse(Buffer.from(pushed.operations[0].content, "base64").toString());
  assert.equal(saved.status, "VALIDADO");
  assert.equal(saved.group, "CONTROL");
  assert.equal(saved.subsetId, "subset_031");
  assert.deepEqual(saved.metrics, { tp: 1, tn: 0, fp: 0, fn: 0, ta: 100, nfs: 0, peo: 0 });
  const duplicate = await worker.fetch(request(), env);
  assert.equal(duplicate.status, 409);
  assert.equal(pushes, 1);
  row = null;
  const incomplete = await worker.fetch(new Request("http://w/subsets/CONTROL/subset_031/validations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selections: {} }) }), env);
  assert.equal(incomplete.status, 400);
});

test("subsets: las filas LEGACY aparecen validadas y bloquean un segundo POST", async () => {
  const row = { group_name: "LEGACY", subset_id: "subset_001", tp: 1, tn: 0, fp: 0, fn: 0, ta: 100, nfs: 0, peo: 0, validated_at: "2026-01-01T00:00:00Z" };
  const tree = [{ type: "file", path: "subsets/EXPERIMENTAL/subset_001/ISIC_C.jpg", size: 10 }];
  let inserts = 0;
  globalThis.fetch = async (url) => String(url).includes("/tree/")
    ? Response.json(tree)
    : (() => { throw new Error(`unexpected fetch ${url}`); })();
  const env = {
    ...ENV,
    SURVEY_DB: {
      prepare(sql) {
        if (sql.startsWith("SELECT") && !sql.includes("group_name IN")) {
          return { all: async () => ({ results: [row] }) };
        }
        return { bind(...args) {
          assert.deepEqual(args, ["subset_001", "EXPERIMENTAL", "EXPERIMENTAL"]);
          return { first: async () => row };
        }, run: async () => { inserts++; } };
      },
    },
  };
  const catalog = await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL"), env);
  assert.equal((await catalog.json())[0].status, "VALIDATED");
  const response = await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL/subset_001/validations", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ selections: { "ISIC_C.jpg": "BCC" } }),
  }), env);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).detail, "already_validated");
  assert.equal(inserts, 0);
});

test("subsets: el catálogo responde 304 cuando el ETag coincide", async () => {
  const tree = [{ type: "file", path: "subsets/EXPERIMENTAL/subset_001/ISIC_0.jpg", size: 10 }];
  globalThis.fetch = async (url) => {
    if (String(url).includes("/tree/")) return Response.json(tree);
    throw new Error(`unexpected fetch ${url}`);
  };
  const env = { ...ENV, SURVEY_DB: { prepare: () => ({ all: async () => ({ results: [] }) }) } };
  const first = await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL"), env);
  assert.equal(first.status, 200);
  const etag = first.headers.get("etag");
  assert.ok(etag);
  const second = await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL", { headers: { "If-None-Match": etag } }), env);
  assert.equal(second.status, 304);
  assert.equal(second.headers.get("etag"), etag);
});

test("subsets: archivo va directo a HF, mapea 404 y cachea redirect; catálogo SWR", async () => {
  const entries = mockCache();
  const originalNow = Date.now;
  let now = 100000, treeCalls = 0, hfCalls = 0;
  Date.now = () => now;
  const env = { ...ENV, HF_SUBSETS_REPO_ID: "aryel572/dermica-subconjuntos" };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/tree/")) { treeCalls++; return Response.json([{ type: "file", path: "subsets/EXPERIMENTAL/subset_001/a.jpg" }]); }
    if (u.includes("/resolve/")) { hfCalls++; return new Response(null, { status: 302, headers: { Location: "https://cdn.test/signed" } }); }
    throw new Error(`unexpected fetch ${u}`);
  };
  try {
    const imageUrl = "http://w/subsets/EXPERIMENTAL/subset_001/files/a.jpg";
    assert.equal((await worker.fetch(new Request(imageUrl), env)).status, 302);
    assert.equal(treeCalls, 0);
    assert.equal((await worker.fetch(new Request(imageUrl), env)).headers.get("location"), "https://cdn.test/signed");
    assert.equal(hfCalls, 1);

    globalThis.fetch = async (url) => String(url).includes("/resolve/")
      ? new Response("missing", { status: 404 })
      : (() => { throw new Error(`unexpected fetch ${url}`); })();
    assert.equal((await worker.fetch(new Request("http://w/subsets/EXPERIMENTAL/subset_001/files/missing.jpg"), env)).status, 404);

    let dbReads = 0;
    env.SURVEY_DB = { prepare: () => ({ all: async () => { dbReads++; return { results: [] }; } }) };
    const catalogUrl = "http://w/subsets/EXPERIMENTAL";
    globalThis.fetch = async (url) => String(url).includes("/tree/")
      ? Response.json([{ type: "file", path: "subsets/EXPERIMENTAL/subset_001/a.jpg" }])
      : (() => { throw new Error(`unexpected fetch ${url}`); })();
    await worker.fetch(new Request(catalogUrl), env);
    const key = "https://dermica-cache.local/subsets-catalog/EXPERIMENTAL";
    const cached = JSON.parse((await entries.get(key).text()));
    assert.equal(cached.body.includes("subset_001"), true);
    entries.set(key, new Response(JSON.stringify({ ...cached, timestamp: now - 40000 })));
    now += 40000;
    const waits = [];
    const stale = await worker.fetch(new Request(catalogUrl), env, { waitUntil(p) { waits.push(p); } });
    assert.equal(stale.status, 200);
    await Promise.all(waits);
    assert.equal(dbReads, 2);
  } finally { Date.now = originalNow; delete globalThis.caches; }
});
