/**
 * AR Wall Gear Clock Lab (v29.4)
 * Real-time Three.js 3D wall gear clock over live rear camera with:
 * - Exact W3C DeviceOrientation quaternion + 1-Euro Filter + gravity-aligned vertical wall anchor
 * - Hold-to-Assemble snapshot assist for effortless kid-friendly gear assembly
 * - True 3D raycast gear snapping, rotary wind-up key drag, hand dragging, and pop-out cuckoo
 */

import { showCelebrationOverlay } from '../core/celebration.js';
import {
  CLOCK_THEMES,
  GEAR_SLOTS,
  renderGearSvg,
  UI_ICONS
} from './ar-clock-lab-assets.js?v=29.6';
import { CLOCK_MODELS } from './watch-maker-models.js?v=29.6';
import { ArSpatialTracker } from './ar-clock-tracker.js?v=29.6';
import { ArClock3DScene } from './ar-clock-3d.js?v=29.6';

const STYLE_ID = 'ar-clock-lab-style';
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export default class ArClockLabGame {
  constructor(mountEl, app) {
    this.mountEl = mountEl;
    this.app = app;
    this.sound = app.sound;

    this.themeIndex = 0;
    this.selectedWatchId = null; // null = Gear Assembly AR Clock, or Watch Maker clock id
    this.wmExploded = false;
    this.placed = { g1: false, g2: false, g3: false, g4: false };
    this.isPlacedOnWall = false;
    this.isHoldMode = false;
    this.celebrated = false;
    this.started = false;

    // Camera & 3D engine
    this.stream = null;
    this.cameraActive = false;
    this.cameraRequested = false;
    this.tracker = new ArSpatialTracker();
    this.scene3d = null;
    this.clockScale = 1.0;

    // Mechanical simulation state
    this.springPower = 0;
    this.baseAngle = 0;
    this.pendulumPhase = 0;
    this.pendulumAmp = 0;
    this.lastPendulumSide = 0;
    this.minuteAngle = 0;
    this.hourAngle = 300;
    this.windKeyAngle = 0;
    this.windAccumDeg = 0;
    this.cuckooTimer = 0;

    // Loop & pointer state
    this.rafId = null;
    this.lastFrameTime = 0;
    this.timeSec = 0;
    this.paused = false;

    this.draggingGear = null;
    this.draggingHand = null;
    this.draggingWindKey = null;
    this.draggingOrbit = null;
    this.pinchStart = null;
    this.activePointers = new Map();

    this.els = {};
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
  }

  get theme() {
    return CLOCK_THEMES[this.themeIndex];
  }

  get selectedWatchModel() {
    if (!this.selectedWatchId) return null;
    return CLOCK_MODELS.find((c) => c.id === this.selectedWatchId) || null;
  }

  get allGearsPlaced() {
    return GEAR_SLOTS.every((s) => this.placed[s.id]);
  }

  mount() {
    this.injectStyles();
    this.app.setGameBackground(this.theme.fallbackBg);
    this.render();
    this.bindEvents();
    this.scene3d = new ArClock3DScene(this.els.stage);
    this.scene3d.init(this.theme, this.placed).catch(() => {});
    this.startLoop();
  }

  unmount() {
    this.stopLoop();
    this.stopCamera();
    this.tracker.destroy();
    if (this.scene3d) {
      this.scene3d.destroy();
      this.scene3d = null;
    }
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
    this.tracker.resetVisualHistory();
    if (this.els.video && !this.els.video.paused) {
      try { this.els.video.pause(); } catch (_) {}
    }
  }

  onResume() {
    this.paused = false;
    this.tracker.resetVisualHistory();
    if (this.els.video && this.cameraActive && this.stream && !this.isHoldMode) {
      this.els.video.play().catch(() => {});
    }
    this.startLoop();
  }

  injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .ar-root {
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
      .ar-video, .ar-freeze-canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        opacity: 0;
        transition: opacity 0.3s ease;
        pointer-events: none;
      }
      .ar-video.is-active, .ar-freeze-canvas.is-active {
        opacity: 1;
      }
      .ar-fallback-bg {
        position: absolute;
        inset: 0;
        pointer-events: none;
        transition: opacity 0.35s ease, background-color 0.3s ease;
        background-image:
          linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px),
          linear-gradient(180deg, rgba(255,255,255,0.06) 0%, rgba(0,0,0,0.10) 100%);
        background-size: 76px 100%, 100% 100%;
      }
      .ar-fallback-bg.is-hidden {
        opacity: 0;
      }
      .ar-stage {
        position: absolute;
        inset: 0;
        z-index: 10;
      }
      .ar-top-bar {
        position: absolute;
        top: max(12px, env(safe-area-inset-top));
        left: 72px;
        right: 72px;
        z-index: 25;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        flex-wrap: wrap;
        pointer-events: none;
      }
      .ar-pill {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 40px;
        padding: 0 15px;
        border: none;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.22);
        color: #FFFFFF;
        font-family: inherit;
        font-size: 13px;
        font-weight: 900;
        cursor: pointer;
        transition: transform 0.12s ease, background-color 0.18s ease;
      }
      .ar-pill:active {
        transform: scale(0.95);
      }
      .ar-pill.is-on {
        background: #34D399;
        color: #123D2F;
      }
      .ar-pill.is-hold {
        background: #F7C948;
        color: #4A2C1A;
      }
      .ar-status-pill {
        pointer-events: none;
        display: inline-flex;
        align-items: center;
        height: 40px;
        padding: 0 16px;
        border-radius: 999px;
        background: rgba(20, 38, 42, 0.54);
        color: #FFFDF8;
        font-size: 13px;
        font-weight: 800;
      }
      .ar-guide {
        position: absolute;
        top: 50%;
        left: 50%;
        z-index: 24;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 14px 8px 8px;
        border-radius: 999px;
        background: rgba(20, 38, 42, 0.72);
        color: #FFFDF8;
        font-size: 13px;
        font-weight: 900;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.18s ease;
      }
      .ar-guide-icon {
        display: inline-flex;
        width: 30px;
        height: 30px;
      }
      .ar-dock {
        position: absolute;
        left: 0;
        right: 0;
        bottom: max(12px, env(safe-area-inset-bottom));
        z-index: 25;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 10px;
        padding: 0 14px;
        pointer-events: none;
      }
      .ar-place-cta {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        height: 56px;
        padding: 0 28px;
        border: none;
        border-radius: 999px;
        background: #F7C948;
        color: #4A2C1A;
        font-family: inherit;
        font-size: 18px;
        font-weight: 900;
        box-shadow: 0 6px 0 #C2881A;
        cursor: pointer;
        transition: transform 0.12s ease;
      }
      .ar-place-cta:active {
        transform: translateY(3px);
      }
      .ar-tray {
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 8px 14px;
        border-radius: 26px;
        background: rgba(20, 38, 42, 0.56);
      }
      .ar-tray-item {
        width: 66px;
        height: 66px;
        border-radius: 20px;
        background: rgba(255, 255, 255, 0.22);
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: grab;
        transition: transform 0.14s ease, opacity 0.2s ease;
      }
      .ar-tray-item:active {
        transform: scale(0.92);
      }
      .ar-tray-item.is-placed {
        opacity: 0.24;
        pointer-events: none;
        transform: scale(0.84);
      }
      .ar-tray-item svg {
        width: 56px;
        height: 56px;
        pointer-events: none;
      }
      .ar-row {
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ar-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 36px;
        padding: 0 13px;
        border: none;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.20);
        color: #FFFFFF;
        font-family: inherit;
        font-size: 12px;
        font-weight: 900;
        cursor: pointer;
      }
      .ar-chip.is-active {
        background: #FFFDF8;
        color: #3E261B;
      }
      .ar-picker {
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 8px;
        max-width: 100%;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
        touch-action: pan-x;
        padding: 4px 8px;
        scrollbar-width: none;
      }
      .ar-picker::-webkit-scrollbar {
        display: none;
      }
      .ar-picker-card {
        flex: 0 0 auto;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 44px;
        padding: 4px 12px 4px 6px;
        border: none;
        border-radius: 999px;
        background: rgba(20, 38, 42, 0.56);
        color: #FFFDF8;
        font-family: inherit;
        font-size: 12px;
        font-weight: 900;
        cursor: pointer;
        transition: transform 0.12s ease, background-color 0.18s ease;
      }
      .ar-picker-card:active {
        transform: scale(0.95);
      }
      .ar-picker-card.is-active {
        background: #FFFDF8;
        color: #3E261B;
      }
      .ar-picker-thumb {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.88);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        flex-shrink: 0;
      }
      .ar-picker-thumb svg {
        width: 28px;
        height: 28px;
        display: block;
      }
      .ar-size-btn {
        width: 36px;
        height: 36px;
        border: none;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.20);
        color: #FFFFFF;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      .ar-start-overlay {
        position: absolute;
        inset: 0;
        z-index: 45;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        background: rgba(20, 38, 42, 0.76);
      }
      .ar-start-card {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 14px;
        max-width: 340px;
        width: 100%;
        padding: 28px 24px;
        border-radius: 32px;
        background: #FAF3E3;
        color: #3E261B;
        text-align: center;
      }
      .ar-start-title {
        margin: 0;
        font-size: 21px;
        font-weight: 900;
      }
      .ar-start-desc {
        margin: 0;
        font-size: 14px;
        font-weight: 700;
        line-height: 1.55;
        color: #6B4D3A;
      }
      .ar-start-btn {
        width: 100%;
        height: 54px;
        border: none;
        border-radius: 999px;
        background: #34D399;
        color: #113B2D;
        font-family: inherit;
        font-size: 17px;
        font-weight: 900;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        box-shadow: 0 5px 0 #1B9E70;
        cursor: pointer;
      }
      .ar-start-sub {
        border: none;
        background: transparent;
        color: #7D5E4A;
        font-family: inherit;
        font-size: 13px;
        font-weight: 800;
        padding: 6px 12px;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);
  }

  render() {
    const theme = this.theme;
    const trayHtml = this._buildTrayHtml();

    const gearPickerHtml = CLOCK_THEMES.map((t, idx) => `
      <button type="button" class="ar-picker-card ${!this.selectedWatchId && idx === this.themeIndex ? 'is-active' : ''}" data-theme-idx="${idx}">
        <span class="ar-picker-thumb"><svg viewBox="-52 -52 104 104" fill="none">${renderGearSvg(t.gearColors[0], 0.92)}</svg></span>
        <span>${t.name}</span>
      </button>
    `).join('');

    const watchPickerHtml = CLOCK_MODELS.map((m) => `
      <button type="button" class="ar-picker-card ${this.selectedWatchId === m.id ? 'is-active' : ''}" data-watch-id="${m.id}">
        <span class="ar-picker-thumb">${m.thumbSvg}</span>
        <span>${m.name}</span>
      </button>
    `).join('');

    this.mountEl.innerHTML = `
      <div class="ar-root">
        <div class="ar-fallback-bg" style="background-color:${theme.fallbackBg};"></div>
        <video class="ar-video" playsinline muted autoplay></video>
        <canvas class="ar-freeze-canvas"></canvas>

        <div class="ar-stage js-stage"></div>

        <div class="ar-top-bar">
          <button type="button" class="ar-pill js-cam-btn">
            <span class="js-cam-icon">${UI_ICONS.cameraOff || ''}</span>
            <span class="js-cam-label">AR カメラ</span>
          </button>
          <button type="button" class="ar-pill js-hold-btn" style="display:none;">
            <span class="js-hold-label">とめて くみたて</span>
          </button>
          <button type="button" class="ar-pill js-explode-btn" style="display:none;">
            <span class="js-explode-label">なかみ みる</span>
          </button>
          <div class="ar-status-pill js-hint">かべを うつして かけよう！</div>
        </div>

        <div class="ar-guide js-guide">
          <span class="ar-guide-icon js-guide-icon">${UI_ICONS.guideArrow || ''}</span>
          <span>とけいは こっち</span>
        </div>

        <div class="ar-dock">
          <button type="button" class="ar-place-cta js-place-btn">
            ${UI_ICONS.pin || ''}
            <span>かべに かける！</span>
          </button>
          <div class="ar-tray js-tray" style="display:none;">${trayHtml}</div>
          <div class="ar-picker js-picker">
            ${gearPickerHtml}
            ${watchPickerHtml}
          </div>
          <div class="ar-row">
            <button type="button" class="ar-size-btn js-scale-down" aria-label="ちいさく">${UI_ICONS.minus || ''}</button>
            <button type="button" class="ar-size-btn js-scale-up" aria-label="おおきく">${UI_ICONS.plus || ''}</button>
            <button type="button" class="ar-chip js-replace-btn" style="display:none;">かけなおす</button>
            <button type="button" class="ar-chip js-reset-btn" style="display:none;">もういちど</button>
          </div>
        </div>

        <div class="ar-start-overlay js-start-overlay">
          <div class="ar-start-card">
            <h2 class="ar-start-title">AR かべかけ とけい</h2>
            <p class="ar-start-desc">おへやの かべに 好きな 立体（りったい）とけいを かけて、<br/>はぐるまや なかみを うごかそう！</p>
            <button type="button" class="ar-start-btn js-start-ar">
              ${UI_ICONS.camera || ''}
              <span>ARを はじめる</span>
            </button>
            <button type="button" class="ar-start-sub js-start-fallback">カメラなしで あそぶ</button>
          </div>
        </div>
      </div>
    `;

    this.cacheRefs();
    this.syncUI();
  }

  _buildTrayHtml() {
    return GEAR_SLOTS.map((slot, idx) => {
      const g = this.theme.gearColors[idx];
      const cls = this.placed[slot.id] ? 'is-placed' : '';
      return `
        <div class="ar-tray-item ${cls}" data-gear-id="${slot.id}" role="button" aria-label="はぐるま ${idx + 1}">
          <svg viewBox="-52 -52 104 104" fill="none">${renderGearSvg(g, 0.94)}</svg>
        </div>
      `;
    }).join('');
  }

  cacheRefs() {
    const r = this.mountEl.querySelector('.ar-root');
    this.els = {
      root: r,
      backdrop: r.querySelector('.ar-fallback-bg'),
      video: r.querySelector('.ar-video'),
      freezeCanvas: r.querySelector('.ar-freeze-canvas'),
      stage: r.querySelector('.js-stage'),
      startOverlay: r.querySelector('.js-start-overlay'),
      camBtn: r.querySelector('.js-cam-btn'),
      camIcon: r.querySelector('.js-cam-icon'),
      camLabel: r.querySelector('.js-cam-label'),
      holdBtn: r.querySelector('.js-hold-btn'),
      holdLabel: r.querySelector('.js-hold-label'),
      explodeBtn: r.querySelector('.js-explode-btn'),
      explodeLabel: r.querySelector('.js-explode-label'),
      hint: r.querySelector('.js-hint'),
      guide: r.querySelector('.js-guide'),
      guideIcon: r.querySelector('.js-guide-icon'),
      placeBtn: r.querySelector('.js-place-btn'),
      tray: r.querySelector('.js-tray'),
      picker: r.querySelector('.js-picker'),
      replaceBtn: r.querySelector('.js-replace-btn'),
      resetBtn: r.querySelector('.js-reset-btn')
    };
  }

  bindEvents() {
    const { root, stage, camBtn, holdBtn, explodeBtn, placeBtn, replaceBtn, resetBtn } = this.els;

    root.querySelector('.js-start-ar').addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playMenuSelect();
      this.started = true;
      this.els.startOverlay.style.display = 'none';
      this.tracker.requestGyroPermission().finally(() => this.startCamera(true));
    });

    root.querySelector('.js-start-fallback').addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playPageTurn(1);
      this.started = true;
      this.els.startOverlay.style.display = 'none';
      this.isPlacedOnWall = true;
      this.syncUI();
    });

    camBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playButtonDown('yellow');
      if (this.cameraActive) {
        this.setHoldMode(false);
        this.stopCamera();
      } else {
        this.tracker.requestGyroPermission().finally(() => this.startCamera(true));
      }
    });

    holdBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playMetalClick();
      this.setHoldMode(!this.isHoldMode);
    });

    explodeBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playMetalClick();
      this.wmExploded = !this.wmExploded;
      this.syncUI();
    });

    placeBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.placeClockOnWall();
    });

    replaceBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playPageTurn(-1);
      this.setHoldMode(false);
      this.isPlacedOnWall = false;
      this.tracker.unanchor();
      this.syncUI();
    });

    resetBtn.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playPageTurn(-1);
      this.placed = { g1: false, g2: false, g3: false, g4: false };
      this.springPower = 0;
      this.celebrated = false;
      if (this.scene3d) this.scene3d.rebuildClock(this.theme, this.placed);
      this.refreshTray();
      this.syncUI();
    });

    root.querySelector('.js-scale-down').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.adjustScale(-0.12);
    });
    root.querySelector('.js-scale-up').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.adjustScale(0.12);
    });

    this.els.picker.querySelectorAll('[data-theme-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-theme-idx'));
        if (!this.selectedWatchId && idx === this.themeIndex) return;
        this.selectedWatchId = null;
        this.wmExploded = false;
        this.themeIndex = idx;
        this.sound.playPageTurn(1);
        this.app.setGameBackground(this.theme.fallbackBg);
        this.els.backdrop.style.backgroundColor = this.theme.fallbackBg;
        if (this.scene3d) this.scene3d.rebuildClock(this.theme, this.placed);
        this.refreshTray();
        this._syncPickerActive();
        this.syncUI();
      });
    });

    this.els.picker.querySelectorAll('[data-watch-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const watchId = btn.getAttribute('data-watch-id');
        if (!watchId || this.selectedWatchId === watchId) return;
        this.selectedWatchId = watchId;
        this.wmExploded = false;
        this.sound.playMenuSelect();
        if (this.scene3d) this.scene3d.buildWatchMakerModel(watchId);
        this._syncPickerActive();
        this.syncUI();
      });
    });

    this._bindTrayItems();

    stage.addEventListener('pointerdown', (e) => this._handleStageDown(e));
    window.addEventListener('pointermove', this._onPointerMove, { passive: false });
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
  }

  _bindTrayItems() {
    this.els.tray.querySelectorAll('.ar-tray-item').forEach((item) => {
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
        if (this.scene3d) {
          this.scene3d.startGearDragPreview(gearDef);
          this.scene3d.updateGearDragPreview(e.clientX, e.clientY, gearId);
        }
      });
    });
  }

  refreshTray() {
    this.els.tray.innerHTML = this._buildTrayHtml();
    this._bindTrayItems();
  }

  placeClockOnWall() {
    this.isPlacedOnWall = true;
    this.tracker.anchorToWall(1.65);
    this.sound.playMetalClick();
    this.syncUI();
  }

  setHoldMode(val) {
    this.isHoldMode = Boolean(val);
    const { video, freezeCanvas } = this.els;
    if (this.isHoldMode && this.cameraActive && video && video.readyState >= 2) {
      // Snapshot current live camera frame so background freezes cleanly while assembling
      const rect = this.els.stage.getBoundingClientRect();
      const w = Math.max(320, Math.round(rect.width));
      const h = Math.max(240, Math.round(rect.height));
      freezeCanvas.width = w;
      freezeCanvas.height = h;
      const ctx = freezeCanvas.getContext('2d');
      const cover = Math.max(w / video.videoWidth, h / video.videoHeight);
      const cw = w / cover;
      const ch = h / cover;
      ctx.drawImage(video, (video.videoWidth - cw) / 2, (video.videoHeight - ch) / 2, cw, ch, 0, 0, w, h);
      freezeCanvas.classList.add('is-active');
      if (this.scene3d) {
        this.scene3d.viewYaw = 0;
        this.scene3d.viewPitch = 0;
      }
    } else {
      freezeCanvas.classList.remove('is-active');
      this.tracker.resetVisualHistory();
    }
    this.syncUI();
  }

  adjustScale(delta) {
    this.clockScale = Math.max(0.55, Math.min(1.55, this.clockScale + delta));
    this.sound.playButtonUp('yellow');
  }

  async startCamera(isUserGesture) {
    if (this.cameraActive || this.cameraRequested) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.syncUI();
      return;
    }
    this.cameraRequested = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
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
      this.tracker.resetVisualHistory();
      this.syncUI();
    } catch (_) {
      this.cameraActive = false;
      if (isUserGesture) this.sound.playGentleNudge();
      this.syncUI();
    } finally {
      this.cameraRequested = false;
    }
  }

  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.els.video) this.els.video.srcObject = null;
    this.cameraActive = false;
    this.tracker.resetVisualHistory();
    this.syncUI();
  }

  _syncPickerActive() {
    if (!this.els.picker) return;
    this.els.picker.querySelectorAll('[data-theme-idx]').forEach((b) => {
      const idx = Number(b.getAttribute('data-theme-idx'));
      b.classList.toggle('is-active', !this.selectedWatchId && idx === this.themeIndex);
    });
    this.els.picker.querySelectorAll('[data-watch-id]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-watch-id') === this.selectedWatchId);
    });
  }

  syncUI() {
    if (!this.els.video) return;
    const isWatchMaker = Boolean(this.selectedWatchId);

    this.els.video.classList.toggle('is-active', this.cameraActive);
    this.els.backdrop.classList.toggle('is-hidden', this.cameraActive);
    this.els.camBtn.classList.toggle('is-on', this.cameraActive);
    this.els.camIcon.innerHTML = this.cameraActive ? (UI_ICONS.camera || '') : (UI_ICONS.cameraOff || '');
    this.els.camLabel.textContent = this.cameraActive ? 'AR ON' : 'AR カメラ';

    const showHold = this.cameraActive && this.isPlacedOnWall;
    this.els.holdBtn.style.display = showHold ? 'inline-flex' : 'none';
    this.els.holdBtn.classList.toggle('is-hold', this.isHoldMode);
    this.els.holdLabel.textContent = this.isHoldMode
      ? 'ライブに もどす'
      : (isWatchMaker ? 'とめて まわす' : 'とめて くみたて');

    const showExplode = isWatchMaker && this.isPlacedOnWall;
    this.els.explodeBtn.style.display = showExplode ? 'inline-flex' : 'none';
    this.els.explodeBtn.classList.toggle('is-hold', this.wmExploded);
    this.els.explodeLabel.textContent = this.wmExploded ? 'もとにもどす' : 'なかみ みる';

    this.els.placeBtn.style.display = this.isPlacedOnWall ? 'none' : 'inline-flex';
    this.els.tray.style.display = (!isWatchMaker && this.isPlacedOnWall && !this.allGearsPlaced) ? 'flex' : 'none';
    this.els.replaceBtn.style.display = (this.isPlacedOnWall && this.cameraActive) ? 'inline-flex' : 'none';
    this.els.resetBtn.style.display = (!isWatchMaker && this.isPlacedOnWall && this.allGearsPlaced) ? 'inline-flex' : 'none';

    if (!this.isPlacedOnWall) {
      this.els.hint.textContent = 'かべに むけて「かべに かける！」をおしてね';
    } else if (isWatchMaker) {
      const m = this.selectedWatchModel;
      this.els.hint.textContent = m ? `${m.name} を かざっているよ！` : 'とけいを かざっているよ！';
    } else if (!this.allGearsPlaced) {
      const n = GEAR_SLOTS.filter((s) => this.placed[s.id]).length;
      this.els.hint.textContent = `はぐるまを はめよう！ (${n}/4)`;
    } else if (this.springPower < 8) {
      this.els.hint.textContent = 'みぎの ぜんまいカギを ぐるぐる まわそう！';
    } else {
      this.els.hint.textContent = 'かべで カチコチ うごいているよ！';
    }
  }

  _handleStageDown(e) {
    this.sound.unlock();
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 2-finger pinch to scale 3D clock
    if (this.activePointers.size === 2) {
      this.draggingOrbit = null;
      const pts = Array.from(this.activePointers.values());
      this.pinchStart = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        scale: this.clockScale
      };
      return;
    }

    // If not placed on wall yet, tapping anywhere on the wall places the clock immediately!
    if (!this.isPlacedOnWall) {
      e.preventDefault();
      this.placeClockOnWall();
      return;
    }

    if (this.scene3d && !this.selectedWatchId) {
      const hit = this.scene3d.hitTest(e.clientX, e.clientY);
      if (hit === 'wind-key') {
        e.preventDefault();
        const center = this.scene3d.getWindKeyClientCenter() || { x: e.clientX, y: e.clientY };
        const startAng = Math.atan2(e.clientY - center.y, e.clientX - center.x) * RAD;
        this.draggingWindKey = {
          pointerId: e.pointerId,
          cx: center.x,
          cy: center.y,
          lastAng: startAng,
          moved: false
        };
        return;
      }
      if (hit === 'swing-pendulum') {
        e.preventDefault();
        this.pendulumAmp = 22;
        this.sound.playPendulumTick(false);
        return;
      }
      if (hit === 'drag-hand' && this.allGearsPlaced) {
        e.preventDefault();
        this.draggingHand = { pointerId: e.pointerId };
        this._updateHandFromPointer(e.clientX, e.clientY);
        return;
      }
    }

    // In fallback or hold mode, allow 3D tilt/spin inspection by dragging empty space
    if (!this.cameraActive || this.isHoldMode) {
      e.preventDefault();
      this.draggingOrbit = {
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY
      };
    }
  }

  _handlePointerMove(e) {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (this.pinchStart && this.activePointers.size === 2) {
      e.preventDefault();
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      this.clockScale = Math.max(0.55, Math.min(1.55, this.pinchStart.scale * (dist / Math.max(10, this.pinchStart.dist))));
      return;
    }

    if (this.draggingGear && this.draggingGear.pointerId === e.pointerId) {
      e.preventDefault();
      if (this.scene3d) {
        this.scene3d.updateGearDragPreview(e.clientX, e.clientY, this.draggingGear.id);
      }
      return;
    }

    if (this.draggingWindKey && this.draggingWindKey.pointerId === e.pointerId) {
      e.preventDefault();
      const wk = this.draggingWindKey;
      const ang = Math.atan2(e.clientY - wk.cy, e.clientX - wk.cx) * RAD;
      let delta = ang - wk.lastAng;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      wk.lastAng = ang;
      if (Math.abs(delta) > 1.5) {
        wk.moved = true;
        this._windByDegrees(Math.abs(delta));
      }
      return;
    }

    if (this.draggingHand && this.draggingHand.pointerId === e.pointerId) {
      e.preventDefault();
      this._updateHandFromPointer(e.clientX, e.clientY);
      return;
    }

    if (this.draggingOrbit && this.draggingOrbit.pointerId === e.pointerId && this.scene3d) {
      e.preventDefault();
      const dx = e.clientX - this.draggingOrbit.lastX;
      const dy = e.clientY - this.draggingOrbit.lastY;
      this.draggingOrbit.lastX = e.clientX;
      this.draggingOrbit.lastY = e.clientY;
      if (this.selectedWatchId) {
        // Full 360-degree spin so kids can inspect back suction cup & exposed movement box!
        this.scene3d.viewYaw += dx * 0.011;
        this.scene3d.viewPitch = Math.max(-0.95, Math.min(0.95, this.scene3d.viewPitch + dy * 0.008));
      } else {
        this.scene3d.viewYaw = Math.max(-0.85, Math.min(0.85, this.scene3d.viewYaw + dx * 0.008));
        this.scene3d.viewPitch = Math.max(-0.55, Math.min(0.55, this.scene3d.viewPitch + dy * 0.006));
      }
    }
  }

  _handlePointerUp(e) {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) this.pinchStart = null;

    if (this.draggingGear && this.draggingGear.pointerId === e.pointerId) {
      const { id, def } = this.draggingGear;
      const res = this.scene3d
        ? this.scene3d.updateGearDragPreview(e.clientX, e.clientY, id)
        : { hit: false };
      if (this.scene3d) this.scene3d.endGearDragPreview(id);
      this.draggingGear = null;

      if (res.hit) {
        this._snapGearIn(id, def.size);
      } else {
        this.sound.playGentleNudge();
      }
    }

    if (this.draggingWindKey && this.draggingWindKey.pointerId === e.pointerId) {
      if (!this.draggingWindKey.moved) {
        this._windByDegrees(90);
      }
      this.draggingWindKey = null;
    }

    if (this.draggingHand && this.draggingHand.pointerId === e.pointerId) {
      this.draggingHand = null;
    }
    if (this.draggingOrbit && this.draggingOrbit.pointerId === e.pointerId) {
      this.draggingOrbit = null;
    }
  }

  _snapGearIn(slotId, size) {
    this.placed[slotId] = true;
    this.sound.playGearSnap(size);
    if (this.scene3d) this.scene3d.setGearPlaced(slotId, true);
    const item = this.els.tray.querySelector(`.ar-tray-item[data-gear-id="${slotId}"]`);
    if (item) item.classList.add('is-placed');

    if (this.allGearsPlaced) {
      this.sound.playSuccessFanfare();
      this.springPower = Math.max(this.springPower, 22);
      this.pendulumAmp = 16;
      if (this.isHoldMode) this.setHoldMode(false);
    }
    this.syncUI();
  }

  _windByDegrees(absDeg) {
    if (!this.allGearsPlaced) {
      this.sound.playGentleNudge();
      return;
    }
    this.windKeyAngle = (this.windKeyAngle + absDeg * 1.4) % 360;
    this.springPower = Math.min(100, this.springPower + absDeg * 0.24);
    this.pendulumAmp = Math.max(this.pendulumAmp, 17);
    this.windAccumDeg += absDeg;
    if (this.windAccumDeg >= 36) {
      this.windAccumDeg = 0;
      this.sound.playMetalClick();
    }
    this.syncUI();

    if (!this.celebrated && this.springPower >= 55) {
      this.celebrated = true;
      this._triggerCuckoo();
      setTimeout(() => {
        if (!this.els.root) return;
        showCelebrationOverlay(this.els.root, {
          title: 'はぐるまどけい かんせい！',
          subtitle: 'おへやの かべで りったいに カチコチ うごいたよ！',
          btnLabel: 'かざって あそぶ',
          sound: this.sound,
          onNext: () => this.syncUI()
        });
      }, 650);
    }
  }

  _updateHandFromPointer(clientX, clientY) {
    if (!this.scene3d) return;
    const localPt = this.scene3d.screenToClockLocal(clientX, clientY);
    if (!localPt) return;
    const prevMin = this.minuteAngle;
    let deg = Math.atan2(localPt.x, localPt.y) * RAD;
    if (deg < 0) deg += 360;

    let delta = deg - prevMin;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    this.minuteAngle = deg;
    this.hourAngle = (this.hourAngle + delta / 12 + 360) % 360;
    this.baseAngle += delta * 0.65;

    if ((prevMin > 330 && deg < 30) || (prevMin < 30 && deg > 330)) {
      this._triggerCuckoo();
    }
  }

  _triggerCuckoo() {
    this.cuckooTimer = 1.6;
    this.sound.playCuckoo();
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
      const dtMs = now - this.lastFrameTime;
      if (dtMs < 32) return; // 30fps cap for cool iPad battery performance
      this.lastFrameTime = now;
      const dt = Math.min(0.08, dtMs / 1000);
      this.timeSec += dt;

      const stageW = (this.els.stage && this.els.stage.clientWidth) || window.innerWidth || 1024;
      const stageH = (this.els.stage && this.els.stage.clientHeight) || window.innerHeight || 768;

      this.tracker.update(dt, this.els.video, stageW, stageH, {
        trackVideo: this.cameraActive && !this.isHoldMode
      });
      this._stepSimulation(dt);

      if (this.scene3d && this.scene3d.ready) {
        const swing = Math.sin(this.pendulumPhase) * this.pendulumAmp;
        const cuckooLift = this.cuckooTimer > 0 ? Math.sin(Math.min(1, this.cuckooTimer) * Math.PI) : 0;
        const { guideVisible, guideAngleDeg } = this.scene3d.renderFrame({
          tracker: this.tracker,
          isPlacedOnWall: this.isPlacedOnWall,
          isHoldMode: this.isHoldMode,
          clockScale: this.clockScale,
          baseAngle: this.baseAngle,
          minuteAngle: this.minuteAngle,
          hourAngle: this.hourAngle,
          springPower: this.springPower,
          pendulumAngle: swing,
          windKeyAngle: this.windKeyAngle,
          cuckooLift,
          timeSec: this.timeSec,
          dt,
          wmExploded: this.wmExploded
        });
        this._syncGuide(guideVisible, guideAngleDeg);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _stepSimulation(dt) {
    if (this.allGearsPlaced && this.springPower > 0) {
      const speed = 30 + this.springPower * 0.72;
      this.baseAngle = (this.baseAngle + speed * dt) % 3600;
      this.minuteAngle = (this.minuteAngle + speed * 0.32 * dt) % 360;
      this.hourAngle = (this.hourAngle + speed * 0.026 * dt) % 360;
      this.springPower = Math.max(0, this.springPower - dt * 2.0);
      if (this.springPower === 0) this.syncUI();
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

  _syncGuide(visible, angleDeg) {
    if (!this.els.guide || !this.els.guideIcon) return;
    if (visible) {
      const rad = angleDeg * DEG;
      const rx = Math.cos(rad) * 110;
      const ry = Math.sin(rad) * 80;
      this.els.guide.style.opacity = '1';
      this.els.guide.style.transform = `translate3d(calc(-50% + ${rx.toFixed(1)}px), calc(-50% + ${ry.toFixed(1)}px), 0)`;
      this.els.guideIcon.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
    } else {
      this.els.guide.style.opacity = '0';
    }
  }
}
