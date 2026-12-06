import { showCelebrationOverlay } from '../core/celebration.js';
import {
  CLOCK_THEMES,
  GEAR_SLOTS,
  renderGearSvg,
  renderWallClockSvg,
  UI_ICONS
} from './ar-clock-lab-assets.js?v=29.3';
import {
  launchArQuickLookClock,
  revokeLastUsdzUrl,
  supportsArQuickLook
} from './ar-clock-lab-usdz.js?v=29.3';

const STYLE_ID = 'ar-clock-lab-style';
const POWER_CIRCUMFERENCE = 672;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const CAMERA_VFOV_RAD = 58 * DEG;

const TRACK_W = 64;
const TRACK_H = 48;

/* ---------- Minimal Quaternion Math for iOS/iPadOS Spatial Anchoring ---------- */

function quatMultiply(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
}

function quatInverse(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

function quatNormalize(q) {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

function quatNlerp(a, b, t) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  return quatNormalize([
    a[0] + (sign * b[0] - a[0]) * t,
    a[1] + (sign * b[1] - a[1]) * t,
    a[2] + (sign * b[2] - a[2]) * t,
    a[3] + (sign * b[3] - a[3]) * t
  ]);
}

function rotateVecByQuat(v, q) {
  const qv = [v[0], v[1], v[2], 0];
  const res = quatMultiply(quatMultiply(q, qv), quatInverse(q));
  return [res[0], res[1], res[2]];
}

function quatFromDeviceOrientation(alphaDeg, betaDeg, gammaDeg, screenAngleDeg) {
  const x = betaDeg * DEG;
  const y = alphaDeg * DEG;
  const z = -gammaDeg * DEG;

  const c1 = Math.cos(x / 2), s1 = Math.sin(x / 2);
  const c2 = Math.cos(y / 2), s2 = Math.sin(y / 2);
  const c3 = Math.cos(z / 2), s3 = Math.sin(z / 2);

  const qEuler = [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 - s1 * s2 * c3,
    c1 * c2 * c3 + s1 * s2 * s3
  ];

  const qBack = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  const halfOrient = -(screenAngleDeg * DEG) / 2;
  const qScreen = [0, 0, Math.sin(halfOrient), Math.cos(halfOrient)];

  return quatNormalize(quatMultiply(quatMultiply(qEuler, qBack), qScreen));
}

function getScreenAngle() {
  if (window.screen && window.screen.orientation && typeof window.screen.orientation.angle === 'number') {
    return window.screen.orientation.angle;
  }
  return typeof window.orientation === 'number' ? window.orientation : 0;
}

/* ---------- Wall Plane & Lighting Analyzer (Sobel Architectural Line Fitting) ---------- */

function analyzeWallPlane(gray, w, h) {
  // Detect dominant near-vertical wall edge angle (roll) and near-horizontal ceiling/baseboard slope (3D yaw)
  let sumVertSin = 0, sumVertCos = 0, vertWeight = 0;
  let sumHorzAngle = 0, horzWeight = 0;

  // Also sample room light gradient (left vs right, top vs bottom) for realistic wall shadow direction
  let leftLum = 0, rightLum = 0, topLum = 0, bottomLum = 0;
  const halfW = w >> 1;
  const halfH = h >> 1;

  for (let y = 2; y < h - 2; y++) {
    const row = y * w;
    for (let x = 2; x < w - 2; x++) {
      const lum = gray[row + x];
      if (x < halfW) leftLum += lum; else rightLum += lum;
      if (y < halfH) topLum += lum; else bottomLum += lum;

      // 3x3 Sobel gradient
      const gx =
        -gray[row - w + x - 1] + gray[row - w + x + 1]
        - 2 * gray[row + x - 1] + 2 * gray[row + x + 1]
        - gray[row + w + x - 1] + gray[row + w + x + 1];
      const gy =
        -gray[row - w + x - 1] - 2 * gray[row - w + x] - gray[row - w + x + 1]
        + gray[row + w + x - 1] + 2 * gray[row + w + x] + gray[row + w + x + 1];

      const mag = Math.hypot(gx, gy);
      if (mag < 75) continue;

      // Edge tangent direction in [-90, 90] deg (0 = horizontal, +-90 = vertical)
      let edgeDeg = Math.atan2(gy, gx) * RAD + 90;
      if (edgeDeg > 90) edgeDeg -= 180;
      if (edgeDeg < -90) edgeDeg += 180;

      // Near-vertical wall edges (pillars, corners, doorframes): |edgeDeg| >= 62 deg
      if (Math.abs(edgeDeg) >= 62) {
        const tiltFromVert = edgeDeg > 0 ? edgeDeg - 90 : edgeDeg + 90; // [-28..+28]
        const rad2 = tiltFromVert * 2 * DEG;
        sumVertSin += Math.sin(rad2) * mag;
        sumVertCos += Math.cos(rad2) * mag;
        vertWeight += mag;
      } else if (Math.abs(edgeDeg) <= 32) {
        // Near-horizontal architectural lines (ceiling edge, baseboards, shelves)
        // Upper/lower region lines carry the strongest perspective slope for wall yaw
        const posWeight = (y < h * 0.36 || y > h * 0.68) ? mag * 1.6 : mag;
        sumHorzAngle += edgeDeg * posWeight;
        horzWeight += posWeight;
      }
    }
  }

  const detectedRoll = vertWeight > 2500
    ? Math.max(-22, Math.min(22, (Math.atan2(sumVertSin, sumVertCos) * RAD) / 2))
    : 0;

  // Perspective slope of ceiling/baseboard relative to wall vertical -> estimate wall 3D yaw
  let detectedYaw = 0;
  if (horzWeight > 2500) {
    const avgHorzSlope = sumHorzAngle / horzWeight;
    const relativeSlope = avgHorzSlope - detectedRoll;
    // Map observed perspective slope to realistic 3D wall yaw (clamped to +-34 deg)
    detectedYaw = Math.max(-34, Math.min(34, -relativeSlope * 1.45));
  }

  const totalHalf = ((w - 4) * (h - 4)) / 2 || 1;
  const lightBiasX = ((rightLum - leftLum) / totalHalf) / 35; // + = brighter on right -> shadow goes left
  const lightBiasY = ((bottomLum - topLum) / totalHalf) / 35;

  return {
    wallRollDeg: detectedRoll,
    wallYawDeg: detectedYaw,
    shadowOffsetX: Math.max(-14, Math.min(14, -lightBiasX * 10 + 4)),
    shadowOffsetY: Math.max(2, Math.min(16, -lightBiasY * 8 + 7))
  };
}

/* ---------- Real-Time Camera Visual Wall Tracker ---------- */

function estimateFrameShift(prev, curr, w, h) {
  const padX = 12;
  const padY = 10;
  const maxR = 8;

  let bestOx = 0;
  let bestOy = 0;
  let bestSad = Infinity;
  let secondSad = Infinity;

  for (let oy = -maxR; oy <= maxR; oy += 2) {
    for (let ox = -maxR; ox <= maxR; ox += 2) {
      let sad = 0;
      for (let y = padY; y < h - padY; y += 2) {
        const rowPrev = y * w;
        const rowCurr = (y + oy) * w + ox;
        for (let x = padX; x < w - padX; x += 2) {
          const d = prev[rowPrev + x] - curr[rowCurr + x];
          sad += d < 0 ? -d : d;
        }
      }
      if (sad < bestSad) {
        secondSad = bestSad;
        bestSad = sad;
        bestOx = ox;
        bestOy = oy;
      } else if (sad < secondSad) {
        secondSad = sad;
      }
    }
  }

  let fineOx = bestOx;
  let fineOy = bestOy;
  let fineSad = Infinity;
  const sadAt = (ox, oy) => {
    let sad = 0;
    for (let y = padY; y < h - padY; y += 1) {
      const rowPrev = y * w;
      const rowCurr = (y + oy) * w + ox;
      for (let x = padX; x < w - padX; x += 2) {
        const d = prev[rowPrev + x] - curr[rowCurr + x];
        sad += d < 0 ? -d : d;
      }
    }
    return sad;
  };

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const ox = Math.max(-maxR, Math.min(maxR, bestOx + dx));
      const oy = Math.max(-maxR, Math.min(maxR, bestOy + dy));
      const s = sadAt(ox, oy);
      if (s < fineSad) {
        fineSad = s;
        fineOx = ox;
        fineOy = oy;
      }
    }
  }

  let subX = fineOx;
  let subY = fineOy;
  if (fineOx > -maxR && fineOx < maxR) {
    const sL = sadAt(fineOx - 1, fineOy);
    const sR = sadAt(fineOx + 1, fineOy);
    const denom = sL - 2 * fineSad + sR;
    if (denom > 1) subX += Math.max(-0.5, Math.min(0.5, 0.5 * (sL - sR) / denom));
  }
  if (fineOy > -maxR && fineOy < maxR) {
    const sU = sadAt(fineOx, fineOy - 1);
    const sD = sadAt(fineOx, fineOy + 1);
    const denom = sU - 2 * fineSad + sD;
    if (denom > 1) subY += Math.max(-0.5, Math.min(0.5, 0.5 * (sU - sD) / denom));
  }

  const meanDiff = fineSad / (((h - 2 * padY) * (w - 2 * padX)) / 2);
  const confident = meanDiff < 38 && (secondSad - bestSad > 60 || Math.hypot(subX, subY) < 0.6);
  return { dx: subX, dy: subY, confident };
}

export default class ArClockLabGame {
  constructor(mountEl, app) {
    this.mountEl = mountEl;
    this.app = app;
    this.sound = app.sound;

    this.themeIndex = 0;
    this.placed = { g1: false, g2: false, g3: false, g4: false };
    this.isPinned = false;
    this.celebrated = false;
    this.started = false;
    this.hasQuickLook = supportsArQuickLook();
    this.exportingUsdz = false;

    // AR camera & dual-engine spatial tracking state
    this.stream = null;
    this.cameraActive = false;
    this.cameraRequested = false;
    this.gyroActive = false;
    this.rawCamQuat = null;
    this.smoothCamQuat = null;
    this.anchorQuat = null;
    this.anchorOffsetX = 0;
    this.anchorOffsetY = 0;

    // Detected real-wall plane fit (roll, 3D yaw, room light shadow)
    this.wallRollDeg = 0;
    this.wallYawDeg = 0;
    this.wallPitchDeg = 0;
    this.wallShadowX = 4;
    this.wallShadowY = 8;

    // Camera optical-flow wall tracker
    this.trackCanvas = document.createElement('canvas');
    this.trackCanvas.width = TRACK_W;
    this.trackCanvas.height = TRACK_H;
    this.trackCtx = this.trackCanvas.getContext('2d', { willReadFrequently: true });
    this.prevGray = null;
    this.currGray = new Uint8Array(TRACK_W * TRACK_H);
    this.visX = 0;
    this.visY = 0;
    this.visualTrackingLive = false;

    // Clock unpinned screen offset & scale
    this.clockX = 0;
    this.clockY = 0;
    this.clockScale = 1.0;

    // Projected AR spatial transform state
    this.projX = 0;
    this.projY = 0;
    this.projRotX = 0;
    this.projRotY = 0;
    this.projRotZ = 0;
    this.projVisible = true;
    this.guideAngle = 0;
    this.guideVisible = false;

    // Mechanical simulation state
    this.springPower = 0;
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
  }

  unmount() {
    this.stopLoop();
    this.stopCamera();
    revokeLastUsdzUrl();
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
    this.prevGray = null;
    if (this.els.video && !this.els.video.paused) {
      try {
        this.els.video.pause();
      } catch (_) {}
    }
  }

  onResume() {
    this.paused = false;
    this.prevGray = null;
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
      .ar-start-overlay {
        position: absolute;
        inset: 0;
        z-index: 45;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 16px;
        padding: 24px;
        background: rgba(20, 38, 42, 0.72);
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
        font-size: 22px;
        font-weight: 900;
      }
      .ar-start-desc {
        margin: 0;
        font-size: 15px;
        font-weight: 700;
        line-height: 1.5;
        color: #5B4336;
      }
      .ar-start-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        width: 100%;
        height: 58px;
        border: none;
        border-radius: 999px;
        background: #34D399;
        color: #0F3B2E;
        font-family: inherit;
        font-size: 19px;
        font-weight: 900;
        cursor: pointer;
        box-shadow: 0 5px 0 #159A6B;
        transition: transform 0.1s ease;
      }
      .ar-start-btn:active {
        transform: translateY(3px);
      }
      .ar-start-subbtn {
        border: none;
        background: transparent;
        color: #6B5344;
        font-family: inherit;
        font-size: 14px;
        font-weight: 800;
        padding: 8px 16px;
        cursor: pointer;
      }

      .ar-reticle {
        position: absolute;
        inset: 76px 24px 128px;
        pointer-events: none;
        opacity: 0.34;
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
        top: max(12px, env(safe-area-inset-top));
        left: 68px;
        right: 68px;
        z-index: 20;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 6px;
        pointer-events: none;
      }
      .ar-pill-btn, .ar-status-pill {
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 40px;
        padding: 0 14px;
        border: none;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.2);
        color: #FFFFFF;
        font-family: inherit;
        font-size: 14px;
        font-weight: 800;
        letter-spacing: 0.02em;
        cursor: pointer;
        transition: transform 0.12s ease, background-color 0.2s ease;
      }
      .ar-pill-btn:active {
        transform: scale(0.94);
      }
      .ar-pill-btn.is-on {
        background: rgba(52, 211, 153, 0.9);
        color: #0F3B2E;
      }
      .ar-pill-btn.is-accent {
        background: rgba(247, 201, 72, 0.94);
        color: #4A2C1A;
      }
      .ar-status-pill {
        cursor: default;
        background: rgba(20, 34, 40, 0.48);
      }

      .ar-stage {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 10;
        perspective: 820px;
      }
      .ar-clock-wrap {
        position: relative;
        width: min(72vw, 320px);
        max-height: 64vh;
        aspect-ratio: 340 / 450;
        will-change: transform, opacity;
        transform-style: preserve-3d;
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

      .ar-offscreen-guide {
        position: absolute;
        top: 50%;
        left: 50%;
        z-index: 22;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 14px 6px 8px;
        border-radius: 999px;
        background: rgba(20, 34, 40, 0.65);
        color: #FFFFFF;
        font-size: 14px;
        font-weight: 800;
        pointer-events: none;
        opacity: 0;
        will-change: transform, opacity;
      }
      .ar-guide-icon {
        display: inline-flex;
        will-change: transform;
      }

      .ar-bottom-dock {
        position: absolute;
        left: 16px;
        right: 16px;
        bottom: max(14px, env(safe-area-inset-bottom));
        z-index: 25;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        pointer-events: none;
      }
      .ar-tray {
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 10px 16px;
        border-radius: 26px;
        background: rgba(20, 34, 40, 0.5);
        max-width: 100%;
      }
      .ar-tray-item {
        width: 70px;
        height: 70px;
        border-radius: 18px;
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
        width: 56px;
        height: 56px;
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
        width: 40px;
        height: 40px;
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
        background: rgba(255, 255, 255, 0.2);
        color: #FFFFFF;
        font-family: inherit;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: transform 0.12s ease, background-color 0.2s ease;
      }
      .ar-theme-chip.is-active {
        background: #FFFFFF;
        color: #244A59;
      }
      .ar-theme-chip.is-arkit {
        background: #F7C948;
        color: #4A2C1A;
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

    const arIcon = UI_ICONS.arCube || '';
    const arKitBtnHtml = this.hasQuickLook
      ? `<button type="button" class="ar-theme-chip is-arkit js-arkit-btn">${arIcon}<span class="js-arkit-label">ARKit かべにおく</span></button>`
      : '';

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
            <span class="js-cam-icon">${UI_ICONS.cameraOff || ''}</span>
            <span class="js-cam-label">AR カメラ</span>
          </button>
          <button type="button" class="ar-pill-btn js-pin-btn ${this.isPinned ? 'is-on' : 'is-accent'}">
            ${UI_ICONS.pin || ''}
            <span class="js-pin-label">${this.isPinned ? 'かべに フィットちゅう' : 'かべに フィット'}</span>
          </button>
          <div class="ar-status-pill js-hint-text">かべを うつして フィットしよう！</div>
        </div>

        <div class="ar-stage js-ar-stage">
          <div class="ar-clock-wrap ${this.isPinned ? 'is-pinned' : ''}">
            ${renderWallClockSvg(theme, this.placed, this.isPinned)}
          </div>
        </div>

        <div class="ar-offscreen-guide js-guide">
          <span class="ar-guide-icon js-guide-icon">${UI_ICONS.guideArrow || ''}</span>
          <span>とけいは こっち</span>
        </div>

        <div class="ar-bottom-dock">
          <div class="ar-tray js-gear-tray" style="display:${this.allGearsPlaced ? 'none' : 'flex'};">
            ${trayHtml}
          </div>
          <div class="ar-controls-row">
            <button type="button" class="ar-size-btn js-scale-down" aria-label="ちいさく">${UI_ICONS.minus || ''}</button>
            <button type="button" class="ar-size-btn js-scale-up" aria-label="おおきく">${UI_ICONS.plus || ''}</button>
            ${themeChips}
            ${arKitBtnHtml}
            <button type="button" class="ar-theme-chip js-reset-btn" style="display:${this.allGearsPlaced ? 'inline-flex' : 'none'};">もういちど</button>
          </div>
        </div>

        <div class="ar-start-overlay js-start-overlay">
          <div class="ar-start-card">
            <h2 class="ar-start-title">おへや かべかけ とけい AR</h2>
            <p class="ar-start-desc">カメラで おへやの かべを うつして、<br/>かべに ぴったり フィットさせよう！</p>
            <button type="button" class="ar-start-btn js-start-ar-btn">
              ${UI_ICONS.camera || ''}
              <span>ARを はじめる</span>
            </button>
            <button type="button" class="ar-start-subbtn js-start-fallback-btn">カメラなしで あそぶ</button>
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
      stage: root.querySelector('.js-ar-stage'),
      video: root.querySelector('.ar-video-layer'),
      backdrop: root.querySelector('.ar-room-backdrop'),
      reticle: root.querySelector('.ar-reticle'),
      startOverlay: root.querySelector('.js-start-overlay'),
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
      guide: root.querySelector('.js-guide'),
      guideIcon: root.querySelector('.js-guide-icon'),
      tray: root.querySelector('.js-gear-tray'),
      resetBtn: root.querySelector('.js-reset-btn'),
      arkitBtn: root.querySelector('.js-arkit-btn'),
      arkitLabel: root.querySelector('.js-arkit-label'),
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
    const { root, camBtn, pinBtn, resetBtn, arkitBtn } = this.els;

    root.querySelector('.js-start-ar-btn').addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playMenuSelect();
      this.started = true;
      if (this.els.startOverlay) this.els.startOverlay.style.display = 'none';
      this.requestGyroPermission().finally(() => {
        this.startCamera(true);
      });
    });

    root.querySelector('.js-start-fallback-btn').addEventListener('click', () => {
      this.sound.unlock();
      this.sound.playPageTurn(1);
      this.started = true;
      if (this.els.startOverlay) this.els.startOverlay.style.display = 'none';
    });

    camBtn.addEventListener('click', () => {
      this.sound.unlock();
      if (this.cameraActive) {
        this.stopCamera();
        this.sound.playButtonDown('yellow');
      } else {
        this.sound.playButtonDown('yellow');
        this.requestGyroPermission().finally(() => {
          this.startCamera(true);
        });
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

    if (arkitBtn) {
      arkitBtn.addEventListener('click', async () => {
        if (this.exportingUsdz) return;
        this.sound.unlock();
        this.sound.playMetalClick();
        this.exportingUsdz = true;
        if (this.els.arkitLabel) this.els.arkitLabel.textContent = 'じゅんびちゅう...';
        try {
          await launchArQuickLookClock({
            theme: this.theme,
            placed: this.placed,
            hourAngle: this.hourAngle,
            minuteAngle: this.minuteAngle,
            baseAngle: this.baseAngle
          });
        } catch (_) {
          this.sound.playGentleNudge();
        } finally {
          this.exportingUsdz = false;
          if (this.els.arkitLabel) this.els.arkitLabel.textContent = 'ARKit かべにおく';
        }
      });
    }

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
  }

  requestGyroPermission() {
    if (this.gyroActive) return Promise.resolve();
    const attach = () => {
      if (this.gyroActive) return;
      this.gyroActive = true;
      window.addEventListener('deviceorientation', this._onOrientation, { passive: true });
    };

    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        return DeviceOrientationEvent.requestPermission()
          .then((res) => {
            if (res === 'granted') attach();
          })
          .catch(() => {});
      }
      if (typeof DeviceOrientationEvent !== 'undefined') {
        attach();
      }
    } catch (_) {}
    return Promise.resolve();
  }

  _handleOrientation(e) {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    const q = quatFromDeviceOrientation(e.alpha, e.beta, e.gamma, getScreenAngle());
    this.rawCamQuat = q;
    if (!this.smoothCamQuat) {
      this.smoothCamQuat = q;
    }
  }

  bindClockAndTrayEvents() {
    const { root, clockWrap } = this.els;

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

    clockWrap.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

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
      this.prevGray = null;
      this.syncCameraUI();
      this.updateHintText();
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
    this.prevGray = null;
    this.visualTrackingLive = false;
    this.syncCameraUI();
  }

  syncCameraUI() {
    if (!this.els.video) return;
    this.els.video.classList.toggle('is-active', this.cameraActive);
    this.els.backdrop.classList.toggle('is-hidden', this.cameraActive);
    this.els.camBtn.classList.toggle('is-on', this.cameraActive);
    this.els.camIcon.innerHTML = this.cameraActive ? (UI_ICONS.camera || '') : (UI_ICONS.cameraOff || '');
    this.els.camLabel.textContent = this.cameraActive ? 'AR カメラ ON' : 'AR カメラ';
  }

  /**
   * Capture a grayscale camera frame matching object-fit: cover into currGray.
   */
  captureCoverGray(stageW, stageH) {
    const video = this.els.video;
    if (!this.cameraActive || !video || video.readyState < 2 || !video.videoWidth || !this.trackCtx) {
      return false;
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const coverScale = Math.max(stageW / vw, stageH / vh);
    const cropW = stageW / coverScale;
    const cropH = stageH / coverScale;
    const cropX = (vw - cropW) / 2;
    const cropY = (vh - cropH) / 2;

    this.trackCtx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, TRACK_W, TRACK_H);
    const imgData = this.trackCtx.getImageData(0, 0, TRACK_W, TRACK_H).data;
    const curr = this.currGray;
    for (let i = 0, p = 0; i < curr.length; i++, p += 4) {
      curr[i] = (imgData[p] * 77 + imgData[p + 1] * 150 + imgData[p + 2] * 29) >> 8;
    }
    return true;
  }

  /**
   * Detect the real wall's vertical alignment, 3D perspective angle, and room light on pin.
   */
  fitToDetectedWall() {
    const stageH = (this.els.stage && this.els.stage.clientHeight) || window.innerHeight || 768;
    const stageW = (this.els.stage && this.els.stage.clientWidth) || window.innerWidth || 1024;
    if (this.captureCoverGray(stageW, stageH)) {
      const fit = analyzeWallPlane(this.currGray, TRACK_W, TRACK_H);
      this.wallRollDeg = fit.wallRollDeg;
      this.wallYawDeg = fit.wallYawDeg;
      this.wallShadowX = fit.shadowOffsetX;
      this.wallShadowY = fit.shadowOffsetY;
      this.prevGray = new Uint8Array(this.currGray);
    } else {
      this.wallRollDeg = 0;
      this.wallYawDeg = 0;
      this.wallShadowX = 4;
      this.wallShadowY = 8;
    }

    // Also align vertical pitch to gravity if gyro is active (a real wall is strictly vertical)
    if (this.smoothCamQuat) {
      const camFwd = rotateVecByQuat([0, 0, -1], this.smoothCamQuat);
      const camPitchRad = Math.asin(Math.max(-1, Math.min(1, camFwd[1])));
      this.wallPitchDeg = Math.max(-28, Math.min(28, camPitchRad * RAD));
    } else {
      this.wallPitchDeg = 0;
    }
  }

  togglePin() {
    this.isPinned = !this.isPinned;
    this.sound.playMetalClick();

    if (this.isPinned) {
      this.anchorOffsetX = this.clockX;
      this.anchorOffsetY = this.clockY;
      this.visX = this.clockX;
      this.visY = this.clockY;
      this.anchorQuat = this.smoothCamQuat ? this.smoothCamQuat.slice() : null;
      this.fitToDetectedWall();
    } else {
      this.anchorQuat = null;
      this.prevGray = null;
      this.visualTrackingLive = false;
      this.wallRollDeg = 0;
      this.wallYawDeg = 0;
      this.wallPitchDeg = 0;
      this.projRotX = 0;
      this.projRotY = 0;
      this.projRotZ = 0;
      this.projVisible = true;
      this.guideVisible = false;
    }

    this.els.clockWrap.classList.toggle('is-pinned', this.isPinned);
    this.els.reticle.classList.toggle('is-pinned', this.isPinned);
    this.els.pinBtn.classList.toggle('is-on', this.isPinned);
    this.els.pinBtn.classList.toggle('is-accent', !this.isPinned);
    this.els.pinLabel.textContent = this.isPinned ? 'かべに フィットちゅう' : 'かべに フィット';
    this.refreshClockVisuals();
    this.applyClockTransform();
  }

  adjustScale(delta) {
    this.clockScale = Math.max(0.58, Math.min(1.45, this.clockScale + delta));
    this.sound.playButtonUp('yellow');
    this.applyClockTransform();
  }

  stepVisualWallTracking(stageW, stageH) {
    if (!this.captureCoverGray(stageW, stageH)) {
      this.visualTrackingLive = false;
      return;
    }
    const curr = this.currGray;
    if (this.prevGray) {
      const { dx, dy, confident } = estimateFrameShift(this.prevGray, curr, TRACK_W, TRACK_H);
      if (confident) {
        const pxDx = dx * (stageW / TRACK_W);
        const pxDy = dy * (stageH / TRACK_H);
        this.visX = Math.max(-stageW * 1.4, Math.min(stageW * 1.4, this.visX + pxDx));
        this.visY = Math.max(-stageH * 1.4, Math.min(stageH * 1.4, this.visY + pxDy));
        this.visualTrackingLive = true;
      }
    } else {
      this.prevGray = new Uint8Array(TRACK_W * TRACK_H);
    }
    this.prevGray.set(curr);
  }

  updateSpatialProjection() {
    if (this.rawCamQuat) {
      this.smoothCamQuat = this.smoothCamQuat
        ? quatNlerp(this.smoothCamQuat, this.rawCamQuat, 0.28)
        : this.rawCamQuat.slice();
    }

    if (!this.isPinned) {
      this.projX = this.clockX;
      this.projY = this.clockY;
      this.projRotX = 0;
      this.projRotY = 0;
      this.projRotZ = 0;
      this.projVisible = true;
      this.guideVisible = false;
      return;
    }

    const stageH = (this.els.stage && this.els.stage.clientHeight) || window.innerHeight || 768;
    const stageW = (this.els.stage && this.els.stage.clientWidth) || window.innerWidth || 1024;
    const focal = stageH / (2 * Math.tan(CAMERA_VFOV_RAD / 2));

    if (this.cameraActive) {
      this.stepVisualWallTracking(stageW, stageH);
    }

    if (this.anchorQuat && this.smoothCamQuat) {
      const qRel = quatMultiply(quatInverse(this.smoothCamQuat), this.anchorQuat);
      const fwd = rotateVecByQuat([0, 0, -1], qRel);
      const up = rotateVecByQuat([0, 1, 0], qRel);

      const inFront = fwd[2] < -0.18;
      if (inFront) {
        const yaw = Math.atan2(fwd[0], -fwd[2]);
        const pitch = Math.atan2(fwd[1], -fwd[2]);
        const gx = Math.tan(yaw) * focal + this.anchorOffsetX;
        const gy = -Math.tan(pitch) * focal + this.anchorOffsetY;

        this.projX = this.visualTrackingLive ? gx * 0.65 + this.visX * 0.35 : gx;
        this.projY = this.visualTrackingLive ? gy * 0.65 + this.visY * 0.35 : gy;
        this.projRotY = Math.max(-54, Math.min(54, this.wallYawDeg - yaw * RAD));
        this.projRotX = Math.max(-44, Math.min(44, this.wallPitchDeg + pitch * RAD));
        this.projRotZ = this.wallRollDeg + Math.atan2(up[0], up[1]) * RAD;

        const marginX = stageW * 0.52;
        const marginY = stageH * 0.52;
        this.projVisible = Math.abs(this.projX) < marginX + 160 && Math.abs(this.projY) < marginY + 180;
        this.guideVisible = Math.abs(this.projX) > marginX || Math.abs(this.projY) > marginY;
        this.guideAngle = Math.atan2(this.projY, this.projX) * RAD;
      } else {
        this.projVisible = false;
        this.guideVisible = true;
        this.guideAngle = Math.atan2(-fwd[1], fwd[0]) * RAD;
      }
      return;
    }

    if (this.cameraActive) {
      this.projX = this.visX;
      this.projY = this.visY;
      const yawRad = Math.atan2(this.visX - this.anchorOffsetX, focal);
      const pitchRad = Math.atan2(-(this.visY - this.anchorOffsetY), focal);
      this.projRotY = Math.max(-52, Math.min(52, this.wallYawDeg - yawRad * RAD));
      this.projRotX = Math.max(-40, Math.min(40, this.wallPitchDeg + pitchRad * RAD));
      this.projRotZ = this.wallRollDeg;

      const marginX = stageW * 0.52;
      const marginY = stageH * 0.52;
      this.projVisible = Math.abs(this.projX) < marginX + 160 && Math.abs(this.projY) < marginY + 180;
      this.guideVisible = Math.abs(this.projX) > marginX || Math.abs(this.projY) > marginY;
      this.guideAngle = Math.atan2(this.projY, this.projX) * RAD;
    }
  }

  applyClockTransform() {
    if (!this.els.clockWrap) return;
    if (!this.projVisible) {
      this.els.clockWrap.style.opacity = '0';
      this.els.clockWrap.style.pointerEvents = 'none';
    } else {
      this.els.clockWrap.style.opacity = '1';
      this.els.clockWrap.style.pointerEvents = 'auto';
      this.els.clockWrap.style.transform =
        `translate3d(${this.projX.toFixed(1)}px, ${this.projY.toFixed(1)}px, 0) ` +
        `rotateZ(${this.projRotZ.toFixed(1)}deg) ` +
        `rotateY(${this.projRotY.toFixed(1)}deg) ` +
        `rotateX(${this.projRotX.toFixed(1)}deg) ` +
        `scale(${this.clockScale.toFixed(3)})`;
    }

    if (this.els.guide && this.els.guideIcon) {
      if (this.guideVisible) {
        const rad = this.guideAngle * DEG;
        const rx = Math.cos(rad) * 110;
        const ry = Math.sin(rad) * 80;
        this.els.guide.style.opacity = '1';
        this.els.guide.style.transform = `translate3d(calc(-50% + ${rx.toFixed(1)}px), calc(-50% + ${ry.toFixed(1)}px), 0)`;
        this.els.guideIcon.style.transform = `rotate(${this.guideAngle.toFixed(1)}deg)`;
      } else {
        this.els.guide.style.opacity = '0';
      }
    }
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
          subtitle: this.hasQuickLook
            ? 'かべで うごいたよ！「ARKit かべにおく」も ためしてね！'
            : 'おへやの かべで カチコチ うごいたよ！',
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
    if (!this.isPinned && this.cameraActive) {
      this.els.hintText.textContent = 'かべに あわせて フィットしよう！';
    } else if (!this.allGearsPlaced) {
      const count = GEAR_SLOTS.filter((s) => this.placed[s.id]).length;
      this.els.hintText.textContent = `はぐるまを はめよう！ (${count}/4)`;
    } else if (this.springPower < 8) {
      this.els.hintText.textContent = 'みぎの ぜんまいカギを まわそう！';
    } else {
      this.els.hintText.textContent = 'かべで カチコチ うごいているよ！';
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

    if (this.pinchStart && this.activePointers.size === 2 && !this.isPinned) {
      e.preventDefault();
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const ratio = dist / Math.max(10, this.pinchStart.dist);
      this.clockScale = Math.max(0.58, Math.min(1.45, this.pinchStart.scale * ratio));
      this.applyClockTransform();
      return;
    }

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

    if (this.draggingHand && this.draggingHand.pointerId === e.pointerId) {
      e.preventDefault();
      this.updateHandFromPointer(e.clientX, e.clientY);
      return;
    }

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

      if (center && Math.hypot(e.clientX - center.x, e.clientY - center.y) < 88) {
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
    let deg = Math.atan2(clientY - cy, clientX - cx) * RAD + 90;
    if (deg < 0) deg += 360;

    let delta = deg - prevMin;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    this.minuteAngle = deg;
    this.hourAngle = (this.hourAngle + delta / 12 + 360) % 360;
    this.baseAngle += delta * 0.6;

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
      const dtMs = now - this.lastFrameTime;
      if (dtMs < 32) return;
      this.lastFrameTime = now;
      const dt = Math.min(0.08, dtMs / 1000);
      this.updateSpatialProjection();
      this.stepSimulation(dt);
      this.applyClockTransform();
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
      const speed = 28 + this.springPower * 0.72;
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
    GEAR_SLOTS.forEach((slot) => {
      if (!this.placed[slot.id]) return;
      const rotor = this.els.rotors[slot.id];
      if (rotor) {
        const deg = (this.baseAngle * slot.ratio * slot.dir) % 360;
        rotor.setAttribute('transform', `rotate(${deg.toFixed(1)})`);
      }
    });

    if (this.els.pendulum) {
      const swing = Math.sin(this.pendulumPhase) * this.pendulumAmp;
      this.els.pendulum.setAttribute('transform', `rotate(${swing.toFixed(1)} 160 290)`);
    }

    if (this.els.handHour) {
      this.els.handHour.setAttribute('transform', `translate(160, 196) rotate(${this.hourAngle.toFixed(1)})`);
    }
    if (this.els.handMin) {
      this.els.handMin.setAttribute('transform', `translate(160, 196) rotate(${this.minuteAngle.toFixed(1)})`);
    }

    if (this.els.powerArc) {
      const offset = POWER_CIRCUMFERENCE * (1 - this.springPower / 100);
      this.els.powerArc.setAttribute('stroke-dashoffset', offset.toFixed(1));
    }
    if (this.els.windKeyHandle) {
      this.els.windKeyHandle.setAttribute('transform', `translate(304, 192) rotate(${this.windKeyAngle})`);
    }

    if (this.els.wallShadow) {
      const sx = Math.max(-16, Math.min(16, this.wallShadowX + this.projRotY * 0.22));
      const sy = Math.max(0, Math.min(18, this.wallShadowY + this.projRotX * 0.16));
      this.els.wallShadow.setAttribute('transform', `translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`);
    }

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
