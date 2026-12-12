/*
 * Neo Geo Web Emulator — Frontend Controller
 * Drives Geolith WebAssembly core + open-source ngdevkit nullbios
 * Desktop (keyboard, Gamepad API) + Mobile (multi-touch stick & 4-button pad)
 */
(() => {
  'use strict';

  // Bitmasks matching wasm/geolith_wasm.c
  const BTN = {
    UP:      1 << 0,
    DOWN:    1 << 1,
    LEFT:    1 << 2,
    RIGHT:   1 << 3,
    A:       1 << 4,
    B:       1 << 5,
    C:       1 << 6,
    D:       1 << 7,
    START:   1 << 8,
    SELECT:  1 << 9,
    COIN:    1 << 10,
    SERVICE: 1 << 11,
    TEST:    1 << 12,
  };

  // Keyboard mapping using physical key codes (works on both AZERTY & QWERTY)
  const KEY_MAP = {
    ArrowUp:    BTN.UP,
    KeyW:       BTN.UP,
    ArrowDown:  BTN.DOWN,
    KeyS:       BTN.DOWN,
    ArrowLeft:  BTN.LEFT,
    KeyA:       BTN.LEFT,
    ArrowRight: BTN.RIGHT,
    KeyD:       BTN.RIGHT,

    KeyJ:       BTN.A,
    KeyZ:       BTN.A,
    KeyK:       BTN.B,
    KeyX:       BTN.B,
    KeyL:       BTN.C,
    KeyC:       BTN.C,
    KeyI:       BTN.D,
    KeyV:       BTN.D,

    Enter:      BTN.START,
    Space:      BTN.START,
    Digit1:     BTN.START,

    ShiftRight: BTN.COIN,
    ShiftLeft:  BTN.COIN,
    Backspace:  BTN.COIN,
    Digit5:     BTN.COIN,
  };

  const SAMPLE_RATE = 44100;
  const OPEN_BIOS_URL = 'bios/neogeo-nullbios.zip';
  const DEMOS_URL = 'roms/demos.json';

  // DOM elements
  const canvas = document.getElementById('screen');
  const ctx = canvas.getContext('2d', { alpha: false });
  const screenWrapper = document.getElementById('screen-wrapper');
  const screenOverlay = document.getElementById('screen-overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayDesc = document.getElementById('overlay-desc');
  const arcadeStage = document.getElementById('arcade-stage');

  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('status-text');
  const biosBadge = document.getElementById('bios-badge');
  const fpsCounter = document.getElementById('fps-counter');

  const btnQuickStart = document.getElementById('btn-quick-start');
  const btnLoadDemo = document.getElementById('btn-load-demo');
  const selectDemo = document.getElementById('select-demo');
  const demoDesc = document.getElementById('demo-desc');

  const inputRom = document.getElementById('input-rom');
  const inputRomOverlay = document.getElementById('input-rom-overlay');
  const inputBios = document.getElementById('input-bios');
  const btnResetBios = document.getElementById('btn-reset-bios');
  const dropzone = document.getElementById('dropzone');

  const btnAudio = document.getElementById('btn-audio');
  const btnCrt = document.getElementById('btn-crt');
  const btnTouchToggle = document.getElementById('btn-touch-toggle');
  const btnFullscreen = document.getElementById('btn-fullscreen');
  const btnPause = document.getElementById('btn-pause');
  const btnReset = document.getElementById('btn-reset');
  const btnSaveState = document.getElementById('btn-save-state');
  const btnLoadState = document.getElementById('btn-load-state');

  const selectSystem = document.getElementById('select-system');
  const selectRegion = document.getElementById('select-region');
  const chkFreeplay = document.getElementById('chk-freeplay');

  const touchControls = document.getElementById('touch-controls');
  const virtualStick = document.getElementById('virtual-stick');
  const stickPuck = document.getElementById('stick-puck');

  // Emulator state
  let Module = null;
  let openBiosBytes = null;
  let customBiosBytes = null;
  let customBiosName = null;
  let currentRomBytes = null;
  let currentRomName = null;
  let demos = [];

  let running = false;
  let paused = false;
  let rafId = 0;
  let lastFrameTime = 0;
  let accumulator = 0;
  let fpsFrames = 0;
  let fpsLastCheck = performance.now();

  let imageData = ctx.createImageData(320, 224);
  let savedStateBuffer = null;

  // Input masks (combined every frame)
  let keyboardMask = 0;
  let touchStickMask = 0;
  let touchButtonsMask = 0;

  // Audio ring buffer (interleaved stereo Float32)
  const RING_FRAMES = 8192;
  const ringL = new Float32Array(RING_FRAMES);
  const ringR = new Float32Array(RING_FRAMES);
  let ringRead = 0;
  let ringWrite = 0;
  let audioCtx = null;
  let audioNode = null;
  let audioMuted = false;

  function setStatus(text, mode = 'idle') {
    statusText.textContent = text;
    statusDot.className = 'status-dot ' + mode;
  }

  function isTouchDevice() {
    return window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0;
  }

  function setTouchControlsVisible(visible) {
    touchControls.classList.toggle('visible', visible);
    btnTouchToggle.classList.toggle('active', visible);
  }

  // Audio setup (unlocked on first user interaction for iOS/Android)
  function ensureAudio() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return;
    }
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;

    audioCtx = new AudioContextCtor({ sampleRate: SAMPLE_RATE });
    // ScriptProcessorNode ensures universal support on iOS Safari, Android Chrome & GitHub Pages
    audioNode = audioCtx.createScriptProcessor(1024, 0, 2);
    audioNode.onaudioprocess = (ev) => {
      const outL = ev.outputBuffer.getChannelData(0);
      const outR = ev.outputBuffer.getChannelData(1);
      const len = outL.length;

      if (audioMuted || !running || paused) {
        outL.fill(0);
        outR.fill(0);
        return;
      }

      for (let i = 0; i < len; i++) {
        if (ringRead !== ringWrite) {
          outL[i] = ringL[ringRead];
          outR[i] = ringR[ringRead];
          ringRead = (ringRead + 1) & (RING_FRAMES - 1);
        } else {
          outL[i] = 0;
          outR[i] = 0;
        }
      }
    };
    audioNode.connect(audioCtx.destination);
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function pushAudioFromWasm() {
    if (!Module || audioMuted) return;
    const totalSamples = Module._neogeo_get_audio_samples();
    if (totalSamples <= 0) return;

    const ptr = Module._neogeo_get_audio_ptr();
    const startIdx = ptr >> 1; // int16 offset
    const frames = totalSamples >> 1;
    const heap16 = Module.HEAP16;

    for (let i = 0; i < frames; i++) {
      const nextWrite = (ringWrite + 1) & (RING_FRAMES - 1);
      if (nextWrite === ringRead) {
        // Drop oldest sample on buffer overflow to avoid latency drift
        ringRead = (ringRead + 1) & (RING_FRAMES - 1);
      }
      ringL[ringWrite] = heap16[startIdx + (i << 1)] / 32768.0;
      ringR[ringWrite] = heap16[startIdx + (i << 1) + 1] / 32768.0;
      ringWrite = nextWrite;
    }
  }

  function pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let p1 = 0;
    let p2 = 0;

    for (let idx = 0; idx < pads.length && idx < 2; idx++) {
      const gp = pads[idx];
      if (!gp) continue;
      let mask = 0;

      // D-pad & left analog stick
      const axX = gp.axes[0] || 0;
      const axY = gp.axes[1] || 0;
      if (axY < -0.4 || gp.buttons[12]?.pressed) mask |= BTN.UP;
      if (axY >  0.4 || gp.buttons[13]?.pressed) mask |= BTN.DOWN;
      if (axX < -0.4 || gp.buttons[14]?.pressed) mask |= BTN.LEFT;
      if (axX >  0.4 || gp.buttons[15]?.pressed) mask |= BTN.RIGHT;

      // Standard gamepad buttons -> Neo Geo A / B / C / D
      if (gp.buttons[0]?.pressed) mask |= BTN.A;      // Cross / A
      if (gp.buttons[1]?.pressed) mask |= BTN.B;      // Circle / B
      if (gp.buttons[2]?.pressed) mask |= BTN.C;      // Square / X
      if (gp.buttons[3]?.pressed) mask |= BTN.D;      // Triangle / Y
      if (gp.buttons[8]?.pressed) mask |= BTN.COIN | BTN.SELECT;
      if (gp.buttons[9]?.pressed) mask |= BTN.START;

      if (idx === 0) p1 = mask;
      else p2 = mask;
    }

    return [p1, p2];
  }

  function updateInputs() {
    if (!Module) return;
    const [gp1, gp2] = pollGamepad();
    const p1 = keyboardMask | touchStickMask | touchButtonsMask | gp1;
    Module._neogeo_set_input(0, p1);
    Module._neogeo_set_input(1, gp2);
  }

  function stepFrame() {
    updateInputs();
    Module._neogeo_run_frame();

    const framePtr = Module._neogeo_get_frame_ptr();
    const w = Module._neogeo_get_width();
    const h = Module._neogeo_get_height();
    const frameBytes = Module.HEAPU8.subarray(framePtr, framePtr + w * h * 4);
    imageData.data.set(frameBytes);
    ctx.putImageData(imageData, 0, 0);

    pushAudioFromWasm();
  }

  function mainLoop(now) {
    rafId = requestAnimationFrame(mainLoop);
    if (!running || paused) {
      lastFrameTime = now;
      return;
    }

    const targetFps = Number(selectSystem.value) === 1 ? 59.185606 : 59.599484;
    const frameDuration = 1000 / targetFps;
    const dt = Math.min(now - lastFrameTime, 100);
    lastFrameTime = now;
    accumulator += dt;

    let steps = 0;
    while (accumulator >= frameDuration && steps < 3) {
      stepFrame();
      accumulator -= frameDuration;
      steps++;
      fpsFrames++;
    }

    if (now - fpsLastCheck >= 500) {
      const fps = Math.round((fpsFrames * 1000) / (now - fpsLastCheck));
      fpsCounter.textContent = `${fps} FPS`;
      fpsFrames = 0;
      fpsLastCheck = now;
    }
  }

  function bootCartridge(romBytes, romLabel) {
    if (!Module) {
      setStatus('Cœur WebAssembly non chargé', 'error');
      return false;
    }

    const biosBytes = customBiosBytes || openBiosBytes;
    if (!biosBytes) {
      setStatus('BIOS introuvable', 'error');
      return false;
    }

    ensureAudio();
    ringRead = 0;
    ringWrite = 0;

    const biosPtr = Module._malloc(biosBytes.length);
    const romPtr = Module._malloc(romBytes.length);
    if (!biosPtr || !romPtr) {
      if (biosPtr) Module._free(biosPtr);
      if (romPtr) Module._free(romPtr);
      setStatus('Mémoire WebAssembly insuffisante', 'error');
      return false;
    }

    Module.HEAPU8.set(biosBytes, biosPtr);
    Module.HEAPU8.set(romBytes, romPtr);

    const sysType = Number(selectSystem.value);
    const region = Number(selectRegion.value);
    Module._neogeo_set_freeplay(chkFreeplay.checked ? 1 : 0);

    const ok = Module._neogeo_load(
      biosPtr,
      biosBytes.length,
      romPtr,
      romBytes.length,
      sysType,
      region
    );

    Module._free(biosPtr);
    Module._free(romPtr);

    if (!ok) {
      const errPtr = Module._neogeo_get_last_error();
      const errMsg = errPtr ? Module.UTF8ToString(errPtr) : 'Erreur inconnue';
      setStatus(`Erreur : ${errMsg}`, 'error');
      overlayTitle.textContent = 'Impossible de démarrer la cartouche';
      overlayDesc.textContent = errMsg;
      screenOverlay.classList.remove('hidden');
      running = false;
      return false;
    }

    currentRomBytes = romBytes;
    currentRomName = romLabel;
    savedStateBuffer = null;
    running = true;
    paused = false;
    lastFrameTime = performance.now();
    accumulator = 0;

    screenOverlay.classList.add('hidden');
    btnPause.disabled = false;
    btnPause.textContent = '⏸ Pause';
    btnReset.disabled = false;
    btnSaveState.disabled = false;
    btnLoadState.disabled = true;

    const sysLabel = sysType === 1 ? 'MVS' : 'AES';
    setStatus(`${romLabel} (${sysLabel})`, 'running');
    return true;
  }

  async function loadDemoByIndex(index) {
    const demo = demos[index];
    if (!demo) return;
    setStatus(`Téléchargement de ${demo.title}…`, 'idle');
    try {
      const res = await fetch(demo.file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      bootCartridge(buf, demo.title);
    } catch (err) {
      setStatus(`Échec chargement démo : ${err.message}`, 'error');
    }
  }

  async function handleRomFile(file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.neo')) {
      setStatus('Format attendu : cartouche .neo (utilisez tools/zip_to_neo.py pour convertir un .zip)', 'error');
      return;
    }
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      bootCartridge(buf, file.name);
    } catch (err) {
      setStatus(`Lecture fichier échouée : ${err.message}`, 'error');
    }
  }

  async function handleBiosFile(file) {
    if (!file) return;
    try {
      customBiosBytes = new Uint8Array(await file.arrayBuffer());
      customBiosName = file.name;
      biosBadge.textContent = `BIOS : ${file.name} (local)`;
      biosBadge.classList.remove('pill-free');
      if (currentRomBytes) {
        bootCartridge(currentRomBytes, currentRomName);
      } else {
        setStatus(`BIOS local chargé : ${file.name}`, 'idle');
      }
    } catch (err) {
      setStatus(`Lecture BIOS échouée : ${err.message}`, 'error');
    }
  }

  // Virtual Joystick (multi-touch pointer tracking)
  function setupVirtualStick() {
    let activePointerId = null;
    const maxRadius = 42;
    const deadzone = 12;

    function updateStick(clientX, clientY) {
      const rect = virtualStick.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;

      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }

      stickPuck.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;

      let mask = 0;
      if (dist > deadzone) {
        const angle = Math.atan2(dy, dx); // -PI..PI
        // 8-way directional sectors (each 45 deg, overlapping diagonals nicely)
        if (Math.cos(angle) > 0.38)  mask |= BTN.RIGHT;
        if (Math.cos(angle) < -0.38) mask |= BTN.LEFT;
        if (Math.sin(angle) > 0.38)  mask |= BTN.DOWN;
        if (Math.sin(angle) < -0.38) mask |= BTN.UP;
      }
      touchStickMask = mask;
    }

    function releaseStick() {
      activePointerId = null;
      touchStickMask = 0;
      stickPuck.style.transform = 'translate(0px, 0px)';
    }

    virtualStick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudio();
      activePointerId = e.pointerId;
      virtualStick.setPointerCapture(e.pointerId);
      updateStick(e.clientX, e.clientY);
    });

    virtualStick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      e.preventDefault();
      updateStick(e.clientX, e.clientY);
    });

    virtualStick.addEventListener('pointerup', (e) => {
      if (e.pointerId !== activePointerId) return;
      e.preventDefault();
      releaseStick();
    });

    virtualStick.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== activePointerId) return;
      releaseStick();
    });
  }

  // Multi-touch buttons (supports simultaneous A+B, thumb slides, Start/Coin)
  function setupTouchButtons() {
    const pointerToBtn = new Map();
    const buttons = Array.from(document.querySelectorAll('[data-btn]'));

    function recomputeButtons() {
      let mask = 0;
      const activeNames = new Set(pointerToBtn.values());
      for (const name of activeNames) {
        if (name === 'COIN') {
          mask |= BTN.COIN | BTN.SELECT;
        } else if (BTN[name]) {
          mask |= BTN[name];
        }
      }
      touchButtonsMask = mask;

      for (const el of buttons) {
        el.classList.toggle('pressed', activeNames.has(el.dataset.btn));
      }
    }

    for (const el of buttons) {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        ensureAudio();
        el.setPointerCapture(e.pointerId);
        pointerToBtn.set(e.pointerId, el.dataset.btn);
        recomputeButtons();
      });

      const release = (e) => {
        if (!pointerToBtn.has(e.pointerId)) return;
        e.preventDefault();
        pointerToBtn.delete(e.pointerId);
        recomputeButtons();
      };

      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  // Keyboard bindings
  function setupKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
      const bit = KEY_MAP[e.code];
      if (bit) {
        e.preventDefault();
        ensureAudio();
        keyboardMask |= bit;
      }
    });

    window.addEventListener('keyup', (e) => {
      const bit = KEY_MAP[e.code];
      if (bit) {
        e.preventDefault();
        keyboardMask &= ~bit;
      }
    });

    window.addEventListener('blur', () => {
      keyboardMask = 0;
    });
  }

  // UI Events
  function setupUI() {
    setTouchControlsVisible(isTouchDevice());

    btnTouchToggle.addEventListener('click', () => {
      setTouchControlsVisible(!touchControls.classList.contains('visible'));
    });

    btnCrt.addEventListener('click', () => {
      const on = !screenWrapper.classList.contains('crt-on');
      screenWrapper.classList.toggle('crt-on', on);
      btnCrt.classList.toggle('active', on);
    });

    btnAudio.addEventListener('click', () => {
      ensureAudio();
      audioMuted = !audioMuted;
      btnAudio.innerHTML = audioMuted
        ? '🔇 <span class="btn-label">Muet</span>'
        : '🔊 <span class="btn-label">Son</span>';
      btnAudio.classList.toggle('active', !audioMuted);
    });
    btnAudio.classList.add('active');

    btnFullscreen.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        const target = arcadeStage.requestFullscreen ? arcadeStage : screenWrapper;
        target.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    btnPause.addEventListener('click', () => {
      if (!running) return;
      paused = !paused;
      btnPause.textContent = paused ? '▶ Reprendre' : '⏸ Pause';
      setStatus(paused ? `${currentRomName} (Pause)` : `${currentRomName}`, paused ? 'idle' : 'running');
    });

    btnReset.addEventListener('click', () => {
      if (!running || !Module) return;
      Module._neogeo_reset(1);
      setStatus(`${currentRomName} (Redémarré)`, 'running');
    });

    btnSaveState.addEventListener('click', () => {
      if (!running || !Module) return;
      const size = Module._neogeo_state_size();
      const ptr = Module._neogeo_state_save();
      if (size > 0 && ptr) {
        savedStateBuffer = new Uint8Array(Module.HEAPU8.subarray(ptr, ptr + size));
        btnLoadState.disabled = false;
        setStatus(`État sauvegardé (${Math.round(size / 1024)} Ko)`, 'running');
      }
    });

    btnLoadState.addEventListener('click', () => {
      if (!running || !Module || !savedStateBuffer) return;
      const ptr = Module._malloc(savedStateBuffer.length);
      if (!ptr) return;
      Module.HEAPU8.set(savedStateBuffer, ptr);
      const ok = Module._neogeo_state_load(ptr);
      Module._free(ptr);
      setStatus(ok ? 'État restauré' : 'Échec restauration état', ok ? 'running' : 'error');
    });

    selectSystem.addEventListener('change', () => {
      if (currentRomBytes) bootCartridge(currentRomBytes, currentRomName);
    });

    selectRegion.addEventListener('change', () => {
      if (currentRomBytes) bootCartridge(currentRomBytes, currentRomName);
    });

    chkFreeplay.addEventListener('change', () => {
      if (Module) Module._neogeo_set_freeplay(chkFreeplay.checked ? 1 : 0);
    });

    selectDemo.addEventListener('change', () => {
      const demo = demos[Number(selectDemo.value)];
      demoDesc.textContent = demo ? demo.description : '';
    });

    btnLoadDemo.addEventListener('click', () => {
      loadDemoByIndex(Number(selectDemo.value) || 0);
    });

    btnQuickStart.addEventListener('click', () => {
      loadDemoByIndex(Number(selectDemo.value) || 0);
    });

    inputRom.addEventListener('change', (e) => handleRomFile(e.target.files?.[0]));
    inputRomOverlay.addEventListener('change', (e) => handleRomFile(e.target.files?.[0]));
    inputBios.addEventListener('change', (e) => handleBiosFile(e.target.files?.[0]));

    btnResetBios.addEventListener('click', () => {
      customBiosBytes = null;
      customBiosName = null;
      biosBadge.textContent = 'BIOS : ngdevkit nullbios (LGPL v3)';
      biosBadge.classList.add('pill-free');
      if (currentRomBytes) {
        bootCartridge(currentRomBytes, currentRomName);
      } else {
        setStatus('BIOS libre restauré', 'idle');
      }
    });

    // Drag & Drop .neo files
    for (const evName of ['dragenter', 'dragover']) {
      dropzone.addEventListener(evName, (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
    }
    for (const evName of ['dragleave', 'drop']) {
      dropzone.addEventListener(evName, (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
      });
    }
    dropzone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) handleRomFile(file);
    });
  }

  // Bootstrap WASM + Open BIOS + Demo manifest
  async function bootstrap() {
    setupUI();
    setupKeyboard();
    setupVirtualStick();
    setupTouchButtons();

    try {
      if (typeof window.createGeolithModule !== 'function') {
        throw new Error('core/geolith.js manquant — exécutez le workflow GitHub Actions ou ./wasm/build_wasm.sh');
      }

      setStatus('Chargement de Geolith WebAssembly…', 'idle');
      Module = await window.createGeolithModule();
      if (!Module._neogeo_init(SAMPLE_RATE)) {
        throw new Error('Échec initialisation neogeo_init');
      }

      setStatus('Chargement du BIOS libre ngdevkit nullbios…', 'idle');
      const biosRes = await fetch(OPEN_BIOS_URL);
      if (!biosRes.ok) {
        throw new Error(`Impossible de charger ${OPEN_BIOS_URL} (HTTP ${biosRes.status})`);
      }
      openBiosBytes = new Uint8Array(await biosRes.arrayBuffer());

      // Load demos manifest
      try {
        const demoRes = await fetch(DEMOS_URL);
        if (demoRes.ok) {
          demos = await demoRes.json();
        }
      } catch {
        demos = [];
      }

      selectDemo.innerHTML = '';
      if (demos.length > 0) {
        demos.forEach((d, i) => {
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = d.title;
          selectDemo.appendChild(opt);
        });
        demoDesc.textContent = demos[0].description || '';
        btnQuickStart.textContent = `▶ Lancer ${demos[0].title}`;
        btnLoadDemo.disabled = false;
        btnQuickStart.disabled = false;
      } else {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'Aucune démo intégrée (chargez un fichier .neo)';
        selectDemo.appendChild(opt);
      }

      overlayTitle.textContent = 'Prêt à jouer !';
      overlayDesc.innerHTML =
        'BIOS libre <strong>ngdevkit nullbios</strong> chargé (' +
        Math.round(openBiosBytes.length / 1024) +
        ' Ko). Lancez une démo homebrew ou chargez votre propre cartouche <code>.neo</code>.';
      setStatus('Prêt — BIOS libre chargé', 'idle');

      rafId = requestAnimationFrame(mainLoop);
    } catch (err) {
      console.error(err);
      overlayTitle.textContent = 'Erreur d’initialisation';
      overlayDesc.textContent = err.message;
      setStatus(err.message, 'error');
    }
  }

  bootstrap();
})();
