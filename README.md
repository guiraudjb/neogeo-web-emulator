# Neo Geo Web Emulator (BIOS Libre)

Émulateur **Neo Geo (MVS / AES)** entièrement libre et exécuté côté client dans le navigateur, compatible **Xbox Series X|S / Xbox One (Edge)**, **ordinateur** et **téléphone portable** (portrait et paysage).

- **Démo en ligne (GitHub Pages)** : `https://guiraudjb.github.io/neogeo-web-emulator/`
- **Cœur d'émulation** : [Geolith](https://github.com/libretro/geolith-libretro) (BSD-3-Clause) compilé en **WebAssembly** via Emscripten.
- **BIOS Neo Geo 100 % libre** : [ngdevkit `nullbios`](https://github.com/dciabrin/ngdevkit) (LGPL v3), sans aucun code propriétaire SNK.
- **Démos homebrew libres incluses** : compilées automatiquement depuis [ngdevkit-examples](https://github.com/dciabrin/ngdevkit-examples) (LGPL v3).

---

## Fonctionnalités

- **100 % navigateur (client-side)** : vidéo 60 FPS sur Canvas 2D (filtre CRT scanlines optionnel) et audio YM2610 stéréo via Web Audio API.
- **Xbox Series X|S & Xbox One (Microsoft Edge)** : mode TV automatique (masquage des contrôles tactiles, mode Console **AES** par défaut pour accéder directement au menu principal et à la pause sans pièces, support **1 ou 2 manettes Xbox**, masquage automatique du HUD et menu émulateur navigable à la manette via **`LB + RB`**).
- **Mobile & tablette** : joystick virtuel 8 directions multi-touch, boutons arcade **A / B / C / D**, **COIN / SELECT**, **START**, mode plein écran et manifest PWA.
- **Ordinateur** : clavier (AZERTY et QWERTY) + manettes USB/Bluetooth (Gamepad API).
- **Système** : bascule **MVS (Arcade)** / **AES (Console)**, sélection de région (EU/US/JP/AS), Freeplay, pause, reset et sauvegarde/chargement d'état en mémoire.
- **Cartouches `.neo`** : chargement local par glisser-déposer ou sélecteur de fichiers (aucune donnée envoyée sur un serveur).

---

## Jouer sur Xbox (Series X|S & Xbox One)

1. Ouvrez **Microsoft Edge** sur la Xbox et accédez à `https://guiraudjb.github.io/neogeo-web-emulator/`.
2. Avec le curseur, cliquez sur la bannière **Son & Plein écran** (bouton **A**).
3. Appuyez sur le bouton **Menu (`☰`)** de la manette Xbox puis sélectionnez **« Utiliser les contrôles de jeu »**.
4. Jouez en **1 ou 2 joueurs** avec vos manettes Xbox (`LB + RB` ouvre/ferme le menu Réglages de l’émulateur, entièrement navigable à la manette).

*(En Mode Développeur Xbox, `neopetanque.neo` peut aussi être lancé nativement dans RetroArch avec le cœur **Geolith**.)*

---

## Commandes

| Action | Manette Xbox / Gamepad | Clavier (AZERTY / QWERTY) | Mobile |
| --- | --- | --- | --- |
| Directions | Stick gauche / Croix (D-Pad) | Flèches ou `ZQSD` / `WASD` | Joystick virtuel |
| Bouton **A** (Valider / Jauge) | **A** (ou Croix PS) | `J` ou `W` (`Z` QWERTY) | Bouton rouge **A** |
| Bouton **B** (Lancer / Retour) | **B** (ou Rond PS) | `K` ou `X` | Bouton jaune **B** |
| Bouton **C** (Effet) | **X** (ou Carré PS) | `L` ou `C` | Bouton vert **C** |
| Bouton **D** (Saut de cible) | **Y** (ou Triangle PS) | `I` ou `V` | Bouton bleu **D** |
| **Start / Pause** | **Menu (`☰`)** | `Entrée` ou `Espace` ou `1` | Bouton **START** |
| **Coin / Select** | **Affichage (`⧉`)** | `Shift` ou `5` ou `Retour arrière` | Bouton **COIN / SEL** |
| **Menu Émulateur** | **`LB` + `RB`** | Icône `⚙️` | Icône `⚙️` |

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
