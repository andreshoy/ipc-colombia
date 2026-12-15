#!/bin/zsh
# Actualización mensual del IPC desde este computador (appindices bloquea los servidores de
# GitHub Actions). La corre launchd del 5 al 15 de cada mes; también se puede correr a mano.
# Si hay mes nuevo: descarga, valida, prueba, hace commit y push -> Cloudflare Pages publica.
set -euo pipefail

REPO="${0:A:h:h}"
LOG_DIR="$HOME/Library/Logs/ipc-colombia"
mkdir -p "$LOG_DIR"
exec >>"$LOG_DIR/actualizar.log" 2>&1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin"
unset VIRTUAL_ENV

avisar() {
  osascript -e "display notification \"$1\" with title \"IPC Colombia\"" || true
}
trap 'avisar "Falló la actualización: revisa ~/Library/Logs/ipc-colombia/actualizar.log"' ERR

echo "\n=== $(date '+%Y-%m-%d %H:%M') ==="
cd "$REPO"
git pull --ff-only --quiet
uv run ipc descargar

if git diff --quiet -- capas web/data; then
  echo "Sin cambios."
  exit 0
fi

uv run pytest -q
MES=$(python3 -c "import json; print(json.load(open('web/data/meta.json'))['ultimo'])")
git add capas/silver web/data
git commit --quiet -m "Datos: IPC ${MES} (descarga automática)"
git push --quiet
# Series históricas a Cloudflare D1 (la API del tablero). Si falla, el tablero sigue
# funcionando con los JSON estáticos: se avisa, pero no se detiene.
uv run ipc d1 || avisar "El IPC ${MES} se publicó, pero falló la carga a D1: corre 'uv run ipc d1'"
echo "Publicado IPC ${MES}."
avisar "Publicado el IPC de ${MES} en ipc.andreshoyos.co"
