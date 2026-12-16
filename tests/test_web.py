"""El tablero enlaza sus archivos con la huella del contenido (ver exportar_web.versionar)."""

import re

from ipc import config, exportar_web


def test_huellas_de_index_al_dia():
    """Si falla: corra `uv run ipc versionar` (cambió app.js o estilos.css y no index.html)."""
    web = config.WEB_DATA.parent
    html = (web / "index.html").read_text(encoding="utf-8")
    for nombre in exportar_web.RECURSOS:
        enlaces = re.findall(rf'(?:src|href)="{re.escape(nombre)}\?v=([0-9a-f]+)"', html)
        assert enlaces == [exportar_web.huella(web / nombre)], nombre
