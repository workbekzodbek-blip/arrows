#!/usr/bin/env bash
# Сборка архива для загрузки на площадки: файлы игры в корне архива.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
rm -f dist/arrows.zip
zip -q -X dist/arrows.zip index.html style.css game.js playgama-bridge.js playgama-bridge-config.json
unzip -l dist/arrows.zip
