/**
 * On-demand 3D Wall Gear Clock -> USDZ Exporter for iPadOS AR Quick Look (ARKit)
 * Lazily imports Three.js + USDZExporter via esm.sh (zero bundler / importmap required).
 */

import { GEAR_SLOTS } from './ar-clock-lab-assets.js';

const THREE_URL = 'https://esm.sh/three@0.170.0';
const USDZ_EXPORTER_URL = 'https://esm.sh/three@0.170.0/examples/jsm/exporters/USDZExporter.js';

let cachedModules = null;
let lastBlobUrl = null;

/**
 * Apple official feature detection for iOS / iPadOS AR Quick Look.
 */
export function supportsArQuickLook() {
  try {
    const a = document.createElement('a');
    return Boolean(a.relList && typeof a.relList.supports === 'function' && a.relList.supports('ar'));
  } catch (_) {
    return false;
  }
}

export function revokeLastUsdzUrl() {
  if (lastBlobUrl) {
    try {
      URL.revokeObjectURL(lastBlobUrl);
    } catch (_) {}
    lastBlobUrl = null;
  }
}

async function loadThreeAndExporter() {
  if (cachedModules) return cachedModules;
  const [THREE, exporterMod] = await Promise.all([
    import(THREE_URL),
    import(USDZ_EXPORTER_URL)
  ]);
  cachedModules = {
    THREE,
    USDZExporter: exporterMod.USDZExporter
  };
  return cachedModules;
}

function createGearGeometry(THREE, teeth, outerR, innerR, depth) {
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.16;
    const a2 = a0 + step * 0.34;
    const a3 = a0 + step * 0.56;
    const a4 = a0 + step * 0.74;

    const p0x = Math.cos(a0) * innerR;
    const p0y = Math.sin(a0) * innerR;
    if (i === 0) shape.moveTo(p0x, p0y);
    else shape.lineTo(p0x, p0y);

    shape.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
    shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    shape.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
    shape.lineTo(Math.cos(a4) * innerR, Math.sin(a4) * innerR);
  }
  shape.closePath();

  const hole = new THREE.Path();
  hole.absarc(0, 0, outerR * 0.24, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 8
  });
}

function createDialCanvasTexture(THREE, theme) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = theme.dialBg;
  ctx.fillRect(0, 0, size, size);

  ctx.beginPath();
  ctx.arc(cx, cy, 178, 0, Math.PI * 2);
  ctx.fillStyle = theme.caseInner;
  ctx.globalAlpha = 0.12;
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = theme.numColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let n = 1; n <= 12; n++) {
    const ang = ((n * 30) - 90) * (Math.PI / 180);
    const x = cx + Math.cos(ang) * 212;
    const y = cy + Math.sin(ang) * 212;
    ctx.font = `900 ${n % 3 === 0 ? 44 : 32}px sans-serif`;
    ctx.fillText(String(n), x, y);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Build a real-scale (~30cm wide) 3D wall gear clock and launch iPadOS AR Quick Look.
 */
export async function launchArQuickLookClock({ theme, placed, hourAngle, minuteAngle, baseAngle }) {
  const { THREE, USDZExporter } = await loadThreeAndExporter();

  const root = new THREE.Group();
  // Scale factor: 1 SVG unit -> 1.1mm (so 252 SVG case width ~ 0.28m real wall clock)
  const S = 0.0011;

  const caseMat = new THREE.MeshStandardMaterial({ color: theme.caseMain, roughness: 0.62, metalness: 0.08 });
  const rimMat = new THREE.MeshStandardMaterial({ color: theme.dialRim, roughness: 0.34, metalness: 0.55 });
  const dialTex = createDialCanvasTexture(THREE, theme);
  const dialMat = new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.85, metalness: 0.02 });
  const hourMat = new THREE.MeshStandardMaterial({ color: theme.handHour, roughness: 0.45, metalness: 0.2 });
  const minMat = new THREE.MeshStandardMaterial({ color: theme.handMin, roughness: 0.4, metalness: 0.15 });
  const pendRodMat = new THREE.MeshStandardMaterial({ color: theme.pendulumRod, roughness: 0.35, metalness: 0.5 });
  const pendBobMat = new THREE.MeshStandardMaterial({ color: theme.pendulumBob, roughness: 0.3, metalness: 0.45 });

  // Main wooden round case body
  const caseCyl = new THREE.Mesh(new THREE.CylinderGeometry(126 * S, 128 * S, 36 * S, 40), caseMat);
  caseCyl.rotation.x = Math.PI / 2;
  caseCyl.position.set(0, 0, -18 * S);
  root.add(caseCyl);

  // Brass bezel ring
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(114 * S, 10 * S, 14, 48), rimMat);
  bezel.position.set(0, 0, 2 * S);
  root.add(bezel);

  // Dial face disc
  const dialDisc = new THREE.Mesh(new THREE.CylinderGeometry(106 * S, 106 * S, 4 * S, 40), dialMat);
  dialDisc.rotation.x = Math.PI / 2;
  dialDisc.rotation.y = Math.PI / 2;
  dialDisc.position.set(0, 0, 1 * S);
  root.add(dialDisc);

  // Placed 3D gears
  GEAR_SLOTS.forEach((slot, idx) => {
    if (!placed[slot.id]) return;
    const gear = theme.gearColors[idx];
    const gMat = new THREE.MeshStandardMaterial({ color: gear.main, roughness: 0.42, metalness: 0.25 });
    const gGeo = createGearGeometry(THREE, gear.teeth, gear.r * S, gear.r * 0.78 * S, 9 * S);
    const mesh = new THREE.Mesh(gGeo, gMat);
    const gx = (slot.cx - 160) * S;
    const gy = -(slot.cy - 196) * S;
    mesh.position.set(gx, gy, 4 * S);
    mesh.rotation.z = -((baseAngle * slot.ratio * slot.dir) * Math.PI) / 180;
    root.add(mesh);
  });

  // Hour & Minute hands
  const hourPivot = new THREE.Group();
  hourPivot.position.set(0, 0, 16 * S);
  const hourMesh = new THREE.Mesh(new THREE.BoxGeometry(10 * S, 58 * S, 4 * S), hourMat);
  hourMesh.position.set(0, 22 * S, 0);
  hourPivot.add(hourMesh);
  hourPivot.rotation.z = -(hourAngle * Math.PI) / 180;
  root.add(hourPivot);

  const minPivot = new THREE.Group();
  minPivot.position.set(0, 0, 20 * S);
  const minMesh = new THREE.Mesh(new THREE.BoxGeometry(8 * S, 84 * S, 4 * S), minMat);
  minMesh.position.set(0, 34 * S, 0);
  minPivot.add(minMesh);
  minPivot.rotation.z = -(minuteAngle * Math.PI) / 180;
  root.add(minPivot);

  // Center brass cap
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(10 * S, 10 * S, 8 * S, 20), rimMat);
  cap.rotation.x = Math.PI / 2;
  cap.position.set(0, 0, 22 * S);
  root.add(cap);

  // Side wind-up key
  const keyStem = new THREE.Mesh(new THREE.CylinderGeometry(8 * S, 8 * S, 26 * S, 16), rimMat);
  keyStem.rotation.z = Math.PI / 2;
  keyStem.position.set(136 * S, 0, -14 * S);
  root.add(keyStem);

  const keyBow = new THREE.Mesh(new THREE.TorusGeometry(18 * S, 5 * S, 10, 24), rimMat);
  keyBow.position.set(154 * S, 0, -14 * S);
  root.add(keyBow);

  // Pendulum hanging below
  const pendRod = new THREE.Mesh(new THREE.BoxGeometry(10 * S, 110 * S, 5 * S), pendRodMat);
  pendRod.position.set(0, -155 * S, -16 * S);
  root.add(pendRod);

  const pendBob = new THREE.Mesh(new THREE.CylinderGeometry(26 * S, 26 * S, 10 * S, 28), pendBobMat);
  pendBob.rotation.x = Math.PI / 2;
  pendBob.position.set(0, -206 * S, -16 * S);
  root.add(pendBob);

  // Lift root so bottom of pendulum rests cleanly at y = 0 in ARKit
  root.position.set(0, 232 * S, 0);

  const exporter = new USDZExporter();
  const usdzData = await exporter.parseAsync(root);
  dialTex.dispose();

  revokeLastUsdzUrl();
  const blob = new Blob([usdzData], { type: 'model/vnd.usdz+zip' });
  lastBlobUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.rel = 'ar';
  link.href = lastBlobUrl;
  link.download = `wall-clock-${theme.id}.usdz`;
  const img = document.createElement('img');
  img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  img.alt = '';
  link.appendChild(img);
  document.body.appendChild(link);
  link.click();
  setTimeout(() => link.remove(), 200);
}
