# Neo Geo Web Emulator (BIOS Libre)

Émulateur **Neo Geo (MVS / AES)** entièrement libre et exécuté côté client dans le navigateur, compatible **ordinateur** et **téléphone portable** (portrait et paysage).

- **Démo en ligne (GitHub Pages)** : `https://guiraudjb.github.io/neogeo-web-emulator/`
- **Cœur d'émulation** : [Geolith](https://github.com/libretro/geolith-libretro) (BSD-3-Clause) compilé en **WebAssembly** via Emscripten.
- **BIOS Neo Geo 100 % libre** : [ngdevkit `nullbios`](https://github.com/dciabrin/ngdevkit) (LGPL v3), sans aucun code propriétaire SNK.
- **Démos homebrew libres incluses** : compilées automatiquement depuis [ngdevkit-examples](https://github.com/dciabrin/ngdevkit-examples) (LGPL v3).

---

## Fonctionnalités

- **100 % navigateur (client-side)** : vidéo 60 FPS sur Canvas 2D (filtre CRT scanlines optionnel) et audio YM2610 stéréo via Web Audio API.
- **Mobile & tablette** : joystick virtuel 8 directions multi-touch, boutons arcade **A / B / C / D**, **COIN / SELECT**, **START**, mode plein écran et manifest PWA.
- **Ordinateur** : clavier (AZERTY et QWERTY) + manettes USB/Bluetooth (Gamepad API).
- **Système** : bascule **MVS (Arcade)** / **AES (Console)**, sélection de région (EU/US/JP/AS), Freeplay, pause, reset et sauvegarde/chargement d'état en mémoire.
- **Cartouches `.neo`** : chargement local par glisser-déposer ou sélecteur de fichiers (aucune donnée envoyée sur un serveur).

---

## Commandes

| Action | Clavier (AZERTY / QWERTY) | Manette (Gamepad API) | Mobile |
| --- | --- | --- | --- |
| Directions | Flèches ou `ZQSD` / `WASD` | Croix directionnelle / Stick gauche | Joystick virtuel |
| Bouton **A** | `J` ou `W` (`Z` QWERTY) | Croix / A | Bouton rouge **A** |
| Bouton **B** | `K` ou `X` | Rond / B | Bouton jaune **B** |
| Bouton **C** | `L` ou `C` | Carré / X | Bouton vert **C** |
| Bouton **D** | `I` ou `V` | Triangle / Y | Bouton bleu **D** |
| **Start** | `Entrée` ou `Espace` ou `1` | Start | Bouton **START** |
| **Coin / Select** | `Shift` ou `5` ou `Retour arrière` | Select / Back | Bouton **COIN / SEL** |

---

## À propos du BIOS Neo Geo libre

Le BIOS embarqué par défaut est **`ngdevkit nullbios`** (licence GNU LGPL v3) :
- Il remplace intégralement les ROM système (`sp-s2.sp1`, `aes-bios.bin`, `neo-epo.bin`, `neo-po.bin`, `000-lo.lo`, `sfix.sfix`, `sm1.sm1`) par des implémentations libres.
- Il est conçu pour exécuter les **homebrews et démos libres** Neo Geo.
- Les jeux commerciaux SNK reposent sur des routines internes propriétaires du BIOS officiel et peuvent donc ne pas démarrer avec `nullbios` ; l'interface permet toutefois d'importer un autre fichier BIOS `.zip` **localement dans votre navigateur** si vous possédez un dump personnel.

---

## Convertir un homebrew `.zip` en `.neo`

Geolith utilise le format cartouche unifié `.neo`. Un outil Python libre est fourni dans le dépôt :

```bash
python3 tools/zip_to_neo.py chemin/vers/rom_ou_zip -o mon-jeu.neo --name "Mon Homebrew"
```

---

## Compilation locale

```bash
# 1. Compiler Geolith en WebAssembly (nécessite Emscripten / emcc)
./wasm/build_wasm.sh

# 2. Générer le BIOS libre et les démos homebrew (nécessite ngdevkit)
./tools/build_open_bios.sh

# 3. Servir le dossier web/
python3 -m http.server -d web 8080
```

---

## Licences

- Code de ce dépôt (wrapper WASM, interface web, outils) : **BSD-3-Clause** (voir [LICENSE](LICENSE)).
- Cœur d'émulation **Geolith** : **BSD-3-Clause**.
- BIOS libre **ngdevkit `nullbios`** et démos **ngdevkit-examples** : **GNU LGPL v3.0**.
