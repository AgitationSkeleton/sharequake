#!/bin/sh
# Build the browser engine (FTE's web target) into dist/engine/sharequake.js + .wasm: an ES module
# factory (createShareQuake), so every game starts a fresh instance (src/engine/engine.js).
#   sh tools/build_engine.sh [rel|dbg] [clean]
# Needs emsdk ($EMSDK, else ../../tools/emsdk or ShareDoom's beside this project) and GNU make.
# Run it at low priority (Windows: cmd //c start "" //LOW //B //WAIT sh tools/build_engine.sh).
set -e
REPO=$(cd "$(dirname "$0")/.." && pwd)
if [ -z "$EMSDK" ]; then
  for d in "$REPO/../../tools/emsdk" "$REPO/../../../doom-browser/tools/emsdk"; do [ -d "$d/upstream" ] && EMSDK=$(cd "$d" && pwd) && break; done
fi
[ -n "$EMSDK" ] || { echo "no emsdk: set EMSDK" >&2; exit 1; }
KIND=${1:-rel}
# emsdk_env.sh sets nothing up under Git's sh: put emscripten (its .exe launchers) and node on PATH
NODE=$(ls -d "$EMSDK"/node/*/bin | head -1)
export PATH="$EMSDK/upstream/emscripten:$NODE:$PATH"
export EM_CONFIG="$EMSDK/.emscripten"
cd "$REPO/engine/engine"
[ "$2" = clean ] && rm -rf release debug
# FTE's web-rel first runs "makelibs", which configures zlib with emconfigure: that cannot run a
# shell configure script on Windows. Emscripten's own zlib port stands in, and gl-rel/gl-dbg build
# the engine directly (no voice chat codecs: USE_SPEEX/USE_OPUS 0, VOICECHAT off for the web).
# emcc writes Windows paths (C:/..., ..\\dir\\file.h) into its .d dependency files, which make then
# cannot parse ("missing separator"). They are dropped before each build: after editing only a
# header, build with "clean".
find release debug -name '*.d' -delete 2>/dev/null || true
GOAL=$([ "$KIND" = dbg ] && echo gl-dbg || echo gl-rel)
make -j"${JOBS:-8}" "$GOAL" FTE_TARGET=web CC=emcc EMCC=emcc USE_SPEEX=0 USE_OPUS=0 \
  EMCC_CFLAGS="-DFTE_TARGET_WEB -sUSE_ZLIB=1 -sEXPORTED_RUNTIME_METHODS=addRunDependency,removeRunDependency -sEXPORTED_FUNCTIONS=_main,_malloc,_free,_sharequake_touch_look,_sharequake_view_angle,_sharequake_seat_angle -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createShareQuake"
OUT="$REPO/dist/engine"
mkdir -p "$OUT"
DIR=$([ "$KIND" = dbg ] && echo debug || echo release)
cp "$DIR/ftewebgl.js" "$OUT/sharequake.js"
cp "$DIR/ftewebgl.wasm" "$OUT/sharequake.wasm"
rm -f "$OUT/ftewebgl.js" "$OUT/ftewebgl.wasm"
ls -l "$OUT"
