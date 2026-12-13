/*
 * Neo Geo Web Emulator — Frontend Controller
 * Auto-launches default cartridge fullscreen with touch controls enabled by default.
 * Drives Geolith WebAssembly core + open-source ngdevkit nullbios.
 */
(() => {
  'use strict';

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

  // Physical key codes (AZERTY + QWERTY friendly)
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
  const arcadeRoot = document.getElementById('arcade-stage');
  const canvas = document.getElementById('screen');
  const ctx = canvas.getContext('2d', { alpha: false });
  const screenWrapper = document.getElementById('screen-wrapper');
  const screenOverlay = document.getElementById('screen-overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayDesc = document.getElementById('overlay-desc');
  const overlayActions = document.getElementById('overlay-actions');
  const audioUnlockBanner = document.getElementById('audio-unlock-banner');
  const xboxHintBanner = document.getElementById('xbox-hint-banner');
  const btnXboxHintClose = document.getElementById('btn-xbox-hint-close');
  const gamepadBadge = document.getElementById('gamepad-badge');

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
  const btnTouchToggle = document.getElementById('btn-touch-toggle');
  const btnFullscreen = document.getElementById('btn-fullscreen');
  const btnDrawer = document.getElementById('btn-drawer');
  const btnDrawerClose = document.getElementById('btn-drawer-close');
  const drawerBackdrop = document.getElementById('drawer-backdrop');
  const settingsDrawer = document.getElementById('settings-drawer');

  const btnPause = document.getElementById('btn-pause');
  const btnReset = document.getElementById('btn-reset');
  const btnSaveState = document.getElementById('btn-save-state');
  const btnLoadState = document.getElementById('btn-load-state');

  const selectSystem = document.getElementById('select-system');
  const selectRegion = document.getElementById('select-region');
  const selectFrameskip = document.getElementById('select-frameskip');
  const selectSprlimit = document.getElementById('select-sprlimit');
  const chkFreeplay = document.getElementById('chk-freeplay');
  const chkCrt = document.getElementById('chk-crt');

  const virtualStick = document.getElementById('virtual-stick');
  const stickPuck = document.getElementById('stick-puck');

  // Emulator state
  let Module = null;
  let openBiosBytes = null;
  let customBiosBytes = null;
  let currentRomBytes = null;
  let currentRomName = null;
  let demos = [];

  let running = false;
  let paused = false;
  let lastFrameTime = 0;
  let accumulator = 0;
  let fpsRendered = 0;
  let fpsSkipped = 0;
  let fpsLastCheck = performance.now();

  // Auto-frameskip state
  const MAX_AUTO_SKIP = 4;
  let frameskipMode = 'auto'; // 'auto' | '0' | '1' | '2'
  let consecutiveSkips = 0;
  let fixedSkipCounter = 0;
  let emaRenderMs = 8.0;

  const imageData = ctx.createImageData(320, 224);
  let savedStateBuffer = null;

  // Platform & Xbox / Gamepad detection
  const isXbox = /xbox/i.test(navigator.userAgent || '');
  const isTouchDevice = !isXbox && ((navigator.maxTouchPoints > 0) || ('ontouchstart' in window));
  let gamepadsConnected = 0;
  let xboxHintDismissed = false;
  let hudHideTimer = null;

  // Gamepad UI navigation state (LB+RB toggles settings drawer, D-Pad/A/B navigates inside)
  let prevMenuCombo = false;
  let drawerNavPrev = 0;
  let drawerNavLastMove = 0;
  let drawerFocusIdx = -1;

  // Input masks
  let keyboardMask = 0;
  let touchStickMask = 0;
  let touchButtonsMask = 0;
  let lastGamepadP1 = 0;
  let lastGamepadP2 = 0;

  // Audio ring buffer
  const RING_FRAMES = 8192;
  const ringL = new Float32Array(RING_FRAMES);
  const ringR = new Float32Array(RING_FRAMES);
  let ringRead = 0;
  let ringWrite = 0;
  let audioCtx = null;
  let audioNode = null;
  let audioMuted = false;

  // Expose lightweight telemetry for automated tests / debugging
  window.__neogeoState = {
    get running() { return running; },
    get paused() { return paused; },
    get rom() { return currentRomName; },
    get inputMask() { return keyboardMask | touchStickMask | touchButtonsMask | lastGamepadP1; },
    get p2InputMask() { return lastGamepadP2; },
    get frameskipMode() { return frameskipMode; },
    get isXbox() { return isXbox; },
    get gamepadsConnected() { return gamepadsConnected; },
    get touchEnabled() { return arcadeRoot.classList.contains('touch-enabled'); },
    get drawerOpen() { return settingsDrawer.classList.contains('open'); },
    framesRendered: 0,
    framesSkipped: 0,
  };

  function setStatus(text, mode = 'idle') {
    statusText.textContent = text;
    statusDot.className = 'status-dot ' + mode;
  }

  function setTouchEnabled(enabled) {
    arcadeRoot.classList.toggle('touch-enabled', enabled);
    btnTouchToggle.classList.toggle('active', enabled);
  }

  function showHudTemporarily() {
    arcadeRoot.classList.remove('hud-hidden');
    if (hudHideTimer) {
      clearTimeout(hudHideTimer);
      hudHideTimer = null;
    }
    if ((isXbox || gamepadsConnected > 0) && !arcadeRoot.classList.contains('touch-enabled') && !settingsDrawer.classList.contains('open')) {
      hudHideTimer = setTimeout(() => {
        if (!settingsDrawer.classList.contains('open') && running && (isXbox || gamepadsConnected > 0)) {
          arcadeRoot.classList.add('hud-hidden');
        }
      }, 4500);
    }
  }

  function getDrawerFocusables() {
    return Array.from(
      settingsDrawer.querySelectorAll('button:not(:disabled), select:not(:disabled), input[type="checkbox"]:not(:disabled), label.file-btn')
    ).filter((el) => el.offsetParent !== null);
  }

  function clearDrawerGpFocus() {
    settingsDrawer.querySelectorAll('.gp-focus').forEach((el) => el.classList.remove('gp-focus'));
    drawerFocusIdx = -1;
  }

  function focusDrawerItem(index) {
    const items = getDrawerFocusables();
    if (!items.length) return;
    clearDrawerGpFocus();
    drawerFocusIdx = ((index % items.length) + items.length) % items.length;
    const target = items[drawerFocusIdx];
    target.classList.add('gp-focus');
    target.focus({ preventScroll: false });
    target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function setDrawerOpen(open) {
    settingsDrawer.classList.toggle('open', open);
    settingsDrawer.setAttribute('aria-hidden', open ? 'false' : 'true');
    drawerBackdrop.classList.toggle('hidden', !open);
    if (open) {
      arcadeRoot.classList.remove('hud-hidden');
      if (hudHideTimer) { clearTimeout(hudHideTimer); hudHideTimer = null; }
      if (gamepadsConnected > 0 || isXbox) {
        focusDrawerItem(0);
      }
    } else {
      clearDrawerGpFocus();
      showHudTemporarily();
    }
  }

  function requestBrowserFullscreen() {
    if (document.fullscreenElement) return;
    const el = arcadeRoot;
    const fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (typeof fn === 'function') {
      try {
        const res = fn.call(el);
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        // Ignore on browsers (e.g., iOS Safari) that disallow element fullscreen
      }
    }
  }

  function ensureAudio() {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;

    if (!audioCtx) {
      try {
        audioCtx = new AudioContextCtor({ sampleRate: SAMPLE_RATE });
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
      } catch {
        return;
      }
    }

    if (audioCtx.state === 'suspended') {
      audioCtx.resume().then(() => {
        audioUnlockBanner.classList.add('hidden');
      }).catch(() => {});
    } else {
      audioUnlockBanner.classList.add('hidden');
    }
  }

  function pushAudioFromWasm() {
    if (!Module || audioMuted) return;
    const totalSamples = Module._neogeo_get_audio_samples();
    if (totalSamples <= 0) return;

    const ptr = Module._neogeo_get_audio_ptr();
    const startIdx = ptr >> 1;
    const frames = totalSamples >> 1;
    const heap16 = Module.HEAP16;

    for (let i = 0; i < frames; i++) {
      const nextWrite = (ringWrite + 1) & (RING_FRAMES - 1);
      if (nextWrite === ringRead) {
        ringRead = (ringRead + 1) & (RING_FRAMES - 1);
      }
      ringL[ringWrite] = heap16[startIdx + (i << 1)] / 32768.0;
      ringR[ringWrite] = heap16[startIdx + (i << 1) + 1] / 32768.0;
      ringWrite = nextWrite;
    }
  }

  function updateGamepadBadge(count) {
    if (count === gamepadsConnected) return;
    gamepadsConnected = count;
    if (count > 0) {
      gamepadBadge.textContent = count >= 2 ? '🎮 2P' : '🎮 1P';
      gamepadBadge.classList.remove('hidden');
      if (!isTouchDevice) {
        setTouchEnabled(false);
        showHudTemporarily();
      }
    } else {
      gamepadBadge.classList.add('hidden');
      arcadeRoot.classList.remove('hud-hidden');
    }
  }

  function readPadMask(gp) {
    let mask = 0;
    const axX = gp.axes[0] || 0;
    const axY = gp.axes[1] || 0;
    const dz = 0.28;
    if (axY < -dz || gp.buttons[12]?.pressed) mask |= BTN.UP;
    if (axY >  dz || gp.buttons[13]?.pressed) mask |= BTN.DOWN;
    if (axX < -dz || gp.buttons[14]?.pressed) mask |= BTN.LEFT;
    if (axX >  dz || gp.buttons[15]?.pressed) mask |= BTN.RIGHT;

    if (gp.buttons[0]?.pressed) mask |= BTN.A;
    if (gp.buttons[1]?.pressed) mask |= BTN.B;
    if (gp.buttons[2]?.pressed) mask |= BTN.C;
    if (gp.buttons[3]?.pressed) mask |= BTN.D;
    if (gp.buttons[8]?.pressed) mask |= BTN.COIN | BTN.SELECT;
    if (gp.buttons[9]?.pressed) mask |= BTN.START;
    return mask;
  }

  function handleDrawerGamepad(mask) {
    const now = performance.now();
    const rising = mask & ~drawerNavPrev;
    const dirHeld = mask & (BTN.UP | BTN.DOWN | BTN.LEFT | BTN.RIGHT);
    const repeatOk = dirHeld && (now - drawerNavLastMove > 180);
    drawerNavPrev = mask;

    const act = rising | (repeatOk ? dirHeld : 0);
    if (!act) return;

    if (act & BTN.UP) {
      drawerNavLastMove = now;
      focusDrawerItem(drawerFocusIdx <= 0 ? getDrawerFocusables().length - 1 : drawerFocusIdx - 1);
    } else if (act & BTN.DOWN) {
      drawerNavLastMove = now;
      focusDrawerItem(drawerFocusIdx + 1);
    } else if (act & (BTN.LEFT | BTN.RIGHT)) {
      const items = getDrawerFocusables();
      const el = items[drawerFocusIdx];
      if (el && el.tagName === 'SELECT') {
        drawerNavLastMove = now;
        const delta = (act & BTN.RIGHT) ? 1 : -1;
        el.selectedIndex = (el.selectedIndex + el.options.length + delta) % el.options.length;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else if (rising & BTN.A) {
      const items = getDrawerFocusables();
      const el = items[drawerFocusIdx];
      if (el) {
        if (el.tagName === 'SELECT') {
          el.selectedIndex = (el.selectedIndex + 1) % el.options.length;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          el.click();
        }
      }
    } else if (rising & BTN.B) {
      setDrawerOpen(false);
    }
  }

  function pollGamepad() {
    const raw = navigator.getGamepads ? navigator.getGamepads() : [];
    const connected = [];
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] && raw[i].connected) connected.push(raw[i]);
    }
    updateGamepadBadge(connected.length);

    let p1 = 0;
    let p2 = 0;
    let menuCombo = false;

    if (connected[0]) {
      p1 = readPadMask(connected[0]);
      if (connected[0].buttons[4]?.pressed && connected[0].buttons[5]?.pressed) {
        menuCombo = true;
      }
    }
    if (connected[1]) {
      p2 = readPadMask(connected[1]);
      if (connected[1].buttons[4]?.pressed && connected[1].buttons[5]?.pressed) {
        menuCombo = true;
      }
    }

    // LB + RB toggles emulator Settings Drawer on Xbox / Gamepad
    if (menuCombo && !prevMenuCombo) {
      setDrawerOpen(!settingsDrawer.classList.contains('open'));
    }
    prevMenuCombo = menuCombo;

    if (p1 !== 0 || p2 !== 0) {
      ensureAudio();
      if (!xboxHintDismissed && xboxHintBanner && !xboxHintBanner.classList.contains('hidden')) {
        xboxHintDismissed = true;
        xboxHintBanner.classList.add('hidden');
      }
      if (!settingsDrawer.classList.contains('open') && !arcadeRoot.classList.contains('hud-hidden') && !hudHideTimer) {
        showHudTemporarily();
      }
    }

    lastGamepadP1 = p1;
    lastGamepadP2 = p2;
    return [p1, p2];
  }

  function updateInputs() {
    if (!Module) return;
    const [gp1, gp2] = pollGamepad();
    if (settingsDrawer.classList.contains('open')) {
      handleDrawerGamepad(gp1 | gp2);
      Module._neogeo_set_input(0, 0);
      Module._neogeo_set_input(1, 0);
      return;
    }
    drawerNavPrev = 0;
    const p1 = keyboardMask | touchStickMask | touchButtonsMask | gp1;
    Module._neogeo_set_input(0, p1);
    Module._neogeo_set_input(1, gp2);
  }

  function stepFrame(skipVideo = false) {
    updateInputs();
    const t0 = performance.now();
    if (typeof Module._neogeo_run_frame_ex === 'function') {
      Module._neogeo_run_frame_ex(skipVideo ? 1 : 0);
    } else {
      Module._neogeo_run_frame();
      skipVideo = false;
    }

    if (!skipVideo) {
      const framePtr = Module._neogeo_get_frame_ptr();
      const w = Module._neogeo_get_width();
      const h = Module._neogeo_get_height();
      const frameBytes = Module.HEAPU8.subarray(framePtr, framePtr + w * h * 4);
      imageData.data.set(frameBytes);
      ctx.putImageData(imageData, 0, 0);
      window.__neogeoState.framesRendered++;
      fpsRendered++;

      const elapsed = performance.now() - t0;
      emaRenderMs = emaRenderMs * 0.85 + elapsed * 0.15;
    } else {
      window.__neogeoState.framesSkipped++;
      fpsSkipped++;
    }

    pushAudioFromWasm();
  }

  function mainLoop(now) {
    requestAnimationFrame(mainLoop);
    if (!running) {
      lastFrameTime = now;
      return;
    }
    if (paused) {
      const [gp1, gp2] = pollGamepad();
      if (settingsDrawer.classList.contains('open')) {
        handleDrawerGamepad(gp1 | gp2);
      }
      lastFrameTime = now;
      return;
    }

    const targetFps = Number(selectSystem.value) === 1 ? 59.185606 : 59.599484;
    const frameDuration = 1000 / targetFps;
    const dt = Math.min(now - lastFrameTime, 120);
    lastFrameTime = now;
    accumulator += dt;

    const maxSteps = frameskipMode === 'auto' ? (MAX_AUTO_SKIP + 1) : 3;
    let steps = 0;

    while (accumulator >= frameDuration && steps < maxSteps) {
      const remainingAfter = accumulator - frameDuration;
      let skipVideo = false;

      if (frameskipMode === 'auto') {
        const behindSchedule = remainingAfter >= frameDuration && steps < maxSteps - 1;
        const cpuOverloaded = emaRenderMs > frameDuration * 0.90 && consecutiveSkips < MAX_AUTO_SKIP;
        if ((behindSchedule || cpuOverloaded) && consecutiveSkips < MAX_AUTO_SKIP) {
          skipVideo = true;
          consecutiveSkips++;
        } else {
          consecutiveSkips = 0;
        }
      } else {
        const fixedN = Number(frameskipMode) || 0;
        if (fixedN > 0) {
          skipVideo = fixedSkipCounter < fixedN;
          fixedSkipCounter = (fixedSkipCounter + 1) % (fixedN + 1);
        }
      }

      stepFrame(skipVideo);
      accumulator -= frameDuration;
      steps++;
    }

    // Prevent spiral of death if tab was backgrounded or device stalled badly
    if (accumulator > frameDuration * 3) {
      accumulator = 0;
    }

    if (now - fpsLastCheck >= 500) {
      const elapsedSec = (now - fpsLastCheck) / 1000;
      const drawFps = Math.round(fpsRendered / elapsedSec);
      const skipFps = Math.round(fpsSkipped / elapsedSec);
      fpsCounter.textContent = skipFps > 0 ? `${drawFps} FPS · FS` : `${drawFps} FPS`;
      fpsRendered = 0;
      fpsSkipped = 0;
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
    if (typeof Module._neogeo_set_sprlimit === 'function') {
      Module._neogeo_set_sprlimit(Number(selectSprlimit.value) || 381);
    }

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
      overlayActions.classList.remove('hidden');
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

    // Show non-blocking audio banner only if AudioContext hasn't been unlocked yet
    if (!audioCtx || audioCtx.state === 'suspended') {
      audioUnlockBanner.classList.remove('hidden');
    }

    const sysLabel = sysType === 1 ? 'MVS' : 'AES';
    setStatus(`${romLabel} (${sysLabel})`, 'running');
    return true;
  }

  async function loadDemoByIndex(index) {
    const demo = demos[index];
    if (!demo) return false;
    overlayTitle.textContent = `Chargement de ${demo.title}…`;
    overlayDesc.textContent = 'Initialisation de la cartouche et du BIOS libre ngdevkit nullbios.';
    setStatus(`Chargement de ${demo.title}…`, 'idle');
    try {
      const res = await fetch(demo.file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      return bootCartridge(buf, demo.title);
    } catch (err) {
      setStatus(`Échec chargement : ${err.message}`, 'error');
      overlayTitle.textContent = 'Échec de chargement';
      overlayDesc.textContent = err.message;
      overlayActions.classList.remove('hidden');
      screenOverlay.classList.remove('hidden');
      return false;
    }
  }

  async function handleRomFile(file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.neo')) {
      setStatus('Format attendu : .neo (convertissez un .zip avec tools/zip_to_neo.py)', 'error');
      return;
    }
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      setDrawerOpen(false);
      bootCartridge(buf, file.name);
    } catch (err) {
      setStatus(`Lecture fichier échouée : ${err.message}`, 'error');
    }
  }

  async function handleBiosFile(file) {
    if (!file) return;
    try {
      customBiosBytes = new Uint8Array(await file.arrayBuffer());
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

  // Virtual 8-way Multi-Touch Joystick
  function setupVirtualStick() {
    let activePointerId = null;
    const maxRadius = 40;
    const deadzone = 10;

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
        const angle = Math.atan2(dy, dx);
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

  // Multi-touch buttons (A/B/C/D + COIN + START)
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

  function setupKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && settingsDrawer.classList.contains('open')) {
        setDrawerOpen(false);
        return;
      }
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

  function setupUI() {
    if (isXbox) {
      // Xbox TV console mode: hide touch overlay, default to AES Console (direct menu + pause, no coins needed)
      arcadeRoot.classList.add('xbox-mode');
      setTouchEnabled(false);
      selectSystem.value = '0';
      audioUnlockBanner.textContent = '🔊 Appuyez sur A pour activer le son & le plein écran';
      if (xboxHintBanner) xboxHintBanner.classList.remove('hidden');
    } else {
      // Touch controls enabled by default (auto-hidden when a gamepad connects on desktop)
      setTouchEnabled(true);
    }

    if (btnXboxHintClose) {
      btnXboxHintClose.addEventListener('click', () => {
        xboxHintDismissed = true;
        xboxHintBanner.classList.add('hidden');
      });
    }

    window.addEventListener('gamepadconnected', () => {
      pollGamepad();
    });
    window.addEventListener('gamepaddisconnected', () => {
      pollGamepad();
    });
    window.addEventListener('mousemove', () => {
      if (arcadeRoot.classList.contains('hud-hidden')) {
        showHudTemporarily();
      }
    }, { passive: true });

    audioUnlockBanner.addEventListener('click', () => {
      ensureAudio();
      requestBrowserFullscreen();
      showHudTemporarily();
    });

    btnTouchToggle.addEventListener('click', () => {
      const enabled = !arcadeRoot.classList.contains('touch-enabled');
      setTouchEnabled(enabled);
      if (enabled) arcadeRoot.classList.remove('hud-hidden');
    });

    btnDrawer.addEventListener('click', () => {
      setDrawerOpen(!settingsDrawer.classList.contains('open'));
    });
    btnDrawerClose.addEventListener('click', () => setDrawerOpen(false));
    drawerBackdrop.addEventListener('click', () => setDrawerOpen(false));

    chkCrt.addEventListener('change', () => {
      screenWrapper.classList.toggle('crt-on', chkCrt.checked);
    });

    btnAudio.addEventListener('click', () => {
      ensureAudio();
      audioMuted = !audioMuted;
      btnAudio.textContent = audioMuted ? '🔇' : '🔊';
      btnAudio.classList.toggle('active', !audioMuted);
    });

    btnFullscreen.addEventListener('click', () => {
      ensureAudio();
      if (!document.fullscreenElement) {
        requestBrowserFullscreen();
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
      setDrawerOpen(false);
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
      setDrawerOpen(false);
      setStatus(ok ? 'État restauré' : 'Échec restauration état', ok ? 'running' : 'error');
    });

    selectSystem.addEventListener('change', () => {
      if (currentRomBytes) bootCartridge(currentRomBytes, currentRomName);
    });

    selectRegion.addEventListener('change', () => {
      if (currentRomBytes) bootCartridge(currentRomBytes, currentRomName);
    });

    selectFrameskip.addEventListener('change', () => {
      frameskipMode = selectFrameskip.value;
      consecutiveSkips = 0;
      fixedSkipCounter = 0;
    });

    selectSprlimit.addEventListener('change', () => {
      if (Module && typeof Module._neogeo_set_sprlimit === 'function') {
        Module._neogeo_set_sprlimit(Number(selectSprlimit.value) || 381);
      }
    });

    chkFreeplay.addEventListener('change', () => {
      if (Module) Module._neogeo_set_freeplay(chkFreeplay.checked ? 1 : 0);
    });

    selectDemo.addEventListener('change', () => {
      const demo = demos[Number(selectDemo.value)];
      demoDesc.textContent = demo ? demo.description : '';
    });

    btnLoadDemo.addEventListener('click', () => {
      ensureAudio();
      setDrawerOpen(false);
      loadDemoByIndex(Number(selectDemo.value) || 0);
    });

    btnQuickStart.addEventListener('click', () => {
      ensureAudio();
      loadDemoByIndex(Number(selectDemo.value) || 0);
    });

    inputRom.addEventListener('change', (e) => handleRomFile(e.target.files?.[0]));
    inputRomOverlay.addEventListener('change', (e) => handleRomFile(e.target.files?.[0]));
    inputBios.addEventListener('change', (e) => handleBiosFile(e.target.files?.[0]));

    btnResetBios.addEventListener('click', () => {
      customBiosBytes = null;
      biosBadge.textContent = 'BIOS : ngdevkit nullbios (LGPL v3)';
      biosBadge.classList.add('pill-free');
      if (currentRomBytes) {
        bootCartridge(currentRomBytes, currentRomName);
      } else {
        setStatus('BIOS libre restauré', 'idle');
      }
    });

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

  async function bootstrap() {
    setupUI();
    setupKeyboard();
    setupVirtualStick();
    setupTouchButtons();

    try {
      if (typeof window.createGeolithModule !== 'function') {
        throw new Error('core/geolith.js manquant — exécutez ./wasm/build_wasm.sh');
      }

      setStatus('Chargement Geolith WASM…', 'idle');
      Module = await window.createGeolithModule();
      if (!Module._neogeo_init(SAMPLE_RATE)) {
        throw new Error('Échec initialisation neogeo_init');
      }

      setStatus('Chargement BIOS libre…', 'idle');
      const biosRes = await fetch(OPEN_BIOS_URL);
      if (!biosRes.ok) {
        throw new Error(`Impossible de charger ${OPEN_BIOS_URL} (HTTP ${biosRes.status})`);
      }
      openBiosBytes = new Uint8Array(await biosRes.arrayBuffer());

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
        btnLoadDemo.disabled = false;

        // Start animation loop and auto-launch default game immediately!
        requestAnimationFrame(mainLoop);
        await loadDemoByIndex(0);
      } else {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'Aucune cartouche intégrée';
        selectDemo.appendChild(opt);
        overlayTitle.textContent = 'Prêt à jouer';
        overlayDesc.textContent = 'BIOS libre chargé. Sélectionnez une cartouche .neo.';
        overlayActions.classList.remove('hidden');
        requestAnimationFrame(mainLoop);
      }
    } catch (err) {
      console.error(err);
      overlayTitle.textContent = 'Erreur d’initialisation';
      overlayDesc.textContent = err.message;
      overlayActions.classList.remove('hidden');
      setStatus(err.message, 'error');
    }
  }

  bootstrap();
})();
