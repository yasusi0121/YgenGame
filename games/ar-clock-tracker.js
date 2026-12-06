/**
 * AR Clock Spatial Tracker
 * - W3C DeviceOrientation exact ZXY -> YXZ quaternion conversion (iPad landscape/portrait safe)
 * - 1-Euro Adaptive Low-Pass Filter for jitter-free, low-latency camera orientation
 * - Gravity-aligned vertical wall anchoring (wall clocks never tilt crookedly)
 * - Multi-patch feature tracking with median outlier rejection for subtle translation parallax
 * - Real-time room ambient brightness & color-temperature sampling for 3D lighting
 */

const DEG = Math.PI / 180;
const TRACK_W = 96;
const TRACK_H = 72;

/* ---------- Quaternion & Vector Math (Pure JS, zero allocation overhead) ---------- */

export function quatMultiply(a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ];
}

export function quatNormalize(q) {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function quatNlerp(a, b, t) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = dot < 0 ? -1 : 1;
  return quatNormalize([
    a[0] + (s * b[0] - a[0]) * t,
    a[1] + (s * b[1] - a[1]) * t,
    a[2] + (s * b[2] - a[2]) * t,
    a[3] + (s * b[3] - a[3]) * t
  ]);
}

export function quatAngleBetween(a, b) {
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(dot);
}

export function rotateVecByQuat(v, q) {
  const vx = v[0], vy = v[1], vz = v[2];
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ];
}

/**
 * Exact W3C DeviceOrientation -> Three.js camera quaternion
 * Matches Three.js DeviceOrientationControls:
 *   Euler(beta, alpha, -gamma, 'YXZ') * q1(-PI/2 around X) * q0(-screenOrient around Z)
 */
export function quatFromDeviceOrientation(alphaDeg, betaDeg, gammaDeg, screenAngleDeg) {
  const x = betaDeg * DEG;
  const y = alphaDeg * DEG;
  const z = -gammaDeg * DEG;

  // YXZ intrinsic Euler -> Quaternion
  const c1 = Math.cos(x / 2), s1 = Math.sin(x / 2);
  const c2 = Math.cos(y / 2), s2 = Math.sin(y / 2);
  const c3 = Math.cos(z / 2), s3 = Math.sin(z / 2);

  const qYXZ = [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 - s1 * s2 * c3,
    c1 * c2 * c3 + s1 * s2 * s3
  ];

  // Align camera looking out the back of the device (-Z)
  const qBack = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  const halfOrient = -(screenAngleDeg * DEG) / 2;
  const qScreen = [0, 0, Math.sin(halfOrient), Math.cos(halfOrient)];

  return quatNormalize(quatMultiply(quatMultiply(qYXZ, qBack), qScreen));
}

export function getScreenAngle() {
  if (window.screen && window.screen.orientation && typeof window.screen.orientation.angle === 'number') {
    return window.screen.orientation.angle;
  }
  return typeof window.orientation === 'number' ? window.orientation : 0;
}

/* ---------- 1-Euro Adaptive Smoothing Helper ---------- */

function oneEuroAlpha(cutoffHz, dt) {
  const tau = 1 / (2 * Math.PI * Math.max(0.01, cutoffHz));
  return 1 / (1 + tau / Math.max(0.001, dt));
}

/* ---------- Multi-Patch Feature Tracker with Median Outlier Rejection ---------- */

const PATCH_R = 4;
const SEARCH_R = 6;
const GRID_COLS = 4;
const GRID_ROWS = 3;

function computePatchContrast(gray, w, cx, cy) {
  let minV = 255;
  let maxV = 0;
  for (let dy = -PATCH_R; dy <= PATCH_R; dy += 2) {
    const row = (cy + dy) * w;
    for (let dx = -PATCH_R; dx <= PATCH_R; dx += 2) {
      const v = gray[row + cx + dx];
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  return maxV - minV;
}

function trackMultiPatchShift(prev, curr, w, h) {
  const dxs = [];
  const dys = [];
  const marginX = PATCH_R + SEARCH_R + 4;
  const marginY = PATCH_R + SEARCH_R + 4;
  const stepX = Math.floor((w - marginX * 2) / (GRID_COLS - 1));
  const stepY = Math.floor((h - marginY * 2) / (GRID_ROWS - 1));

  for (let gy = 0; gy < GRID_ROWS; gy++) {
    const cy = marginY + gy * stepY;
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const cx = marginX + gx * stepX;
      // Skip flat / blank wall regions so white walls never cause false jumps!
      if (computePatchContrast(prev, w, cx, cy) < 28) continue;

      let bestOx = 0;
      let bestOy = 0;
      let bestSad = Infinity;
      let secondSad = Infinity;

      for (let oy = -SEARCH_R; oy <= SEARCH_R; oy += 2) {
        for (let ox = -SEARCH_R; ox <= SEARCH_R; ox += 2) {
          let sad = 0;
          for (let py = -PATCH_R; py <= PATCH_R; py += 2) {
            const rPrev = (cy + py) * w + cx;
            const rCurr = (cy + py + oy) * w + cx + ox;
            for (let px = -PATCH_R; px <= PATCH_R; px += 2) {
              const d = prev[rPrev + px] - curr[rCurr + px];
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

      // Fine 1px refinement around coarse best
      let fineOx = bestOx;
      let fineOy = bestOy;
      let fineSad = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ox = Math.max(-SEARCH_R, Math.min(SEARCH_R, bestOx + dx));
          const oy = Math.max(-SEARCH_R, Math.min(SEARCH_R, bestOy + dy));
          let sad = 0;
          for (let py = -PATCH_R; py <= PATCH_R; py++) {
            const rPrev = (cy + py) * w + cx;
            const rCurr = (cy + py + oy) * w + cx + ox;
            for (let px = -PATCH_R; px <= PATCH_R; px += 2) {
              const d = prev[rPrev + px] - curr[rCurr + px];
              sad += d < 0 ? -d : d;
            }
          }
          if (sad < fineSad) {
            fineSad = sad;
            fineOx = ox;
            fineOy = oy;
          }
        }
      }

      // 45 samples per fine patch; reject ambiguous / occluded patches
      const meanErr = fineSad / 45;
      if (meanErr < 22 && (secondSad - bestSad > 18 || Math.hypot(fineOx, fineOy) < 1)) {
        dxs.push(fineOx);
        dys.push(fineOy);
      }
    }
  }

  if (dxs.length < 3) {
    return { dx: 0, dy: 0, confident: false, featureCount: dxs.length };
  }

  dxs.sort((a, b) => a - b);
  dys.sort((a, b) => a - b);
  const mid = dxs.length >> 1;
  return {
    dx: dxs[mid],
    dy: dys[mid],
    confident: true,
    featureCount: dxs.length
  };
}

/* ---------- Main Tracker Class ---------- */

export class ArSpatialTracker {
  constructor() {
    this.gyroActive = false;
    this.rawQuat = null;
    this.smoothQuat = null;
    this.prevSmoothQuat = null;
    this.filteredSpeed = 0;

    // Wall anchor in world coordinates
    this.isAnchored = false;
    this.anchorPos = [0, 0, -1.65];
    this.anchorYaw = 0; // Gravity-aligned vertical wall facing angle

    // Residual translation parallax (meters) from multi-patch visual tracking
    this.parallaxX = 0;
    this.parallaxY = 0;
    this.visualConfidence = 0;

    // Room ambient lighting estimation
    this.lightBrightness = 1.0;
    this.lightTint = [1.0, 0.99, 0.97];
    this.lightDirX = 0.35;
    this.lightDirY = 0.65;
    this.lastLightSample = 0;

    // Offscreen tracking canvas
    this.canvas = document.createElement('canvas');
    this.canvas.width = TRACK_W;
    this.canvas.height = TRACK_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.prevGray = null;
    this.currGray = new Uint8Array(TRACK_W * TRACK_H);

    this._onOrientation = (e) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      this.rawQuat = quatFromDeviceOrientation(e.alpha, e.beta, e.gamma, getScreenAngle());
    };
  }

  requestGyroPermission() {
    if (this.gyroActive) return Promise.resolve(true);
    const attach = () => {
      if (this.gyroActive) return;
      this.gyroActive = true;
      window.addEventListener('deviceorientation', this._onOrientation, { passive: true });
    };
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        return DeviceOrientationEvent.requestPermission()
          .then((res) => {
            if (res === 'granted') {
              attach();
              return true;
            }
            return false;
          })
          .catch(() => false);
      }
      if (typeof DeviceOrientationEvent !== 'undefined') {
        attach();
        return Promise.resolve(true);
      }
    } catch (_) {}
    return Promise.resolve(false);
  }

  destroy() {
    if (this.gyroActive) {
      window.removeEventListener('deviceorientation', this._onOrientation);
      this.gyroActive = false;
    }
    this.prevGray = null;
  }

  resetVisualHistory() {
    this.prevGray = null;
  }

  /**
   * Place the clock on a strictly vertical gravity-aligned wall in front of the camera.
   * Because real room walls are vertical, projecting camera forward onto the XZ plane
   * guarantees the clock is always level and never crooked!
   */
  anchorToWall(distance = 1.65) {
    this.isAnchored = true;
    this.parallaxX = 0;
    this.parallaxY = 0;
    this.prevGray = null;

    if (this.smoothQuat) {
      const fwd = rotateVecByQuat([0, 0, -1], this.smoothQuat);
      this.anchorPos = [fwd[0] * distance, fwd[1] * distance, fwd[2] * distance];
      // Horizontal normal pointing from the wall back toward the user
      const nx = -fwd[0];
      const nz = -fwd[2];
      const horizLen = Math.hypot(nx, nz);
      this.anchorYaw = horizLen > 0.08 ? Math.atan2(nx, nz) : 0;
    } else {
      this.anchorPos = [0, 0, -distance];
      this.anchorYaw = 0;
    }
  }

  unanchor() {
    this.isAnchored = false;
    this.parallaxX = 0;
    this.parallaxY = 0;
    this.prevGray = null;
  }

  /**
   * Step 1-Euro quaternion filter + optional camera feature tracking & room lighting.
   */
  update(dt, videoEl, stageW, stageH, { trackVideo = false } = {}) {
    // 1. 1-Euro Adaptive Low-Pass Filter on device orientation quaternion
    if (this.rawQuat) {
      if (!this.smoothQuat) {
        this.smoothQuat = this.rawQuat.slice();
        this.prevSmoothQuat = this.rawQuat.slice();
      } else {
        this.prevSmoothQuat = this.smoothQuat.slice();
        const angularVel = quatAngleBetween(this.smoothQuat, this.rawQuat) / Math.max(0.008, dt);
        const velAlpha = oneEuroAlpha(2.0, dt);
        this.filteredSpeed += (angularVel - this.filteredSpeed) * velAlpha;
        // Very calm cutoff when still (1.1Hz -> rock solid), snappy when moving (beta = 2.6)
        const cutoff = 1.1 + 2.6 * this.filteredSpeed;
        const alpha = oneEuroAlpha(cutoff, dt);
        this.smoothQuat = quatNlerp(this.smoothQuat, this.rawQuat, alpha);
      }
    }

    // 2. Capture camera frame for feature tracking & ambient lighting
    if (trackVideo && videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      this._processVideoFrame(dt, videoEl, stageW, stageH);
    } else {
      this.visualConfidence *= 0.85;
    }
  }

  _processVideoFrame(dt, videoEl, stageW, stageH) {
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const coverScale = Math.max(stageW / vw, stageH / vh);
    const cropW = stageW / coverScale;
    const cropH = stageH / coverScale;
    const cropX = (vw - cropW) / 2;
    const cropY = (vh - cropH) / 2;

    this.ctx.drawImage(videoEl, cropX, cropY, cropW, cropH, 0, 0, TRACK_W, TRACK_H);
    const data = this.ctx.getImageData(0, 0, TRACK_W, TRACK_H).data;
    const curr = this.currGray;

    const now = performance.now();
    const sampleLight = (now - this.lastLightSample) > 450;
    let sumR = 0, sumG = 0, sumB = 0;
    let leftL = 0, rightL = 0, topL = 0, botL = 0;
    const halfW = TRACK_W >> 1;
    const halfH = TRACK_H >> 1;

    for (let i = 0, p = 0; i < curr.length; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      curr[i] = lum;
      if (sampleLight) {
        sumR += r; sumG += g; sumB += b;
        const x = i % TRACK_W;
        const y = (i / TRACK_W) | 0;
        if (x < halfW) leftL += lum; else rightL += lum;
        if (y < halfH) topL += lum; else botL += lum;
      }
    }

    if (sampleLight) {
      this.lastLightSample = now;
      const n = curr.length;
      const avgR = sumR / n / 255;
      const avgG = sumG / n / 255;
      const avgB = sumB / n / 255;
      const lum = (avgR * 0.3 + avgG * 0.59 + avgB * 0.11);
      const targetBright = Math.max(0.68, Math.min(1.28, 0.65 + lum * 0.95));
      this.lightBrightness += (targetBright - this.lightBrightness) * 0.25;

      const maxC = Math.max(0.2, avgR, avgG, avgB);
      const tr = 0.72 + 0.28 * (avgR / maxC);
      const tg = 0.72 + 0.28 * (avgG / maxC);
      const tb = 0.72 + 0.28 * (avgB / maxC);
      this.lightTint[0] += (tr - this.lightTint[0]) * 0.2;
      this.lightTint[1] += (tg - this.lightTint[1]) * 0.2;
      this.lightTint[2] += (tb - this.lightTint[2]) * 0.2;

      const halfN = n / 2;
      const dxL = ((rightL - leftL) / halfN) / 55;
      const dyL = ((topL - botL) / halfN) / 55;
      this.lightDirX += (Math.max(-0.9, Math.min(0.9, dxL + 0.25)) - this.lightDirX) * 0.22;
      this.lightDirY += (Math.max(0.2, Math.min(1.0, dyL + 0.6)) - this.lightDirY) * 0.22;
    }

    if (this.isAnchored && this.prevGray) {
      const res = trackMultiPatchShift(this.prevGray, curr, TRACK_W, TRACK_H);
      if (res.confident) {
        this.visualConfidence = Math.min(1, this.visualConfidence + 0.25);
        // Only integrate translation when gyro is NOT active (fallback mode)
        // or apply very gentle residual damping when gyro IS active to avoid drift warps
        if (!this.smoothQuat) {
          this.parallaxX = Math.max(-0.9, Math.min(0.9, this.parallaxX + (res.dx / TRACK_W) * 1.65));
          this.parallaxY = Math.max(-0.7, Math.min(0.7, this.parallaxY - (res.dy / TRACK_H) * 1.25));
        } else {
          // Gently decay residual parallax so gyro remains authoritative and rock-solid
          this.parallaxX *= Math.pow(0.25, dt);
          this.parallaxY *= Math.pow(0.25, dt);
        }
      } else {
        this.visualConfidence *= 0.85;
      }
    }

    if (!this.prevGray) {
      this.prevGray = new Uint8Array(TRACK_W * TRACK_H);
    }
    this.prevGray.set(curr);
  }
}
