import { showCelebrationOverlay } from '../core/celebration.js';
import {
  CLOCK_THEMES,
  GEAR_SLOTS,
  renderGearSvg,
  renderWallClockSvg,
  UI_ICONS
} from './ar-clock-lab-assets.js';

const STYLE_ID = 'ar-clock-lab-style';
const POWER_CIRCUMFERENCE = 672;

export default class ArClockLabGame {
  constructor(mountEl, app) {
    this.mountEl = mountEl;
    this.app = app;
    this.sound = app.sound;

    this.themeIndex = 0;
    this.placed = { g1: false, g2: false, g3: false, g4: false };
    this.isPinned = false;
    this.celebrated = false;

    // AR camera & orientation state
    this.stream = null;
    this.cameraActive = false;
    this.cameraRequested = false;
    this.tiltX = 0;
    this.tiltY = 0;

    // Clock position & scale in stage
    this.clockX = 0;
    this.clockY = 0;
    this.clockScale = 1.0;

    // Mechanical simulation state
    this.springPower = 0; // 0..100
    this.baseAngle = 0;
    this.pendulumPhase = 0;
    this.pendulumAmp = 0;
    this.lastPendulumSide = 0;
    this.minuteAngle = 0;
    this.hourAngle = 300;
    this.windKeyAngle = 0;
    this.cuckooTimer = 0;

    // Loop & interaction state
    this.rafId = null;
    this.lastFrameTime = 0;
    this.paused = false;
    this.draggingGear = null;
    this.draggingClock = null;
    this.draggingHand = null;
    this.pinchStart = null;
    this.activePointers = new Map();

    // Cached DOM references (never querySelector inside rAF)
    this.els = {};
    this._onOrientation = this._handleOrientation.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
  }

  get theme() {
    return CLOCK_THEMES[this.themeIndex];
  }

  get allGearsPlaced() {
    return GEAR_SLOTS.every((s) => this.placed[s.id]);
  }

  mount() {
    this.injectStyles();
    this.app.setGameBackground(this.theme.fallbackBg);
    this.render();
    this.bindEvents();
    this.startLoop();
    // Auto-attempt rear AR camera since mount() runs right after menu card tap
    this.startCamera(false);
  }

  unmount() {
    this.stopLoop();
    this.stopCamera();
    window.removeEventListener('deviceorientation', this._onOrientation);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    const styleEl = document.getElementById(STYLE_ID);
    if (styleEl) styleEl.remove();
    this.mountEl.innerHTML = '';
  }

  onPause() {
    this.paused = true;
    this.stopLoop();
    if (this.els.video && !this.els.video.paused) {
      try {
        this.els.video.pause();
      } catch (_) {}
    }
  }

  onResume() {
    this.paused = false;
    if (this.els.video && this.cameraActive && this.stream) {
      this.els.video.play().catch(() => {});
    }
    this.startLoop();
  }

  injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .ar-clock-root {
        position: relative;
        width: 100%;
        height: 100%;
        overflow: hidden;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
        font-family: 'Hiragino Maru Gothic ProN', 'Rounded Mplus 1c', 'Arial Rounded MT Bold', sans-serif;
        color: #FFFFFF;
      }
      .ar-video-layer {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        opacity: 0;
        transition: opacity 0.35s ease;
        pointer-events: none;
      }
      .ar-video-layer.is-active {
        opacity: 1;
      }
      .ar-room-backdrop {
        position: absolute;
        inset: 0;
        pointer-events: none;
        transition: opacity 0.35s ease, background-color 0.3s ease;
        background-image:
          linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px),
          linear-gradient(180deg, rgba(255,255,255,0.05) 0%, rgba(0,0,0,0.08) 100%);
        background-size: 72px 100%, 100% 100%;
      }
      .ar-room-backdrop.is-hidden {
        opacity: 0;
      }
      .ar-reticle {
        position: absolute;
        inset: 76px 24px 128px;
        pointer-events: none;
        opacity: 0.32;
        transition: opacity 0.25s ease;
      }
      .ar-reticle.is-pinned {
        opacity: 0;
      }
      .ar-reticle-corner {
        position: absolute;
        width: 26px;
        height: 26px;
        border-color: #FFFFFF;
        border-style: solid;
        border-width: 0;
      }
      .ar-rc-tl { top: 0; left: 0; border-top-width: 4px; border-left-width: 4px; border-top-left-radius: 10px; }
      .ar-rc-tr { top: 0; right: 0; border-top-width: 4px; border-right-width: 4px; border-top-right-radius: 10px; }
      .ar-rc-bl { bottom: 0; left: 0; border-bottom-width: 4px; border-left-width: 4px; border-bottom-left-radius: 10px; }
      .ar-rc-br { bottom: 0; right: 0; border-bottom-width: 4px; border-right-width: 4px; border-bottom-right-radius: 10px; }

      .ar-top-bar {
        position: absolute;
        top: max(14px, env(safe-area-inset-top));
        left: 72px;
        right: 72px;
        z-index: 20;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 8px;
        pointer-events: none;
      }
      .ar-pill-btn, .ar-status-pill {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 44px;
        padding: 0 15px;
        border: none;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.2);
        color: #FFFFFF;
        font-family: inherit;
        font-size: 15px;
        font-weight: 800;
        letter-spacing: 0.02em;
        cursor: pointer;
        transition: transform 0.12s ease, background-color 0.2s ease;
      }
      .ar-pill-btn:active {
        transform: scale(0.94);
      }
      .ar-pill-btn.is-on {
        background: rgba(52, 211, 153, 0.88);
        color: #0F3B2E;
      }
      .ar-pill-btn.is-accent {
        background: rgba(247, 201, 72, 0.92);
        color: #4A2C1A;
      }
      .ar-status-pill {
        cursor: default;
        background: rgba(20, 34, 40, 0.42);
      }

      .ar-stage {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 10;
      }
      .ar-clock-wrap {
        position: relative;
        width: min(74vw, 330px);
        max-height: 66vh;
        aspect-ratio: 340 / 450;
        will-change: transform;
        cursor: grab;
      }
      .ar-clock-wrap.is-pinned {
        cursor: default;
      }
      .ar-clock-svg {
        width: 100%;
        height: 100%;
        overflow: visible;
        display: block;
      }
      .ar-slot-ring {
        transition: opacity 0.25s ease;
      }
      .ar-slot-ring.is-hover {
        stroke-width: 7;
        opacity: 1 !important;
      }

      .ar-bottom-dock {
        position: absolute;
        left: 16px;
        right: 16px;
        bottom: max(16px, env(safe-area-inset-bottom));
        z-index: 25;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 10px;
        pointer-events: none;
      }
      .ar-tray {
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 10px 18px;
        border-radius: 28px;
        background: rgba(20, 34, 40, 0.45);
        max-width: 100%;
      }
      .ar-tray-item {
        width: 74px;
        height: 74px;
        border-radius: 20px;
        background: rgba(255, 255, 255, 0.16);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: grab;
        transition: transform 0.15s ease, opacity 0.25s ease;
      }
      .ar-tray-item:active {
        transform: scale(0.92);
      }
      .ar-tray-item.is-placed {
        opacity: 0.22;
        pointer-events: none;
        transform: scale(0.84);
      }
      .ar-tray-item svg {
        width: 60px;
        height: 60px;
        pointer-events: none;
      }

      .ar-controls-row {
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ar-size-btn {
        width: 44px;
        height: 44px;
        border: none;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.22);
        color: #FFFFFF;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: transform 0.12s ease;
      }
      .ar-size-btn:active {
        transform: scale(0.9);
      }
      .ar-theme-chip {
        height: 40px;
        padding: 0 14px;
        border: none;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.18);
        color: #FFFFFF;
        font-family: inherit;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
        transition: transform 0.12s ease, background-color 0.2s ease;
      }
      .ar-theme-chip.is-active {
        background: #FFFFFF;
        color: #244A59;
      }
      .ar-drag-ghost {
        position: fixed;
        top: 0;
        left: 0;
        width: 92px;
        height: 92px;
        margin-left: -46px;
        margin-top: -46px;
        pointer-events: none;
        z-index: 60;
        display: none;
        will-change: transform;
      }
    `;
    document.head.appendChild(style);
  }

  render() {
    const theme = this.theme;
    const trayHtml = GEAR_SLOTS.map((slot, idx) => {
      const gear = theme.gearColors[idx];
      const placedClass = this.placed[slot.id] ? 'is-placed' : '';
      return `
        <div class="ar-tray-item ${placedClass}" data-gear-id="${slot.id}" role="button" aria-label="はぐるま ${idx + 1}">
          <svg viewBox="-52 -52 104 104" fill="none">${renderGearSvg(gear, 0.95)}</svg>
        </div>
      `;
    }).join('');

    const themeChips = CLOCK_THEMES.map((t, idx) => `
      <button type="button" class="ar-theme-chip ${idx === this.themeIndex ? 'is-active' : ''}" data-theme-idx="${idx}">
        ${t.name}
      </button>
    `).join('');

    this.mountEl.innerHTML = `
      <div class="ar-clock-root">
        <video class="ar-video-layer" autoplay playsinline muted></video>
        <div class="ar-room-backdrop" style="background-color:${theme.fallbackBg};"></div>

        <div class="ar-reticle ${this.isPinned ? 'is-pinned' : ''}" aria-hidden="true">
          <div class="ar-reticle-corner ar-rc-tl"></div>
          <div class="ar-reticle-corner ar-rc-tr"></div>
          <div class="ar-reticle-corner ar-rc-bl"></div>
          <div class="ar-reticle-corner ar-rc-br"></div>
        </div>

        <div class="ar-top-bar">
          <button type="button" class="ar-pill-btn js-cam-btn">
            <span class="js-cam-icon">${UI_ICONS.camera}</span>
            <span class="js-cam-label">AR カメラ</span>
          </button>
          <button type="button" class="ar-pill-btn js-pin-btn ${this.isPinned ? 'is-on' : 'is-accent'}">
            ${UI_ICONS.pin}
            <span class="js-pin-label">${this.isPinned ? 'かべに ピンどめちゅう' : 'かべに ピンどめ'}</span>
          </button>
          <div class="ar-status-pill js-hint-text">はぐるまを はめよう！</div>
        </div>

        <div class="ar-stage">
          <div class="ar-clock-wrap ${this.isPinned ? 'is-pinned' : ''}">
            ${renderWallClockSvg(theme, this.placed, this.isPinned)}
          </div>
        </div>

        <div class="ar-bottom-dock">
          <div class="ar-tray js-gear-tray" style="display:${this.allGearsPlaced ? 'none' : 'flex'};">
            ${trayHtml}
          </div>
          <div class="ar-controls-row">
            <button type="button" class="ar-size-btn js-scale-down" aria-label="ちいさく">${UI_ICONS.minus}</button>
            <button type="button" class="ar-size-btn js-scale-up" aria-label="おおきく">${UI_ICONS.plus}</button>
            ${themeChips}
            <button type="button" class="ar-theme-chip js-reset-btn" style="display:${this.allGearsPlaced ? 'inline-flex' : 'none'};align-items:center;">もういちど</button>
          </div>
        </div>

        <div class="ar-drag-ghost js-drag-ghost"></div>
      </div>
    `;

    this.cacheRefs();
    this.applyClockTransform();
    this.updateHintText();
    this.syncCameraUI();
  }

  cacheRefs() {
    const root = this.mountEl.querySelector('.ar-clock-root');
    this.els = {
      root,
      video: root.querySelector('.ar-video-layer'),
      backdrop: root.querySelector('.ar-room-backdrop'),
      reticle: root.querySelector('.ar-reticle'),
      camBtn: root.querySelector('.js-cam-btn'),
      camIcon: root.querySelector('.js-cam-icon'),
      camLabel: root.querySelector('.js-cam-label'),
      pinBtn: root.querySelector('.js-pin-btn'),
      pinLabel: root.querySelector('.js-pin-label'),
      hintText: root.querySelector('.js-hint-text'),
      clockWrap: root.querySelector('.ar-clock-wrap'),
      clockSvg: root.querySelector('.ar-clock-svg'),
      wallShadow: root.querySelector('.ar-wall-shadow'),
      pendulum: root.querySelector('.ar-pendulum-group'),
      windKeyHandle: root.querySelector('.ar-wind-key-handle'),
      powerArc: root.querySelector('.ar-power-arc'),
      handHour: root.querySelector('.ar-hand-hour'),
      handMin: root.querySelector('.ar-hand-min'),
      cuckooBadge: root.querySelector('.ar-cuckoo-badge'),
      tray: root.querySelector('.js-gear-tray'),
      resetBtn: root.querySelector('.js-reset-btn'),
      dragGhost: root.querySelector('.js-drag-ghost'),
      rotors: {},
      slotRings: {}
    };

    GEAR_SLOTS.forEach((slot) => {
      this.els.rotors[slot.id] = root.querySelector(`[data-gear-rotor="${slot.id}"]`);
      const slotEl = root.querySelector(`[data-slot-id="${slot.id}"]`);
      this.els.slotRings[slot.id] = slotEl ? slotEl.querySelector('.ar-slot-ring') : null;
    });
  }

  bindEvents() {
    const { root, camBtn, pinBtn, resetBtn } = this.els;

    camBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.unlock();
      if (this.cameraActive) {
        this.stopCamera();
        this.sound.playButtonDown('yellow');
      } else {
        this.sound.playButtonDown('yellow');
        this.requestOrientationPermission();
        this.startCamera(true);
      }
    });

    pinBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.togglePin();
    });

    root.querySelector('.js-scale-down').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.adjustScale(-0.12);
    });
    root.querySelector('.js-scale-up').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.adjustScale(0.12);
    });

    root.querySelectorAll('.ar-theme-chip[data-theme-idx]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const idx = Number(btn.getAttribute('data-theme-idx'));
        if (idx === this.themeIndex) return;
        this.themeIndex = idx;
        this.sound.playPageTurn(1);
        this.app.setGameBackground(this.theme.fallbackBg);
        this.refreshClockVisuals();
      });
    });

    resetBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sound.playPageTurn(-1);
      this.placed = { g1: false, g2: false, g3: false, g4: false };
      this.springPower = 0;
      this.celebrated = false;
      this.refreshClockVisuals();
    });

    this.bindClockAndTrayEvents();

    window.addEventListener('pointermove', this._onPointerMove, { passive: false });
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    window.addEventListener('deviceorientation', this._onOrientation, { passive: true });
  }

  bindClockAndTrayEvents() {
    const { root, clockWrap } = this.els;

    // Tray gear drag start
    root.querySelectorAll('.ar-tray-item').forEach((item) => {
      item.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.sound.unlock();
        const gearId = item.getAttribute('data-gear-id');
        if (!gearId || this.placed[gearId]) return;
        const idx = GEAR_SLOTS.findIndex((s) => s.id === gearId);
        const gearDef = this.theme.gearColors[idx];
        this.draggingGear = {
          id: gearId,
          pointerId: e.pointerId,
          def: gearDef
        };
        this.sound.playButtonUp('yellow');
        this.els.dragGhost.innerHTML = `<svg viewBox="-52 -52 104 104" fill="none">${renderGearSvg(gearDef, 0.96)}</svg>`;
        this.els.dragGhost.style.display = 'block';
        this.els.dragGhost.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) scale(1.08)`;
      });
    });

    // Interactive elements inside the clock SVG
    clockWrap.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      // 2-finger pinch zoom when unpinned
      if (this.activePointers.size === 2 && !this.isPinned) {
        this.draggingClock = null;
        const pts = Array.from(this.activePointers.values());
        this.pinchStart = {
          dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
          scale: this.clockScale
        };
        return;
      }

      const actionTarget = e.target.closest('[data-action]');
      if (actionTarget) {
        const action = actionTarget.getAttribute('data-action');
        if (action === 'toggle-pin') {
          e.preventDefault();
          e.stopPropagation();
          this.togglePin();
          return;
        }
        if (action === 'wind-key') {
          e.preventDefault();
          e.stopPropagation();
          this.windMainspring();
          return;
        }
        if (action === 'swing-pendulum') {
          e.preventDefault();
          e.stopPropagation();
          this.kickPendulum();
          return;
        }
        if (action === 'drag-hand' && this.allGearsPlaced) {
          e.preventDefault();
          e.stopPropagation();
          this.draggingHand = { pointerId: e.pointerId };
          this.updateHandFromPointer(e.clientX, e.clientY);
          return;
        }
      }

      // Otherwise drag the clock across the AR wall when unpinned
      if (!this.isPinned) {
        e.preventDefault();
        this.draggingClock = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: this.clockX,
          origY: this.clockY
        };
      }
    });
  }

  refreshClockVisuals() {
    const theme = this.theme;
    this.els.backdrop.style.backgroundColor = theme.fallbackBg;
    this.els.clockWrap.innerHTML = renderWallClockSvg(theme, this.placed, this.isPinned);

    const trayHtml = GEAR_SLOTS.map((slot, idx) => {
      const gear = theme.gearColors[idx];
      const placedClass = this.placed[slot.id] ? 'is-placed' : '';
      return `
        <div class="ar-tray-item ${placedClass}" data-gear-id="${slot.id}" role="button" aria-label="はぐるま ${idx + 1}">
          <svg viewBox="-52 -52 104 104" fill="none">${renderGearSvg(gear, 0.95)}</svg>
        </div>
      `;
    }).join('');
    this.els.tray.innerHTML = trayHtml;
    this.els.tray.style.display = this.allGearsPlaced ? 'none' : 'flex';
    this.els.resetBtn.style.display = this.allGearsPlaced ? 'inline-flex' : 'none';

    this.els.root.querySelectorAll('.ar-theme-chip[data-theme-idx]').forEach((btn) => {
      const idx = Number(btn.getAttribute('data-theme-idx'));
      btn.classList.toggle('is-active', idx === this.themeIndex);
    });

    // Re-cache SVG child refs and rebind tray drag handlers
    const root = this.els.root;
    this.els.clockSvg = root.querySelector('.ar-clock-svg');
    this.els.wallShadow = root.querySelector('.ar-wall-shadow');
    this.els.pendulum = root.querySelector('.ar-pendulum-group');
    this.els.windKeyHandle = root.querySelector('.ar-wind-key-handle');
    this.els.powerArc = root.querySelector('.ar-power-arc');
    this.els.handHour = root.querySelector('.ar-hand-hour');
    this.els.handMin = root.querySelector('.ar-hand-min');
    this.els.cuckooBadge = root.querySelector('.ar-cuckoo-badge');
    GEAR_SLOTS.forEach((slot) => {
      this.els.rotors[slot.id] = root.querySelector(`[data-gear-rotor="${slot.id}"]`);
      const slotEl = root.querySelector(`[data-slot-id="${slot.id}"]`);
      this.els.slotRings[slot.id] = slotEl ? slotEl.querySelector('.ar-slot-ring') : null;
    });

    root.querySelectorAll('.ar-tray-item').forEach((item) => {
      item.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.sound.unlock();
        const gearId = item.getAttribute('data-gear-id');
        if (!gearId || this.placed[gearId]) return;
        const idx = GEAR_SLOTS.findIndex((s) => s.id === gearId);
        const gearDef = this.theme.gearColors[idx];
        this.draggingGear = { id: gearId, pointerId: e.pointerId, def: gearDef };
        this.sound.playButtonUp('yellow');
        this.els.dragGhost.innerHTML = `<svg viewBox="-52 -52 104 104" fill="none">${renderGearSvg(gearDef, 0.96)}</svg>`;
        this.els.dragGhost.style.display = 'block';
        this.els.dragGhost.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) scale(1.08)`;
      });
    });

    this.updateHintText();
    this.syncVisualState();
  }

  async startCamera(isUserGesture) {
    if (this.cameraActive || this.cameraRequested) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.syncCameraUI();
      return;
    }
    this.cameraRequested = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      if (!this.els.video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      this.els.video.srcObject = stream;
      await this.els.video.play();
      this.cameraActive = true;
      this.syncCameraUI();
    } catch (_) {
      this.cameraActive = false;
      if (isUserGesture) {
        this.sound.playGentleNudge();
      }
      this.syncCameraUI();
    } finally {
      this.cameraRequested = false;
    }
  }

  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.els.video) {
      this.els.video.srcObject = null;
    }
    this.cameraActive = false;
    this.syncCameraUI();
  }

  syncCameraUI() {
    if (!this.els.video) return;
    this.els.video.classList.toggle('is-active', this.cameraActive);
    this.els.backdrop.classList.toggle('is-hidden', this.cameraActive);
    this.els.camBtn.classList.toggle('is-on', this.cameraActive);
    this.els.camIcon.innerHTML = this.cameraActive ? UI_ICONS.camera : UI_ICONS.cameraOff;
    this.els.camLabel.textContent = this.cameraActive ? 'AR カメラ ON' : 'AR カメラ';
  }

  requestOrientationPermission() {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        DeviceOrientationEvent.requestPermission().catch(() => {});
      }
    } catch (_) {}
  }

  _handleOrientation(e) {
    if (e.gamma == null || e.beta == null) return;
    // Gentle clamped wall parallax shadow shift
    this.tiltX = Math.max(-14, Math.min(14, (e.gamma || 0) * 0.35));
    this.tiltY = Math.max(-10, Math.min(10, ((e.beta || 45) - 45) * 0.25));
  }

  togglePin() {
    this.isPinned = !this.isPinned;
    this.sound.playMetalClick();
    this.els.clockWrap.classList.toggle('is-pinned', this.isPinned);
    this.els.reticle.classList.toggle('is-pinned', this.isPinned);
    this.els.pinBtn.classList.toggle('is-on', this.isPinned);
    this.els.pinBtn.classList.toggle('is-accent', !this.isPinned);
    this.els.pinLabel.textContent = this.isPinned ? 'かべに ピンどめちゅう' : 'かべに ピンどめ';
    this.refreshClockVisuals();
  }

  adjustScale(delta) {
    this.clockScale = Math.max(0.58, Math.min(1.45, this.clockScale + delta));
    this.sound.playButtonUp('yellow');
    this.applyClockTransform();
  }

  applyClockTransform() {
    if (!this.els.clockWrap) return;
    this.els.clockWrap.style.transform =
      `translate3d(${this.clockX.toFixed(1)}px, ${this.clockY.toFixed(1)}px, 0) scale(${this.clockScale.toFixed(3)})`;
  }

  windMainspring() {
    if (!this.allGearsPlaced) {
      this.sound.playGentleNudge();
      return;
    }
    this.springPower = Math.min(100, this.springPower + 26);
    this.windKeyAngle = (this.windKeyAngle + 90) % 360;
    this.pendulumAmp = Math.max(this.pendulumAmp, 17);
    this.sound.playMetalClick();
    this.updateHintText();

    if (!this.celebrated && this.springPower >= 50) {
      this.celebrated = true;
      this.triggerCuckoo();
      setTimeout(() => {
        if (!this.els.root) return;
        showCelebrationOverlay(this.els.root, {
          title: 'はぐるまどけい かんせい！',
          subtitle: 'おへやの かべで カチコチ うごいたよ！',
          btnLabel: 'かざって あそぶ',
          sound: this.sound,
          onNext: () => {
            this.updateHintText();
          }
        });
      }, 650);
    }
  }

  kickPendulum() {
    this.pendulumAmp = 22;
    this.sound.playPendulumTick(false);
  }

  triggerCuckoo() {
    this.cuckooTimer = 1.6;
    this.sound.playCuckoo();
  }

  updateHintText() {
    if (!this.els.hintText) return;
    if (!this.allGearsPlaced) {
      const count = GEAR_SLOTS.filter((s) => this.placed[s.id]).length;
      this.els.hintText.textContent = `はぐるまを はめよう！ (${count}/4)`;
    } else if (this.springPower < 8) {
      this.els.hintText.textContent = 'みぎの ぜんまいカギを まわそう！';
    } else {
      this.els.hintText.textContent = 'カチコチ うごいているよ！ はりも まわせるよ';
    }
  }

  getSlotClientCenter(slotId) {
    const slot = GEAR_SLOTS.find((s) => s.id === slotId);
    if (!slot || !this.els.clockSvg) return null;
    const rect = this.els.clockSvg.getBoundingClientRect();
    return {
      x: rect.left + (slot.cx / 340) * rect.width,
      y: rect.top + (slot.cy / 450) * rect.height
    };
  }

  _handlePointerMove(e) {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Pinch zoom
    if (this.pinchStart && this.activePointers.size === 2 && !this.isPinned) {
      e.preventDefault();
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const ratio = dist / Math.max(10, this.pinchStart.dist);
      this.clockScale = Math.max(0.58, Math.min(1.45, this.pinchStart.scale * ratio));
      this.applyClockTransform();
      return;
    }

    // Dragging a gear from tray
    if (this.draggingGear && this.draggingGear.pointerId === e.pointerId) {
      e.preventDefault();
      this.els.dragGhost.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) scale(1.08)`;
      const center = this.getSlotClientCenter(this.draggingGear.id);
      const ring = this.els.slotRings[this.draggingGear.id];
      if (center && ring) {
        const dist = Math.hypot(e.clientX - center.x, e.clientY - center.y);
        ring.classList.toggle('is-hover', dist < 76);
      }
      return;
    }

    // Dragging clock hands directly
    if (this.draggingHand && this.draggingHand.pointerId === e.pointerId) {
      e.preventDefault();
      this.updateHandFromPointer(e.clientX, e.clientY);
      return;
    }

    // Dragging clock position on the AR wall
    if (this.draggingClock && this.draggingClock.pointerId === e.pointerId) {
      e.preventDefault();
      const dx = e.clientX - this.draggingClock.startX;
      const dy = e.clientY - this.draggingClock.startY;
      this.clockX = Math.max(-220, Math.min(220, this.draggingClock.origX + dx));
      this.clockY = Math.max(-180, Math.min(180, this.draggingClock.origY + dy));
      this.applyClockTransform();
    }
  }

  _handlePointerUp(e) {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.pinchStart = null;
    }

    if (this.draggingGear && this.draggingGear.pointerId === e.pointerId) {
      const { id, def } = this.draggingGear;
      const center = this.getSlotClientCenter(id);
      const ring = this.els.slotRings[id];
      if (ring) ring.classList.remove('is-hover');
      this.els.dragGhost.style.display = 'none';
      this.draggingGear = null;

      if (center && Math.hypot(e.clientX - center.x, e.clientY - center.y) < 86) {
        this.snapGearIn(id, def.size);
      } else {
        this.sound.playGentleNudge();
      }
    }

    if (this.draggingClock && this.draggingClock.pointerId === e.pointerId) {
      this.draggingClock = null;
    }

    if (this.draggingHand && this.draggingHand.pointerId === e.pointerId) {
      this.draggingHand = null;
    }
  }

  snapGearIn(slotId, size) {
    this.placed[slotId] = true;
    this.sound.playGearSnap(size);
    const rotor = this.els.rotors[slotId];
    if (rotor) rotor.style.display = 'inline';
    const ring = this.els.slotRings[slotId];
    if (ring) {
      ring.style.opacity = '0';
      if (ring.previousElementSibling) ring.previousElementSibling.style.opacity = '0';
    }
    const trayItem = this.els.root.querySelector(`.ar-tray-item[data-gear-id="${slotId}"]`);
    if (trayItem) trayItem.classList.add('is-placed');

    if (this.allGearsPlaced) {
      this.sound.playSuccessFanfare();
      this.els.tray.style.display = 'none';
      this.els.resetBtn.style.display = 'inline-flex';
      // Give a gentle initial tick so the child feels the connection immediately
      this.springPower = Math.max(this.springPower, 18);
      this.pendulumAmp = 14;
    }
    this.updateHintText();
  }

  updateHandFromPointer(clientX, clientY) {
    if (!this.els.clockSvg) return;
    const rect = this.els.clockSvg.getBoundingClientRect();
    const cx = rect.left + (160 / 340) * rect.width;
    const cy = rect.top + (196 / 450) * rect.height;
    const prevMin = this.minuteAngle;
    let deg = Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI) + 90;
    if (deg < 0) deg += 360;

    let delta = deg - prevMin;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    this.minuteAngle = deg;
    this.hourAngle = (this.hourAngle + delta / 12 + 360) % 360;
    this.baseAngle += delta * 0.6;

    // Trigger cute cuckoo chime when crossing 12 o'clock
    if ((prevMin > 330 && deg < 30) || (prevMin < 30 && deg > 330)) {
      this.triggerCuckoo();
    }
  }

  startLoop() {
    if (this.rafId || this.paused) return;
    this.lastFrameTime = performance.now();
    const tick = (now) => {
      if (this.paused) {
        this.rafId = null;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
      // Throttle to ~30fps (32ms) per iPad power-saving guidelines
      const dtMs = now - this.lastFrameTime;
      if (dtMs < 32) return;
      this.lastFrameTime = now;
      const dt = Math.min(0.08, dtMs / 1000);
      this.stepSimulation(dt);
      this.syncVisualState();
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  stepSimulation(dt) {
    if (this.allGearsPlaced && this.springPower > 0) {
      const speed = 28 + this.springPower * 0.72; // deg/sec
      this.baseAngle = (this.baseAngle + speed * dt) % 3600;
      this.minuteAngle = (this.minuteAngle + speed * 0.32 * dt) % 360;
      this.hourAngle = (this.hourAngle + speed * 0.026 * dt) % 360;
      this.springPower = Math.max(0, this.springPower - dt * 2.2);
      if (this.springPower === 0) {
        this.updateHintText();
      }
      this.pendulumAmp = Math.max(this.pendulumAmp, 15);
    } else if (this.pendulumAmp > 0.2) {
      this.pendulumAmp *= Math.pow(0.45, dt);
    } else {
      this.pendulumAmp = 0;
    }

    if (this.pendulumAmp > 0.2) {
      this.pendulumPhase += dt * 4.2;
      const side = Math.sin(this.pendulumPhase) >= 0 ? 1 : -1;
      if (side !== this.lastPendulumSide && this.lastPendulumSide !== 0) {
        if (this.springPower > 0 || this.pendulumAmp > 6) {
          this.sound.playPendulumTick(side < 0);
        }
      }
      this.lastPendulumSide = side;
    }

    if (this.cuckooTimer > 0) {
      this.cuckooTimer = Math.max(0, this.cuckooTimer - dt);
    }
  }

  syncVisualState() {
    // 1. Meshed gear rotation
    GEAR_SLOTS.forEach((slot) => {
      if (!this.placed[slot.id]) return;
      const rotor = this.els.rotors[slot.id];
      if (rotor) {
        const deg = (this.baseAngle * slot.ratio * slot.dir) % 360;
        rotor.setAttribute('transform', `rotate(${deg.toFixed(1)})`);
      }
    });

    // 2. Pendulum swing
    if (this.els.pendulum) {
      const swing = Math.sin(this.pendulumPhase) * this.pendulumAmp;
      this.els.pendulum.setAttribute('transform', `rotate(${swing.toFixed(1)} 160 290)`);
    }

    // 3. Clock hands
    if (this.els.handHour) {
      this.els.handHour.setAttribute('transform', `translate(160, 196) rotate(${this.hourAngle.toFixed(1)})`);
    }
    if (this.els.handMin) {
      this.els.handMin.setAttribute('transform', `translate(160, 196) rotate(${this.minuteAngle.toFixed(1)})`);
    }

    // 4. Mainspring power ring & wind-up key
    if (this.els.powerArc) {
      const offset = POWER_CIRCUMFERENCE * (1 - this.springPower / 100);
      this.els.powerArc.setAttribute('stroke-dashoffset', offset.toFixed(1));
    }
    if (this.els.windKeyHandle) {
      this.els.windKeyHandle.setAttribute('transform', `translate(304, 192) rotate(${this.windKeyAngle})`);
    }

    // 5. Wall parallax shadow shift
    if (this.els.wallShadow) {
      this.els.wallShadow.setAttribute('transform', `translate(${this.tiltX.toFixed(1)}, ${this.tiltY.toFixed(1)})`);
    }

    // 6. Cuckoo badge pop-out
    if (this.els.cuckooBadge) {
      if (this.cuckooTimer > 0) {
        const lift = Math.sin(Math.min(1, this.cuckooTimer) * Math.PI) * 14;
        this.els.cuckooBadge.style.opacity = '1';
        this.els.cuckooBadge.setAttribute('transform', `translate(160, ${(74 - lift).toFixed(1)})`);
      } else {
        this.els.cuckooBadge.style.opacity = '0';
      }
    }
  }
}
