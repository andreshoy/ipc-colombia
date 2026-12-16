# 03 · Publicar en Cloudflare Pages

El tablero es un sitio estático: solo la carpeta [web/](../web/) (HTML, JS, CSS y `data/*.json`).
Se publica como un **proyecto de Cloudflare Pages separado** del portafolio, conectado a este
repositorio, con el subdominio `ipc.andreshoyos.co`. Así este repo puede ser público y el del
portafolio seguir privado.

## 1. Crear el proyecto (una sola vez)

1. Cloudflare → **Workers & Pages** → **Create** → pestaña **Pages** → **Connect to Git**.
2. Elegir el repositorio `ipc-colombia` (autorizar la app de Cloudflare en GitHub si lo pide).
3. Configuración del build:

   | Campo | Valor |
   |---|---|
   | Project name | `ipc-colombia` |
   | Production branch | `main` |
   | Framework preset | None |
   | Build command | *(vacío)* |
   | Build output directory | `web` |

4. **Save and Deploy**. Queda en `https://ipc-colombia.pages.dev`: revisarlo antes de seguir.

## 2. Subdominio propio

1. En el proyecto → **Custom domains** → **Set up a custom domain** → `ipc.andreshoyos.co`.
2. Como el dominio ya está en Cloudflare, crea solo el registro CNAME. Esperar a que diga *Active*
   (unos minutos; el certificado HTTPS es automático).

## 3. Cómo se actualiza

Cada push a `main` vuelve a publicar. La tarea programada del mes nuevo hace ese push sola (ver
[01](01_fuente_y_descarga.md#automatización)), así que
no hay que entrar a Cloudflare nunca más; la misma tarea sube las series a D1
(`uv run ipc d1`). [web/_headers](../web/_headers) pide al navegador revalidar los datos siempre.
**Caché del navegador en el dominio propio.** La zona `andreshoyos.co` tiene un *Browser Cache
TTL* de 4 horas: Cloudflare le dice al navegador que guarde JS y CSS ese tiempo (en
`*.pages.dev` no pasa). Por eso `index.html` enlaza `app.js`, `estilos.css` y Chart.js con
`?v=<huella del contenido>`: si el código cambia, cambia la URL y nadie usa una copia vieja.
`uv run ipc web` actualiza las huellas solo; si se edita `web/` a mano, correr
`uv run ipc versionar` (la prueba `tests/test_web.py` falla si se olvida). Si abre la página con
`?diagnostico` al final de la dirección, el tablero revisa cada pieza y muestra cuál falla.

La configuración del proyecto (carpeta publicada y base D1) está en [wrangler.toml](../wrangler.toml):
Cloudflare la lee en cada despliegue. Detalles de la API en [05](05_api_d1.md).

## 4. Enlazarlo desde el portafolio

En el repositorio del portafolio (privado) basta con una tarjeta en la sección `#demos` de
`sitio/index.html` que enlace a `https://ipc.andreshoyos.co/`, con sus textos en
`sitio/assets/i18n/es.json` y `en.json`, igual que las demás demos.

## ✅ Checkpoint
`https://ipc.andreshoyos.co` muestra el último mes y la pestaña **Histórico** carga las series.
