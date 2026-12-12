#!/usr/bin/env bash
set -euo pipefail

# Package the 100% open-source Neo Geo BIOS (ngdevkit nullbios, LGPL-3.0)
# and build open-source Neo Geo homebrew demo cartridges (.neo) for Geolith.
#
# Expected environment: Ubuntu/Debian with `ngdevkit` installed from ppa:dciabrin/ngdevkit.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BIOS_OUT="${1:-${REPO_ROOT}/web/bios}"
ROMS_OUT="${2:-${REPO_ROOT}/web/roms}"
WORK_DIR="${REPO_ROOT}/build/ngdevkit-work"

mkdir -p "${BIOS_OUT}" "${ROMS_OUT}" "${WORK_DIR}"

# Locate ngdevkit open-source nullbios archives
NGDEVKIT_SHARE=""
for candidate in /usr/share/ngdevkit /usr/local/share/ngdevkit; do
  if [ -f "${candidate}/neogeo.zip" ]; then
    NGDEVKIT_SHARE="${candidate}"
    break
  fi
done

if [ -z "${NGDEVKIT_SHARE}" ]; then
  echo "Error: ngdevkit nullbios (neogeo.zip) not found in /usr/share/ngdevkit." >&2
  exit 1
fi

echo "Packaging 100% open-source BIOS (ngdevkit nullbios) from ${NGDEVKIT_SHARE}..."
BIOS_STAGE="${WORK_DIR}/bios-stage"
rm -rf "${BIOS_STAGE}"
mkdir -p "${BIOS_STAGE}"
unzip -qo "${NGDEVKIT_SHARE}/neogeo.zip" -d "${BIOS_STAGE}"
if [ -f "${NGDEVKIT_SHARE}/aes.zip" ]; then
  unzip -qo "${NGDEVKIT_SHARE}/aes.zip" -d "${BIOS_STAGE}"
fi

# Geolith selects regional MVS BIOS filenames (sp-s2.sp1 EU, sp-u2.sp1 US, japan-j3.bin JP, sp-45.sp1 AS)
# Populate all regional slots with the open-source nullbios MVS binary so every region boots cleanly.
if [ -f "${BIOS_STAGE}/sp-s2.sp1" ]; then
  cp "${BIOS_STAGE}/sp-s2.sp1" "${BIOS_STAGE}/sp-u2.sp1"
  cp "${BIOS_STAGE}/sp-s2.sp1" "${BIOS_STAGE}/japan-j3.bin"
  cp "${BIOS_STAGE}/sp-s2.sp1" "${BIOS_STAGE}/sp-45.sp1"
fi

# Ensure both AES regional filenames exist (neo-epo.bin World, neo-po.bin Japan)
if [ -f "${BIOS_STAGE}/aes-bios.bin" ]; then
  [ -f "${BIOS_STAGE}/neo-epo.bin" ] || cp "${BIOS_STAGE}/aes-bios.bin" "${BIOS_STAGE}/neo-epo.bin"
  [ -f "${BIOS_STAGE}/neo-po.bin" ]  || cp "${BIOS_STAGE}/aes-bios.bin" "${BIOS_STAGE}/neo-po.bin"
fi

rm -f "${BIOS_OUT}/neogeo-nullbios.zip"
(
  cd "${BIOS_STAGE}"
  zip -q "${BIOS_OUT}/neogeo-nullbios.zip" \
    sp-s2.sp1 sp-u2.sp1 japan-j3.bin sp-45.sp1 \
    aes-bios.bin neo-epo.bin neo-po.bin \
    000-lo.lo sfix.sfix sm1.sm1
)
ls -lh "${BIOS_OUT}/neogeo-nullbios.zip"

MANIFEST_ENTRIES=()

# Include local homebrew cartridge(s) present in the repository (e.g. neopetanque.zip)
if [ -f "${REPO_ROOT}/neopetanque.zip" ]; then
  echo "Converting repository homebrew neopetanque.zip -> web/roms/neopetanque.neo..."
  python3 "${SCRIPT_DIR}/zip_to_neo.py" "${REPO_ROOT}/neopetanque.zip" \
    -o "${ROMS_OUT}/neopetanque.neo" \
    --name "Neo Petanque" \
    --manu "guiraudjb" \
    --year 2026
  MANIFEST_ENTRIES+=("{\"id\":\"neopetanque\",\"title\":\"Neo Pétanque\",\"file\":\"roms/neopetanque.neo\",\"description\":\"Jeu homebrew Neo Geo (neopetanque.zip) avec BIOS libre ngdevkit nullbios\"}")
fi

# Build open-source homebrew demos from dciabrin/ngdevkit-examples (LGPL-3.0)
EXAMPLES_DIR="${WORK_DIR}/ngdevkit-examples"
if [ ! -d "${EXAMPLES_DIR}" ]; then
  echo "Cloning dciabrin/ngdevkit-examples..."
  git clone --depth 1 https://github.com/dciabrin/ngdevkit-examples.git "${EXAMPLES_DIR}"
fi

(
  cd "${EXAMPLES_DIR}"
  autoreconf -iv
  ./configure
)

declare -a DEMOS=(
  "07-attract-and-game|Attract & Game Demo|ngdevkit-demo.neo|Démo complète avec écran titre, crédits et gameplay (ngdevkit LGPLv3)"
  "03-sprite-animation|Sprite Animation Demo|sprite-demo.neo|Démo d'animation de sprites matériels Neo Geo (ngdevkit LGPLv3)"
  "05-scrolling|Parallax Scrolling Demo|scrolling-demo.neo|Démo de défilement parallaxe Neo Geo (ngdevkit LGPLv3)"
  "01-helloworld|Hello World Neo Geo|helloworld-demo.neo|Programme minimal d'affichage sur la couche FIX (ngdevkit LGPLv3)"
)

for entry in "${DEMOS[@]}"; do
  IFS='|' read -r dir title outname desc <<< "${entry}"
  echo "Building open-source homebrew: ${dir} (${title})..."
  if make -C "${EXAMPLES_DIR}/${dir}" cart; then
    rom_dir="${EXAMPLES_DIR}/${dir}/build/rom"
    if [ -d "${rom_dir}" ]; then
      python3 "${SCRIPT_DIR}/zip_to_neo.py" "${rom_dir}" \
        -o "${ROMS_OUT}/${outname}" \
        --name "${title}" \
        --manu "ngdevkit LGPLv3" \
        --year 2026
      MANIFEST_ENTRIES+=("{\"id\":\"${dir}\",\"title\":\"${title}\",\"file\":\"roms/${outname}\",\"description\":\"${desc}\"}")
    else
      echo "Warning: ${rom_dir} not found after building ${dir}, skipping."
    fi
  else
    echo "Warning: failed to build ${dir}, continuing..."
  fi
done

{
  printf '[\n'
  for i in "${!MANIFEST_ENTRIES[@]}"; do
    printf '  %s' "${MANIFEST_ENTRIES[$i]}"
    if [ "$i" -lt $((${#MANIFEST_ENTRIES[@]} - 1)) ]; then
      printf ','
    fi
    printf '\n'
  done
  printf ']\n'
} > "${ROMS_OUT}/demos.json"

cat "${ROMS_OUT}/demos.json"
ls -lh "${ROMS_OUT}"
