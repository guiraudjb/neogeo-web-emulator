#!/usr/bin/env bash
set -euo pipefail

# Build Geolith Neo Geo emulator core to WebAssembly using Emscripten (emcc).
# Usage: ./wasm/build_wasm.sh [geolith_src_dir] [output_dir]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
GEOLITH_DIR="${1:-${REPO_ROOT}/build/geolith}"
OUT_DIR="${2:-${REPO_ROOT}/web/core}"

if ! command -v emcc >/dev/null 2>&1; then
  echo "Error: emcc (Emscripten) not found in PATH." >&2
  exit 1
fi

if [ ! -d "${GEOLITH_DIR}/src" ]; then
  echo "Cloning libretro/geolith-libretro into ${GEOLITH_DIR}..."
  mkdir -p "$(dirname "${GEOLITH_DIR}")"
  git clone --depth 1 https://github.com/libretro/geolith-libretro.git "${GEOLITH_DIR}"
fi

mkdir -p "${OUT_DIR}"

# Enable hardware-level LSPC frameskip in cartridge mode (upstream gates skip_render to CD mode)
python3 - "${GEOLITH_DIR}/src/geo_lspc.c" <<'PYEOF'
import sys
from pathlib import Path

p = Path(sys.argv[1])
src = p.read_text()
old = "if (ngsys.cdmode && (!reg_envideo || skip_render))"
new = "if (skip_render || (ngsys.cdmode && !reg_envideo))"
if new not in src:
    if old not in src:
        raise SystemExit(f"Expected skip_render guard not found in {p}")
    p.write_text(src.replace(old, new, 1))
    print("Patched geo_lspc.c to enable cartridge-mode LSPC frameskip.")
PYEOF

SOURCES=(
  "${SCRIPT_DIR}/geolith_wasm.c"
  "${GEOLITH_DIR}/deps/miniz/miniz.c"
  "${GEOLITH_DIR}/deps/speex/resample.c"
  "${GEOLITH_DIR}/src/geo.c"
  "${GEOLITH_DIR}/src/geo_cd.c"
  "${GEOLITH_DIR}/src/geo_cue.c"
  "${GEOLITH_DIR}/src/geo_disc.c"
  "${GEOLITH_DIR}/src/geo_lc8951.c"
  "${GEOLITH_DIR}/src/geo_lspc.c"
  "${GEOLITH_DIR}/src/geo_m68k.c"
  "${GEOLITH_DIR}/src/geo_memcard.c"
  "${GEOLITH_DIR}/src/geo_mixer.c"
  "${GEOLITH_DIR}/src/geo_neo.c"
  "${GEOLITH_DIR}/src/geo_rtc.c"
  "${GEOLITH_DIR}/src/geo_serial.c"
  "${GEOLITH_DIR}/src/geo_vfs.c"
  "${GEOLITH_DIR}/src/geo_ymfm.c"
  "${GEOLITH_DIR}/src/geo_z80.c"
  "${GEOLITH_DIR}/src/m68k/m68kcpu.c"
  "${GEOLITH_DIR}/src/m68k/m68kops.c"
  "${GEOLITH_DIR}/src/ymfm/ymfm_adpcm.c"
  "${GEOLITH_DIR}/src/ymfm/ymfm_opn.c"
  "${GEOLITH_DIR}/src/ymfm/ymfm_ssg.c"
  "${GEOLITH_DIR}/src/z80/z80.c"
)

echo "Compiling Geolith WASM core..."
emcc -O3 -DNDEBUG \
  -I"${GEOLITH_DIR}/src" \
  -I"${GEOLITH_DIR}/deps" \
  -I"${GEOLITH_DIR}/deps/miniz" \
  -I"${GEOLITH_DIR}/deps/libretro-common/include" \
  -Wall -Wno-sign-compare -Wno-unused-variable -Wno-unused-function \
  -Wno-uninitialized -Wno-strict-aliasing -Wno-overflow \
  -s MODULARIZE=1 \
  -s EXPORT_NAME="createGeolithModule" \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=67108864 \
  -s MAXIMUM_MEMORY=536870912 \
  -s ENVIRONMENT=web \
  -s EXPORTED_FUNCTIONS='["_malloc","_free","_neogeo_init","_neogeo_load","_neogeo_reset","_neogeo_set_input","_neogeo_set_freeplay","_neogeo_set_crop","_neogeo_set_sprlimit","_neogeo_run_frame","_neogeo_run_frame_ex","_neogeo_get_frame_ptr","_neogeo_get_width","_neogeo_get_height","_neogeo_get_audio_ptr","_neogeo_get_audio_samples","_neogeo_state_size","_neogeo_state_save","_neogeo_state_load","_neogeo_get_last_error"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPU8","HEAP16","UTF8ToString"]' \
  "${SOURCES[@]}" \
  -o "${OUT_DIR}/geolith.js"

ls -lh "${OUT_DIR}/geolith.js" "${OUT_DIR}/geolith.wasm"
echo "Done: ${OUT_DIR}/geolith.js + geolith.wasm"
