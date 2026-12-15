#!/bin/zsh
# Instala (o reinstala) la tarea de launchd que corre scripts/actualizar_local.sh a las
# 10:00 a.m. de los días 5 a 15 de cada mes. Si el Mac está dormido a esa hora, corre al
# despertar. Para quitarla: launchctl bootout gui/$(id -u)/co.andreshoyos.ipc-actualizar
#
# macOS no deja que las tareas de fondo lean ~/Documents, ~/Desktop ni ~/Downloads, así que
# la tarea trabaja sobre su propio clon del repositorio (fuera de esas carpetas), que además
# no interfiere con los cambios que uno tenga a medias en su copia de trabajo.
set -euo pipefail

ORIGEN="$(git -C "${0:A:h}" remote get-url origin)"
CLON="$HOME/.local/share/ipc-colombia"
ETIQUETA="co.andreshoyos.ipc-actualizar"
PLIST="$HOME/Library/LaunchAgents/$ETIQUETA.plist"
LOGS="$HOME/Library/Logs/ipc-colombia"

if [[ -d "$CLON/.git" ]]; then
  git -C "$CLON" pull --ff-only --quiet
else
  mkdir -p "${CLON:h}"
  git clone --quiet "$ORIGEN" "$CLON"
fi

dias=""
for d in {5..15}; do
  dias+="    <dict><key>Day</key><integer>$d</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>0</integer></dict>
"
done

mkdir -p "$HOME/Library/LaunchAgents" "$LOGS"
cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$ETIQUETA</string>
  <key>ProgramArguments</key>
  <array><string>/bin/zsh</string><string>$CLON/scripts/actualizar_local.sh</string></array>
  <key>StandardOutPath</key><string>$LOGS/launchd.log</string>
  <key>StandardErrorPath</key><string>$LOGS/launchd.log</string>
  <key>StartCalendarInterval</key>
  <array>
$dias  </array>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$ETIQUETA" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Tarea instalada: $PLIST (clon en $CLON)"
echo "Probar ahora: launchctl kickstart gui/$(id -u)/$ETIQUETA ; tail $LOGS/actualizar.log"
