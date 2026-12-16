/* GET /api/series?ciudades=nacional,cali&rubros=07000000,07100000[&v=2026-11]
 *
 * Devuelve los números índice de esas ciudades y rubros, todos los niveles de ingreso:
 *   {"ultimo": "2026-11", "datos": {ciudad: {ingreso: {codigo: [índices alineados con meta.fechas]}}}}
 *
 * Lee de Cloudflare D1 (tabla `serie`, una fila por serie; ver src/ipc/d1.py). Las respuestas
 * se guardan en la caché del borde de Cloudflare: los datos cambian una vez al mes y el
 * tablero agrega v=<último mes> a la URL, así que un mes nuevo nunca sirve una respuesta vieja.
 */
const CIUDAD = /^[a-z0-9-]{2,40}$/;
const CODIGO = /^\d{8}$/;
const MAX_CIUDADES = 30; // el Histórico compara todas las ciudades a la vez
const MAX_RUBROS = 40;

function json(cuerpo, estado = 200, cabeceras = {}) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cabeceras },
  });
}

function lista(url, clave, patron, maximo) {
  const v = [...new Set((url.searchParams.get(clave) || "").split(",").filter(Boolean))];
  return v.length && v.length <= maximo && v.every((x) => patron.test(x)) ? v : null;
}

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const ciudades = lista(url, "ciudades", CIUDAD, MAX_CIUDADES);
  const rubros = lista(url, "rubros", CODIGO, MAX_RUBROS);
  if (!ciudades || !rubros) {
    return json({ error: `Use ?ciudades=a,b (hasta ${MAX_CIUDADES}) y ?rubros=c,d (hasta ${MAX_RUBROS} códigos de 8 dígitos).` }, 400);
  }

  const cache = caches.default;
  const clave = new Request(url.toString(), { method: "GET" });
  const guardada = await cache.match(clave);
  if (guardada) return guardada;

  const marcas = (n) => Array(n).fill("?").join(",");
  const [series, info] = await env.DB.batch([
    env.DB.prepare(
      `SELECT ciudad, ingreso, codigo, valores FROM serie
       WHERE ciudad IN (${marcas(ciudades.length)}) AND codigo IN (${marcas(rubros.length)})`,
    ).bind(...ciudades, ...rubros),
    env.DB.prepare("SELECT valor FROM info WHERE clave = 'ultimo'"),
  ]);

  // Arma el JSON como texto: `valores` ya es un arreglo JSON, no hace falta interpretarlo
  const porCiudad = {};
  for (const f of series.results) {
    ((porCiudad[f.ciudad] ||= {})[f.ingreso] ||= []).push(`${JSON.stringify(f.codigo)}:${f.valores}`);
  }
  const datos = Object.entries(porCiudad).map(([c, ings]) =>
    `${JSON.stringify(c)}:{${Object.entries(ings).map(([i, cods]) => `${JSON.stringify(i)}:{${cods.join(",")}}`).join(",")}}`);
  const cuerpo = `{"ultimo":${JSON.stringify(info.results[0]?.valor ?? null)},"datos":{${datos.join(",")}}}`;

  const respuesta = new Response(cuerpo, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
  waitUntil(cache.put(clave, respuesta.clone()));
  return respuesta;
}
