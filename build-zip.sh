#!/usr/bin/env bash
# Сборка архивов для площадок: dist/<платформа>/arrows.zip, файлы игры в корне архива.
# ./build-zip.sh            — все платформы из platforms/
# ./build-zip.sh crazygames — одна (или несколько через пробел)
# Код общий; platforms/<платформа>/<файл> заменяет одноимённый общий файл только в архиве этой платформы.
set -euo pipefail
cd "$(dirname "$0")"
FILES=(index.html style.css game.js playgama-bridge.js playgama-bridge-config.json)

if [ $# -eq 0 ]; then
    set -- $(cd platforms && for d in */; do echo "${d%/}"; done)
fi

for p in "$@"; do
    [ -d "platforms/$p" ] || { echo "Нет платформы: platforms/$p" >&2; exit 1; }
    stage=$(mktemp -d)
    trap 'rm -rf "$stage"' EXIT
    for f in "${FILES[@]}"; do
        if [ -f "platforms/$p/$f" ]; then src="platforms/$p/$f"; else src="$f"; fi
        cp -p "$src" "$stage/$f"
    done
    mkdir -p "dist/$p"
    rm -f "dist/$p/arrows.zip"
    (cd "$stage" && zip -q -X "$OLDPWD/dist/$p/arrows.zip" "${FILES[@]}")
    rm -rf "$stage"
    trap - EXIT
    echo "== dist/$p/arrows.zip"
    unzip -l "dist/$p/arrows.zip"
    for f in "${FILES[@]}"; do [ -f "platforms/$p/$f" ] && echo "   ($f — из platforms/$p/)"; done || true
done
