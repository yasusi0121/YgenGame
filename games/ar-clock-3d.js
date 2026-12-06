/**
 * AR Clock Real-Time 3D Engine (Three.js)
 * Renders a volumetric matte-toy 3D wall gear clock over the live rear camera:
 * - Wood-grain / matte-metal extruded case + beveled bezel + contact & directional wall shadow
 * - 4 real extruded 3D meshing gears with glowing target rings & 3D drag-preview ghost
 * - Interactive 3D butterfly wind-up key (rotary drag), swinging pendulum, hands, and pop-out cuckoo bird
 * - Exact 3D raycasting for touch/drag even when viewing the wall from steep angles
 */

import { GEAR_SLOTS } from './ar-clock-lab-assets.js?v=29.5';
import { buildWatchMakerClock3D, stepWatchMakerAnim3D } from './watch-maker-3d.js?v=29.5';

const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
let cachedThree = null;

// Scale: 1 SVG unit -> 0.0022 world meters (252 SVG width -> ~0.55m at 1.65m wall distance)
const S = 0.0022;
const WALL_DIST = 1.65;

function makeWoodTexture(THREE, baseHex, grainHex) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = grainHex;
  for (let i = 0; i < 40; i++) {
    ctx.globalAlpha = 0.08 + (i % 4) * 0.04;
    ctx.lineWidth = 2 + (i % 3) * 1.4;
    const x = (i / 40) * 256;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 7, 84, x - 7, 172, x + 2, 256);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDialTexture(THREE, theme) {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.fillStyle = theme.dialBg;
  ctx.fillRect(0, 0, size, size);

  // Subtle recessed skeleton gear cavity shading
  const cavGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 185);
  cavGrad.addColorStop(0, 'rgba(30,20,14,0.16)');
  cavGrad.addColorStop(0.85, 'rgba(30,20,14,0.09)');
  cavGrad.addColorStop(1, 'rgba(30,20,14,0)');
  ctx.fillStyle = cavGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 185, 0, Math.PI * 2);
  ctx.fill();

  // Outer 60-minute soft tick marks
  for (let i = 0; i < 60; i++) {
    const a = (i * 6 - 90) * (Math.PI / 180);
    const isH = i % 5 === 0;
    ctx.strokeStyle = theme.numColor;
    ctx.globalAlpha = isH ? 0.52 : 0.22;
    ctx.lineWidth = isH ? 4.5 : 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (isH ? 228 : 234), cy + Math.sin(a) * (isH ? 228 : 234));
    ctx.lineTo(cx + Math.cos(a) * 244, cy + Math.sin(a) * 244);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Rounded-Gothic numbers 1..12
  ctx.fillStyle = theme.numColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let n = 1; n <= 12; n++) {
    const a = (n * 30 - 90) * (Math.PI / 180);
    const isMajor = n % 3 === 0;
    ctx.globalAlpha = isMajor ? 0.94 : 0.72;
    ctx.font = `900 ${isMajor ? 42 : 30}px 'Hiragino Maru Gothic ProN', 'Rounded Mplus 1c', 'Arial Rounded MT Bold', sans-serif`;
    ctx.fillText(String(n), cx + Math.cos(a) * 196, cy + Math.sin(a) * 196);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSoftShadowTexture(THREE) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 42, 128, 128, 124);
  grad.addColorStop(0, 'rgba(10, 16, 20, 0.56)');
  grad.addColorStop(0.58, 'rgba(10, 16, 20, 0.34)');
  grad.addColorStop(0.84, 'rgba(10, 16, 20, 0.11)');
  grad.addColorStop(1, 'rgba(10, 16, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

function make3DGearMesh(THREE, gearDef, depth) {
  const outerR = gearDef.r * S;
  const innerR = outerR * 0.78;
  const teeth = gearDef.teeth;
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;

  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.16;
    const a2 = a0 + step * 0.34;
    const a3 = a0 + step * 0.56;
    const a4 = a0 + step * 0.74;
    const x0 = Math.cos(a0) * innerR;
    const y0 = Math.sin(a0) * innerR;
    if (i === 0) shape.moveTo(x0, y0);
    else shape.lineTo(x0, y0);
    shape.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
    shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    shape.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
    shape.lineTo(Math.cos(a4) * innerR, Math.sin(a4) * innerR);
  }
  shape.closePath();

  // Center axle hole
  const centerHole = new THREE.Path();
  centerHole.absarc(0, 0, outerR * 0.22, 0, Math.PI * 2, true);
  shape.holes.push(centerHole);

  // Spoke cutout holes for authentic mechanical look
  const spokeCount = teeth >= 12 ? 5 : 4;
  const orbitR = innerR * 0.52;
  const cutR = innerR * 0.17;
  for (let i = 0; i < spokeCount; i++) {
    const a = (i * Math.PI * 2) / spokeCount;
    const h = new THREE.Path();
    h.absarc(Math.cos(a) * orbitR, Math.sin(a) * orbitR, cutR, 0, Math.PI * 2, true);
    shape.holes.push(h);
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.0035,
    bevelSegments: 2,
    curveSegments: 8
  });
  geo.center();

  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: gearDef.main,
    roughness: 0.34,
    metalness: 0.26
  });
  const body = new THREE.Mesh(geo, bodyMat);
  group.add(body);

  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(outerR * 0.24, outerR * 0.24, depth + 0.012, 18),
    new THREE.MeshStandardMaterial({ color: gearDef.hub, roughness: 0.28, metalness: 0.35 })
  );
  hub.rotation.x = Math.PI / 2;
  group.add(hub);

  return group;
}

export class ArClock3DScene {
  constructor(mountEl) {
    this.mountEl = mountEl;
    this.THREE = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.ready = false;
    this.destroyed = false;

    // Scene groups
    this.clockAnchor = null;
    this.clockBody = null;
    this.reticleGroup = null;
    this.wallShadowMesh = null;
    this.pendShadowMesh = null;
    this.pendulumPivot = null;
    this.windKeyPivot = null;
    this.hourPivot = null;
    this.minPivot = null;
    this.cuckooGroup = null;
    this.powerArcMesh = null;
    this.dragGhostGroup = null;

    // Lights
    this.hemiLight = null;
    this.keyLight = null;
    this.rimLight = null;

    // Interactive hit meshes
    this.hitTargets = [];
    this.slotMeshes = {};
    this.gearRotors = {};
    this.slotPositionsLocal = {};
    this.raycaster = null;
    this.clockPlane = null;

    // Fallback / hold-mode gentle view rotation
    this.viewYaw = -0.14;
    this.viewPitch = 0.06;
    this.currentScale = 1.0;
    this.powerArcRatio = -1;
    this.activeThemeId = null;

    this._onResize = () => this.resize();
  }

  async init(theme, placedMap) {
    if (!cachedThree) {
      cachedThree = await import(THREE_CDN);
    }
    if (this.destroyed) return false;
    const THREE = cachedThree;
    this.THREE = THREE;

    const rect = this.mountEl.getBoundingClientRect();
    const w = Math.max(300, rect.width || window.innerWidth || 800);
    const h = Math.max(240, rect.height || window.innerHeight || 600);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'low-power'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;';
    this.mountEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(54, w / h, 0.08, 25);
    this.camera.position.set(0, 0, 0);

    // Three-point matte-toy lighting (modulated live by room brightness & color temperature)
    this.hemiLight = new THREE.HemisphereLight(0xFFFDF8, 0x3A4A54, 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xFFFDF5, 1.25);
    this.keyLight.position.set(1.8, 2.6, 2.2);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xBFE0FF, 0.45);
    this.rimLight.position.set(-2.2, -0.8, -1.6);
    this.scene.add(this.rimLight);

    this.clockAnchor = new THREE.Group();
    this.clockAnchor.position.set(0, 0, -WALL_DIST);
    this.scene.add(this.clockAnchor);

    this.clockBody = new THREE.Group();
    this.clockAnchor.add(this.clockBody);

    this.reticleGroup = this._buildReticle(THREE);
    this.clockAnchor.add(this.reticleGroup);

    this.dragGhostGroup = new THREE.Group();
    this.dragGhostGroup.visible = false;
    this.clockBody.add(this.dragGhostGroup);

    this.raycaster = new THREE.Raycaster();
    this.clockPlane = new THREE.Plane();

    this.rebuildClock(theme, placedMap);

    window.addEventListener('resize', this._onResize);
    this.ready = true;
    return true;
  }

  _buildReticle(THREE) {
    const grp = new THREE.Group();
    const outer = new THREE.Mesh(
      new THREE.RingGeometry(0.31, 0.335, 48),
      new THREE.MeshBasicMaterial({ color: 0xF7C948, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    const inner = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.195, 36),
      new THREE.MeshBasicMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
    );
    grp.add(outer, inner);
    grp.position.z = 0.01;
    return grp;
  }

  rebuildClock(theme, placedMap) {
    if (!this.THREE || !this.clockBody) return;
    const THREE = this.THREE;
    this.activeThemeId = theme.id;

    // Dispose old children except dragGhostGroup
    for (let i = this.clockBody.children.length - 1; i >= 0; i--) {
      const ch = this.clockBody.children[i];
      if (ch === this.dragGhostGroup) continue;
      this.clockBody.remove(ch);
      this._disposeObject(ch);
    }

    this.hitTargets = [];
    this.slotMeshes = {};
    this.gearRotors = {};
    this.slotPositionsLocal = {};
    this.powerArcRatio = -1;

    this.watchMakerAnim = null;
    this.wmExplodeLerp = 0;
    this.wmLastSec = -1;

    // 1. Wall-plane soft directional shadow & contact shadow (sits right on z = 0 wall plane)
    const shadowTex = makeSoftShadowTexture(THREE);
    const wallShadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.9 });
    this.wallShadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.82), wallShadowMat);
    this.wallShadowMesh.position.set(0.025, -0.03, 0.002);
    this.clockBody.add(this.wallShadowMesh);

    const pendShadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.65 });
    this.pendShadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), pendShadowMat);
    this.pendShadowMesh.position.set(0.025, -0.45, 0.002);
    this.clockBody.add(this.pendShadowMesh);

    // 2. Volumetric Case Housing (wood-grain or matte station steel)
    const caseTex = makeWoodTexture(THREE, theme.caseMain, theme.caseLip);
    const caseMat = new THREE.MeshStandardMaterial({
      map: caseTex,
      roughness: theme.id === 'station' ? 0.42 : 0.56,
      metalness: theme.id === 'station' ? 0.28 : 0.06
    });
    const caseLipMat = new THREE.MeshStandardMaterial({ color: theme.caseLip, roughness: 0.55, metalness: 0.1 });
    const rimMat = new THREE.MeshStandardMaterial({ color: theme.dialRim, roughness: 0.28, metalness: 0.58 });
    const rimLipMat = new THREE.MeshStandardMaterial({ color: theme.dialRimLip, roughness: 0.36, metalness: 0.5 });

    // Thick round-capsule wooden case
    const caseCyl = new THREE.Mesh(new THREE.CylinderGeometry(126 * S, 130 * S, 42 * S, 44), caseMat);
    caseCyl.rotation.x = Math.PI / 2;
    caseCyl.position.z = 21 * S;
    this.clockBody.add(caseCyl);

    // Back contact bevel flange touching the wall
    const backFlange = new THREE.Mesh(new THREE.TorusGeometry(127 * S, 6 * S, 10, 44), caseLipMat);
    backFlange.position.z = 6 * S;
    this.clockBody.add(backFlange);

    // Front brass bezel ring
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(114 * S, 12 * S, 16, 48), rimMat);
    bezel.position.z = 44 * S;
    this.clockBody.add(bezel);

    // Dial face disc
    const dialTex = makeDialTexture(THREE, theme);
    const dialMat = new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.72, metalness: 0.02 });
    const dialDisc = new THREE.Mesh(new THREE.CircleGeometry(106 * S, 44), dialMat);
    dialDisc.position.z = 43.5 * S;
    this.clockBody.add(dialDisc);

    // Mainspring Power Arc Ring (updated dynamically via thetaLength)
    const arcBg = new THREE.Mesh(
      new THREE.RingGeometry(105 * S, 110 * S, 48),
      new THREE.MeshBasicMaterial({ color: 0xFFFFFF, transparent: true, opacity: 0.25 })
    );
    arcBg.position.z = 46 * S;
    this.clockBody.add(arcBg);

    this.powerArcMesh = new THREE.Mesh(
      new THREE.RingGeometry(105 * S, 111 * S, 48, 1, Math.PI / 2, 0.001),
      new THREE.MeshBasicMaterial({ color: 0x4ADE80, side: THREE.DoubleSide })
    );
    this.powerArcMesh.position.z = 47 * S;
    this.powerArcMesh.visible = false;
    this.clockBody.add(this.powerArcMesh);

    // 3. 4 Gear Slots + Glowing Guide Rings + Real Extruded 3D Gears
    GEAR_SLOTS.forEach((slot, idx) => {
      const gearDef = theme.gearColors[idx];
      const gx = (slot.cx - 160) * S;
      const gy = -(slot.cy - 196) * S;
      const gz = 50 * S;
      this.slotPositionsLocal[slot.id] = new THREE.Vector3(gx, gy, gz);

      // Brass axle pin sticking out of the dial
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(6 * S, 7 * S, 18 * S, 16), rimLipMat);
      pin.rotation.x = Math.PI / 2;
      pin.position.set(gx, gy, 49 * S);
      this.clockBody.add(pin);

      // Glowing target guide ring when gear not yet placed
      const ringMat = new THREE.MeshBasicMaterial({
        color: gearDef.main,
        transparent: true,
        opacity: placedMap[slot.id] ? 0 : 0.78,
        side: THREE.DoubleSide
      });
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(gearDef.r * 0.72 * S, gearDef.r * 0.90 * S, 32),
        ringMat
      );
      ring.position.set(gx, gy, 45.5 * S);
      ring.visible = !placedMap[slot.id];
      this.clockBody.add(ring);
      this.slotMeshes[slot.id] = ring;

      // Actual 3D gear rotor
      const rotor = make3DGearMesh(THREE, gearDef, 11 * S);
      rotor.position.set(gx, gy, gz);
      rotor.visible = Boolean(placedMap[slot.id]);
      this.clockBody.add(rotor);
      this.gearRotors[slot.id] = rotor;
    });

    // 4. Clock Hands + Center Brass Cap (with invisible touch disk for easy dragging)
    const hourMat = new THREE.MeshStandardMaterial({ color: theme.handHour, roughness: 0.36, metalness: 0.25 });
    const minMat = new THREE.MeshStandardMaterial({ color: theme.handMin, roughness: 0.34, metalness: 0.2 });

    this.hourPivot = new THREE.Group();
    this.hourPivot.position.set(0, 0, 62 * S);
    const hourBar = new THREE.Mesh(new THREE.BoxGeometry(11 * S, 58 * S, 5 * S), hourMat);
    hourBar.position.y = 22 * S;
    this.hourPivot.add(hourBar);
    this.clockBody.add(this.hourPivot);

    this.minPivot = new THREE.Group();
    this.minPivot.position.set(0, 0, 68 * S);
    const minBar = new THREE.Mesh(new THREE.BoxGeometry(8.5 * S, 86 * S, 5 * S), minMat);
    minBar.position.y = 35 * S;
    const minTip = new THREE.Mesh(new THREE.CylinderGeometry(7.5 * S, 7.5 * S, 5.5 * S, 16), minMat);
    minTip.rotation.x = Math.PI / 2;
    minTip.position.y = 75 * S;
    this.minPivot.add(minBar, minTip);
    this.clockBody.add(this.minPivot);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(11 * S, 11 * S, 10 * S, 20), rimMat);
    cap.rotation.x = Math.PI / 2;
    cap.position.set(0, 0, 71 * S);
    this.clockBody.add(cap);

    const dialHit = new THREE.Mesh(
      new THREE.CircleGeometry(102 * S, 28),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    dialHit.position.set(0, 0, 72 * S);
    dialHit.userData = { action: 'drag-hand' };
    this.clockBody.add(dialHit);
    this.hitTargets.push(dialHit);

    // 5. Right-Side 3D Butterfly Wind-Up Key (rotary drag!)
    const keyStem = new THREE.Mesh(new THREE.CylinderGeometry(9 * S, 9 * S, 30 * S, 16), rimLipMat);
    keyStem.rotation.z = Math.PI / 2;
    keyStem.position.set(134 * S, 0, 24 * S);
    this.clockBody.add(keyStem);

    this.windKeyPivot = new THREE.Group();
    this.windKeyPivot.position.set(152 * S, 0, 24 * S);
    const wingGeo = new THREE.TorusGeometry(17 * S, 5.5 * S, 12, 24);
    const topWing = new THREE.Mesh(wingGeo, rimMat);
    topWing.position.set(0, 17 * S, 0);
    topWing.scale.set(0.85, 1.05, 0.7);
    const botWing = new THREE.Mesh(wingGeo, rimMat);
    botWing.position.set(0, -17 * S, 0);
    botWing.scale.set(0.85, 1.05, 0.7);
    const keyHub = new THREE.Mesh(new THREE.SphereGeometry(10 * S, 16, 12), rimMat);
    this.windKeyPivot.add(topWing, botWing, keyHub);
    this.clockBody.add(this.windKeyPivot);

    const keyHit = new THREE.Mesh(
      new THREE.SphereGeometry(42 * S, 14, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    keyHit.position.set(154 * S, 0, 26 * S);
    keyHit.userData = { action: 'wind-key' };
    this.clockBody.add(keyHit);
    this.hitTargets.push(keyHit);

    // 6. Swinging 3D Pendulum Hanging Behind Lower Case
    this.pendulumPivot = new THREE.Group();
    this.pendulumPivot.position.set(0, -92 * S, 14 * S);
    const pendRod = new THREE.Mesh(
      new THREE.BoxGeometry(10 * S, 124 * S, 5 * S),
      new THREE.MeshStandardMaterial({ color: theme.pendulumRod, roughness: 0.3, metalness: 0.55 })
    );
    pendRod.position.y = -62 * S;
    const pendBob = new THREE.Mesh(
      new THREE.CylinderGeometry(28 * S, 28 * S, 12 * S, 28),
      new THREE.MeshStandardMaterial({ color: theme.pendulumBob, roughness: 0.25, metalness: 0.45 })
    );
    pendBob.rotation.x = Math.PI / 2;
    pendBob.position.y = -118 * S;
    const pendRing = new THREE.Mesh(new THREE.TorusGeometry(28 * S, 3.5 * S, 10, 28), rimLipMat);
    pendRing.position.y = -118 * S;
    const pendHit = new THREE.Mesh(
      new THREE.SphereGeometry(42 * S, 12, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    pendHit.position.y = -118 * S;
    pendHit.userData = { action: 'swing-pendulum' };
    this.pendulumPivot.add(pendRod, pendBob, pendRing, pendHit);
    this.clockBody.add(this.pendulumPivot);
    this.hitTargets.push(pendHit);

    // 7. Cute 3D Pop-Out Cuckoo Bird at 12 o'clock
    this.cuckooGroup = new THREE.Group();
    this.cuckooGroup.position.set(0, 118 * S, 30 * S);
    this.cuckooGroup.visible = false;
    const birdBody = new THREE.Mesh(
      new THREE.SphereGeometry(20 * S, 18, 14),
      new THREE.MeshStandardMaterial({ color: 0xFFD65A, roughness: 0.35 })
    );
    const beak = new THREE.Mesh(
      new THREE.ConeGeometry(7 * S, 14 * S, 10),
      new THREE.MeshStandardMaterial({ color: 0xF05A5B, roughness: 0.35 })
    );
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, -2 * S, 22 * S);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x4A2C1A });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(3.2 * S, 10, 8), eyeMat);
    eyeL.position.set(-7 * S, 5 * S, 17 * S);
    const eyeR = new THREE.Mesh(new THREE.SphereGeometry(3.2 * S, 10, 8), eyeMat);
    eyeR.position.set(7 * S, 5 * S, 17 * S);
    this.cuckooGroup.add(birdBody, beak, eyeL, eyeR);
    this.clockBody.add(this.cuckooGroup);
  }

  /**
   * Mount any of the 13 Watch Maker 3D clocks directly onto the AR wall!
   */
  buildWatchMakerModel(clockId) {
    if (!this.THREE || !this.clockBody) return;
    const THREE = this.THREE;

    for (let i = this.clockBody.children.length - 1; i >= 0; i--) {
      const ch = this.clockBody.children[i];
      if (ch === this.dragGhostGroup) continue;
      this.clockBody.remove(ch);
      this._disposeObject(ch);
    }

    this.hitTargets = [];
    this.slotMeshes = {};
    this.gearRotors = {};
    this.slotPositionsLocal = {};
    this.hourPivot = null;
    this.minPivot = null;
    this.pendulumPivot = null;
    this.windKeyPivot = null;
    this.cuckooGroup = null;
    this.powerArcMesh = null;
    this.pendShadowMesh = null;
    this.wmExplodeLerp = 0;
    this.wmLastSec = -1;

    // Wall-plane soft directional shadow behind the mounted Watch Maker clock
    const shadowTex = makeSoftShadowTexture(THREE);
    const wallShadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.86 });
    this.wallShadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.82), wallShadowMat);
    this.wallShadowMesh.position.set(0.025, -0.03, 0.002);
    this.clockBody.add(this.wallShadowMesh);

    const holder = new THREE.Group();
    // Scale Watch Maker models (~3.4 units wide) cleanly to ~0.62m wall-clock scale
    const wmScale = (clockId === 'bath-clock' || clockId === 'wood-bare-clock') ? 0.22 : 0.185;
    holder.scale.setScalar(wmScale);
    holder.position.set(0, 0, 0.11);
    this.watchMakerAnim = buildWatchMakerClock3D(THREE, clockId, holder);
    this.clockBody.add(holder);
  }

  /** Show a 3D volumetric gear hovering on the clock plane during drag */
  startGearDragPreview(gearDef) {
    if (!this.THREE || !this.dragGhostGroup) return;
    while (this.dragGhostGroup.children.length > 0) {
      const ch = this.dragGhostGroup.children[0];
      this.dragGhostGroup.remove(ch);
      this._disposeObject(ch);
    }
    const mesh = make3DGearMesh(this.THREE, gearDef, 12 * S);
    mesh.scale.setScalar(1.08);
    this.dragGhostGroup.add(mesh);
    this.dragGhostGroup.visible = true;
  }

  /** Project screen pointer onto the 3D clock plane and return distance to target slot */
  updateGearDragPreview(clientX, clientY, targetSlotId) {
    if (!this.ready || !this.dragGhostGroup.visible) return { hit: false, dist: Infinity };
    const localPt = this.screenToClockLocal(clientX, clientY);
    if (!localPt) return { hit: false, dist: Infinity };

    this.dragGhostGroup.position.set(localPt.x, localPt.y, 68 * S);

    const slotPos = this.slotPositionsLocal[targetSlotId];
    if (!slotPos) return { hit: false, dist: Infinity };
    const dist = Math.hypot(localPt.x - slotPos.x, localPt.y - slotPos.y);
    const isNear = dist < 0.13;

    // Highlight target guide ring when close
    const ring = this.slotMeshes[targetSlotId];
    if (ring && ring.visible) {
      ring.scale.setScalar(isNear ? 1.16 : 1.0);
      ring.material.opacity = isNear ? 1.0 : 0.72;
    }
    if (isNear) {
      // Gentle magnetic pull toward exact pin center
      this.dragGhostGroup.position.x = localPt.x * 0.45 + slotPos.x * 0.55;
      this.dragGhostGroup.position.y = localPt.y * 0.45 + slotPos.y * 0.55;
    }
    return { hit: isNear, dist };
  }

  endGearDragPreview(targetSlotId) {
    if (this.dragGhostGroup) this.dragGhostGroup.visible = false;
    const ring = this.slotMeshes[targetSlotId];
    if (ring) ring.scale.setScalar(1.0);
  }

  setGearPlaced(slotId, isPlaced) {
    const rotor = this.gearRotors[slotId];
    if (rotor) rotor.visible = isPlaced;
    const ring = this.slotMeshes[slotId];
    if (ring) {
      ring.visible = !isPlaced;
      ring.material.opacity = isPlaced ? 0 : 0.78;
    }
  }

  /** Raycast screen coordinates against interactive 3D clock parts */
  hitTest(clientX, clientY) {
    if (!this.ready || !this.renderer) return null;
    const ndc = this._clientToNdc(clientX, clientY);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitTargets, false);
    if (hits.length > 0 && hits[0].object.userData && hits[0].object.userData.action) {
      return hits[0].object.userData.action;
    }
    return null;
  }

  /** Intersect pointer ray with the 3D clock's local front plane */
  screenToClockLocal(clientX, clientY) {
    if (!this.ready || !this.clockBody) return null;
    const THREE = this.THREE;
    const ndc = this._clientToNdc(clientX, clientY);
    this.raycaster.setFromCamera(ndc, this.camera);

    this.clockBody.updateMatrixWorld(true);
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(this.clockBody.matrixWorld);
    const origin = new THREE.Vector3(0, 0, 52 * S).applyMatrix4(this.clockBody.matrixWorld);
    this.clockPlane.setFromNormalAndCoplanarPoint(normal, origin);

    const worldPt = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.clockPlane, worldPt)) return null;
    return this.clockBody.worldToLocal(worldPt);
  }

  /** Compute screen position of wind-up key center for rotary drag */
  getWindKeyClientCenter() {
    if (!this.ready || !this.windKeyPivot) return null;
    const THREE = this.THREE;
    const wp = new THREE.Vector3();
    this.windKeyPivot.getWorldPosition(wp);
    wp.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (wp.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-wp.y * 0.5 + 0.5) * rect.height
    };
  }

  _clientToNdc(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      y: -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
    };
  }

  resize() {
    if (!this.renderer || !this.camera || !this.mountEl) return;
    const rect = this.mountEl.getBoundingClientRect();
    const w = Math.max(300, rect.width || window.innerWidth || 800);
    const h = Math.max(240, rect.height || window.innerHeight || 600);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  /**
   * Synchronize 3D camera, wall anchor, lighting, gears, hands, pendulum, cuckoo & render frame.
   * Returns offscreen guide info { guideVisible, guideAngleDeg }.
   */
  renderFrame(state) {
    if (!this.ready || !this.renderer) return { guideVisible: false, guideAngleDeg: 0 };
    const THREE = this.THREE;
    const {
      tracker, isPlacedOnWall, isHoldMode, clockScale,
      baseAngle, minuteAngle, hourAngle, springPower,
      pendulumAngle, windKeyAngle, cuckooLift, timeSec,
      dt = 0.033, wmExploded = false
    } = state;

    // 1. Camera orientation & wall anchor placement
    if (isPlacedOnWall && !isHoldMode && tracker.smoothQuat) {
      // Live 3D AR mode: camera tracks exact iPad orientation; clock stays anchored on vertical wall!
      this.camera.quaternion.set(
        tracker.smoothQuat[0],
        tracker.smoothQuat[1],
        tracker.smoothQuat[2],
        tracker.smoothQuat[3]
      );
      this.clockAnchor.position.set(
        tracker.anchorPos[0] + tracker.parallaxX,
        tracker.anchorPos[1] + tracker.parallaxY,
        tracker.anchorPos[2]
      );
      this.clockAnchor.rotation.set(0, tracker.anchorYaw, 0);
      this.clockBody.rotation.set(0, 0, 0);
    } else if (isPlacedOnWall && !isHoldMode && !tracker.smoothQuat) {
      // Camera-only fallback (no gyro): use visual parallax on front wall
      this.camera.quaternion.identity();
      this.clockAnchor.position.set(tracker.parallaxX, tracker.parallaxY, -WALL_DIST);
      this.clockAnchor.rotation.set(0, 0, 0);
      this.clockBody.rotation.set(0, 0, 0);
    } else {
      // Unplaced preview OR Hold-to-Assemble / Fallback mode: centered cleanly in front of viewer
      this.camera.quaternion.identity();
      this.clockAnchor.position.set(0, 0.04, -WALL_DIST);
      this.clockAnchor.rotation.set(0, 0, 0);
      this.clockBody.rotation.y += (this.viewYaw - this.clockBody.rotation.y) * 0.16;
      this.clockBody.rotation.x += (this.viewPitch - this.clockBody.rotation.x) * 0.16;
    }

    // Reticle visible only while aiming at the wall before placing
    if (this.reticleGroup) {
      this.reticleGroup.visible = !isPlacedOnWall;
      if (!isPlacedOnWall) {
        const pulse = 1 + Math.sin(timeSec * 3.2) * 0.05;
        this.reticleGroup.scale.setScalar(pulse * clockScale);
      }
    }

    // Smooth scale
    this.currentScale += (clockScale - this.currentScale) * 0.2;
    this.clockBody.scale.setScalar(this.currentScale);

    // 2. Real-time room ambient lighting sync
    if (this.hemiLight && this.keyLight) {
      const b = tracker.lightBrightness;
      this.hemiLight.intensity = 1.05 * b;
      this.keyLight.intensity = 1.25 * b;
      this.keyLight.color.setRGB(tracker.lightTint[0], tracker.lightTint[1], tracker.lightTint[2]);
      this.keyLight.position.set(tracker.lightDirX * 3.0, tracker.lightDirY * 3.2, 2.4);
    }
    if (this.wallShadowMesh) {
      this.wallShadowMesh.position.x = -tracker.lightDirX * 0.055;
      this.wallShadowMesh.position.y = -0.025 - tracker.lightDirY * 0.03;
    }

    // 3. Mechanical animation sync
    if (this.watchMakerAnim) {
      this.wmExplodeLerp += ((wmExploded ? 1 : 0) - this.wmExplodeLerp) * 0.16;
      this.wmLastSec = stepWatchMakerAnim3D(
        this.watchMakerAnim,
        dt,
        timeSec,
        this.wmExplodeLerp,
        this.wmLastSec
      );
    } else {
      GEAR_SLOTS.forEach((slot) => {
        const rotor = this.gearRotors[slot.id];
        if (rotor && rotor.visible) {
          rotor.rotation.z = -((baseAngle * slot.ratio * slot.dir) * Math.PI) / 180;
        }
        const ring = this.slotMeshes[slot.id];
        if (ring && ring.visible) {
          ring.material.opacity = 0.52 + Math.sin(timeSec * 4.0) * 0.24;
        }
      });
    }

    if (this.hourPivot) this.hourPivot.rotation.z = -(hourAngle * Math.PI) / 180;
    if (this.minPivot) this.minPivot.rotation.z = -(minuteAngle * Math.PI) / 180;
    if (this.pendulumPivot) {
      const rad = (pendulumAngle * Math.PI) / 180;
      this.pendulumPivot.rotation.z = rad;
      if (this.pendShadowMesh) {
        this.pendShadowMesh.position.x = -tracker.lightDirX * 0.055 + Math.sin(rad) * 0.26;
      }
    }
    if (this.windKeyPivot) {
      this.windKeyPivot.rotation.x = (windKeyAngle * Math.PI) / 180;
    }
    if (this.cuckooGroup) {
      this.cuckooGroup.visible = cuckooLift > 0.01;
      if (this.cuckooGroup.visible) {
        this.cuckooGroup.position.y = (112 + cuckooLift * 36) * S;
        this.cuckooGroup.position.z = (30 + cuckooLift * 24) * S;
      }
    }

    // Update power arc geometry only when power changes meaningfully
    const powerRatio = Math.max(0, Math.min(1, springPower / 100));
    if (this.powerArcMesh && Math.abs(powerRatio - this.powerArcRatio) > 0.015) {
      this.powerArcRatio = powerRatio;
      if (powerRatio < 0.01) {
        this.powerArcMesh.visible = false;
      } else {
        this.powerArcMesh.visible = true;
        this.powerArcMesh.geometry.dispose();
        this.powerArcMesh.geometry = new THREE.RingGeometry(
          105 * S,
          111 * S,
          Math.max(8, Math.round(48 * powerRatio)),
          1,
          Math.PI / 2 - powerRatio * Math.PI * 2,
          powerRatio * Math.PI * 2
        );
      }
    }

    this.renderer.render(this.scene, this.camera);

    // 4. Compute offscreen direction guide if user looks away from the anchored wall clock
    let guideVisible = false;
    let guideAngleDeg = 0;
    if (isPlacedOnWall && !isHoldMode) {
      const worldPos = new THREE.Vector3();
      this.clockAnchor.getWorldPosition(worldPos);
      const camLocal = worldPos.clone().applyMatrix4(this.camera.matrixWorldInverse);
      const proj = worldPos.clone().project(this.camera);
      const behind = camLocal.z > -0.1;
      if (behind || Math.abs(proj.x) > 0.92 || Math.abs(proj.y) > 0.92) {
        guideVisible = true;
        const dx = behind ? -proj.x : proj.x;
        const dy = behind ? proj.y : -proj.y;
        guideAngleDeg = Math.atan2(dy, dx) * (180 / Math.PI);
      }
    }

    return { guideVisible, guideAngleDeg };
  }

  _disposeObject(obj) {
    obj.traverse((child) => {
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((m) => {
          if (m.map) m.map.dispose();
          m.dispose();
        });
      }
    });
  }

  destroy() {
    this.destroyed = true;
    this.ready = false;
    window.removeEventListener('resize', this._onResize);
    if (this.scene) {
      this._disposeObject(this.scene);
    }
    if (this.renderer) {
      this.renderer.dispose();
      if (this.renderer.domElement && this.renderer.domElement.parentNode) {
        this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }
  }
}
