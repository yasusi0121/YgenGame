/**
 * AR Wall Gear Clock Lab — Matte-Toy SVG Assets & Themes
 * Lineless volumetric matte-toy style (no black outlines, no Unicode emojis).
 */

export const CLOCK_THEMES = [
  {
    id: 'brass',
    name: 'はぐるま',
    fallbackBg: '#266867',
    caseTop: '#B56E42',
    caseMain: '#94522D',
    caseLip: '#6B381C',
    caseInner: '#3E261B',
    dialBg: '#FAF3E3',
    dialRim: '#E8B84B',
    dialRimLip: '#BA851C',
    numColor: '#5B3A24',
    handHour: '#4A2C1A',
    handMin: '#D9534F',
    pendulumRod: '#E8B84B',
    pendulumBob: '#F7C948',
    pendulumLip: '#C2881A',
    gearColors: [
      { id: 'g1', main: '#F7C948', lip: '#C2881A', hub: '#FFF4CC', teeth: 12, r: 44, size: 'L' },
      { id: 'g2', main: '#5CD68D', lip: '#2D9B5B', hub: '#DCFCE7', teeth: 10, r: 36, size: 'M' },
      { id: 'g3', main: '#F05A5B', lip: '#B83435', hub: '#FFE4E6', teeth: 8,  r: 30, size: 'S' },
      { id: 'g4', main: '#56CCF2', lip: '#228FB5', hub: '#E0F7FF', teeth: 10, r: 34, size: 'M' }
    ]
  },
  {
    id: 'nordic',
    name: 'しろき',
    fallbackBg: '#2A8567',
    caseTop: '#EAD8BE',
    caseMain: '#D9C2A0',
    caseLip: '#B59B76',
    caseInner: '#6D5C49',
    dialBg: '#FFFDF8',
    dialRim: '#C7A97F',
    dialRimLip: '#9B7D55',
    numColor: '#4A5D5E',
    handHour: '#3D5A6C',
    handMin: '#F06A5B',
    pendulumRod: '#D9C2A0',
    pendulumBob: '#6DD5B0',
    pendulumLip: '#3CA480',
    gearColors: [
      { id: 'g1', main: '#FF9F68', lip: '#CE6F3B', hub: '#FFF0E5', teeth: 12, r: 44, size: 'L' },
      { id: 'g2', main: '#6DD5B0', lip: '#3CA480', hub: '#E6FAF2', teeth: 10, r: 36, size: 'M' },
      { id: 'g3', main: '#F7C948', lip: '#C4921D', hub: '#FFF8DB', teeth: 8,  r: 30, size: 'S' },
      { id: 'g4', main: '#8FA8FF', lip: '#5C74CC', hub: '#EEF2FF', teeth: 10, r: 34, size: 'M' }
    ]
  },
  {
    id: 'station',
    name: 'ちかてつ',
    fallbackBg: '#2E7E90',
    caseTop: '#4A90A4',
    caseMain: '#316C80',
    caseLip: '#1F4B5A',
    caseInner: '#1E3540',
    dialBg: '#F6FAFC',
    dialRim: '#F7C948',
    dialRimLip: '#C28E1C',
    numColor: '#244A59',
    handHour: '#244A59',
    handMin: '#F05A5B',
    pendulumRod: '#CBD6E2',
    pendulumBob: '#F05A5B',
    pendulumLip: '#B83435',
    gearColors: [
      { id: 'g1', main: '#F7C948', lip: '#C2881A', hub: '#FFF4CC', teeth: 12, r: 44, size: 'L' },
      { id: 'g2', main: '#56CCF2', lip: '#218FB5', hub: '#E0F7FF', teeth: 10, r: 36, size: 'M' },
      { id: 'g3', main: '#5CD68D', lip: '#2B9958', hub: '#DCFCE7', teeth: 8,  r: 30, size: 'S' },
      { id: 'g4', main: '#FF7E6B', lip: '#C94E3D', hub: '#FFE9E5', teeth: 10, r: 34, size: 'M' }
    ]
  }
];

export const GEAR_SLOTS = [
  { id: 'g1', cx: 118, cy: 196, ratio: 1.0, dir: 1 },
  { id: 'g2', cx: 186, cy: 170, ratio: 1.2, dir: -1 },
  { id: 'g3', cx: 214, cy: 222, ratio: 1.5, dir: 1 },
  { id: 'g4', cx: 160, cy: 256, ratio: 1.2, dir: -1 }
];

export function buildGearPath(teeth, outerR, innerR) {
  const step = (Math.PI * 2) / teeth;
  const pts = [];
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.16;
    const a2 = a0 + step * 0.34;
    const a3 = a0 + step * 0.56;
    const a4 = a0 + step * 0.74;

    pts.push([Math.cos(a0) * innerR, Math.sin(a0) * innerR]);
    pts.push([Math.cos(a1) * outerR, Math.sin(a1) * outerR]);
    pts.push([Math.cos(a2) * outerR, Math.sin(a2) * outerR]);
    pts.push([Math.cos(a3) * innerR, Math.sin(a3) * innerR]);
    pts.push([Math.cos(a4) * innerR, Math.sin(a4) * innerR]);
  }
  return pts
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`)
    .join(' ') + ' Z';
}

export function renderGearSvg(gearDef, scale = 1) {
  const outerR = gearDef.r * scale;
  const innerR = outerR * 0.78;
  const bodyR = innerR * 0.86;
  const holeR = outerR * 0.24;
  const path = buildGearPath(gearDef.teeth, outerR, innerR);

  const cutouts = [];
  const spokeCount = gearDef.teeth >= 12 ? 5 : 4;
  const cutOrbit = bodyR * 0.57;
  const cutR = bodyR * 0.2;
  for (let i = 0; i < spokeCount; i++) {
    const ang = (i * Math.PI * 2) / spokeCount;
    const x = (Math.cos(ang) * cutOrbit).toFixed(1);
    const y = (Math.sin(ang) * cutOrbit).toFixed(1);
    cutouts.push(`<circle cx="${x}" cy="${y}" r="${cutR.toFixed(1)}" fill="${gearDef.lip}" opacity="0.45"/>`);
  }

  return `
    <g class="ar-gear-depth" transform="translate(0, 4)">
      <path d="${path}" fill="${gearDef.lip}"/>
    </g>
    <path d="${path}" fill="${gearDef.main}"/>
    <circle cx="0" cy="0" r="${bodyR.toFixed(1)}" fill="${gearDef.main}"/>
    <path d="M ${(-bodyR * 0.65).toFixed(1)} ${(-bodyR * 0.45).toFixed(1)} A ${bodyR.toFixed(1)} ${bodyR.toFixed(1)} 0 0 1 ${(bodyR * 0.65).toFixed(1)} ${(-bodyR * 0.45).toFixed(1)}"
      stroke="#FFFFFF" stroke-width="${(3.2 * scale).toFixed(1)}" stroke-linecap="round" fill="none" opacity="0.45"/>
    ${cutouts.join('')}
    <circle cx="0" cy="0" r="${(holeR + 3.5 * scale).toFixed(1)}" fill="${gearDef.lip}" opacity="0.55"/>
    <circle cx="0" cy="0" r="${holeR.toFixed(1)}" fill="${gearDef.hub}"/>
    <circle cx="0" cy="0" r="${(holeR * 0.42).toFixed(1)}" fill="${gearDef.lip}"/>
  `;
}

export function renderWallClockSvg(theme, placedMap, isPinned) {
  const numItems = [];
  for (let n = 1; n <= 12; n++) {
    const ang = ((n * 30) - 90) * (Math.PI / 180);
    const x = 160 + Math.cos(ang) * 92;
    const y = 196 + Math.sin(ang) * 92 + 6;
    const isMajor = n % 3 === 0;
    numItems.push(
      `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="${isMajor ? 18 : 13}" font-weight="900" fill="${theme.numColor}" font-family="'Hiragino Maru Gothic ProN','Rounded Mplus 1c','Arial Rounded MT Bold',sans-serif" opacity="${isMajor ? '0.92' : '0.68'}">${n}</text>`
    );
  }

  const slotMarkup = GEAR_SLOTS.map((slot, idx) => {
    const gear = theme.gearColors[idx];
    const isPlaced = Boolean(placedMap[slot.id]);
    const dashedR = gear.r * 0.88;
    return `
      <g class="ar-gear-slot" data-slot-id="${slot.id}" transform="translate(${slot.cx}, ${slot.cy})">
        <circle cx="0" cy="0" r="${dashedR.toFixed(1)}" fill="${gear.main}" opacity="${isPlaced ? '0' : '0.16'}"/>
        <circle class="ar-slot-ring" cx="0" cy="0" r="${dashedR.toFixed(1)}" fill="none" stroke="${gear.main}" stroke-width="4" stroke-dasharray="8 7" stroke-linecap="round" opacity="${isPlaced ? '0' : '0.92'}"/>
        <circle cx="0" cy="0" r="8" fill="${theme.dialRimLip}"/>
        <circle cx="0" cy="0" r="4.5" fill="#FFFDF8"/>
        <g class="ar-gear-rotor" data-gear-rotor="${slot.id}" style="display:${isPlaced ? 'inline' : 'none'};">
          ${renderGearSvg(gear, 1)}
        </g>
      </g>
    `;
  }).join('');

  return `
    <svg class="ar-clock-svg" viewBox="0 0 340 450" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <!-- Soft radial wall ambient shadow (GPU-light, no blur filter) -->
        <radialGradient id="ar-soft-shadow" cx="50%" cy="50%" r="50%">
          <stop offset="55%" stop-color="#141C20" stop-opacity="0.34"/>
          <stop offset="82%" stop-color="#141C20" stop-opacity="0.14"/>
          <stop offset="100%" stop-color="#141C20" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="ar-bob-shadow" cx="50%" cy="50%" r="50%">
          <stop offset="45%" stop-color="#141C20" stop-opacity="0.3"/>
          <stop offset="100%" stop-color="#141C20" stop-opacity="0"/>
        </radialGradient>
      </defs>

      <!-- Wall-mounted soft directional ambient shadow (shifted by detected room light) -->
      <g class="ar-wall-shadow">
        <ellipse cx="164" cy="212" rx="146" ry="164" fill="url(#ar-soft-shadow)"/>
        <circle cx="164" cy="402" r="38" fill="url(#ar-bob-shadow)"/>
      </g>

      <!-- Tight contact occlusion rim directly touching the wall -->
      <rect x="31" y="56" width="258" height="296" rx="129" fill="#141C20" opacity="0.24"/>

      <!-- Wall Mounting Pin / Hook at Top -->
      <g class="ar-pin-btn" data-action="toggle-pin" style="cursor:pointer;">
        <circle cx="160" cy="34" r="24" fill="${isPinned ? '#34D399' : '#F7C948'}"/>
        <circle cx="160" cy="38" r="24" fill="${isPinned ? '#159A6B' : '#C2881A'}" opacity="0.55"/>
        <circle cx="160" cy="32" r="22" fill="${isPinned ? '#4ADE80' : '#FFD65A'}"/>
        <circle cx="160" cy="32" r="9" fill="#FFFFFF" opacity="0.9"/>
        ${isPinned
          ? '<path d="M155 32 L158.5 35.5 L166 28" stroke="#159A6B" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'
          : '<circle cx="160" cy="32" r="4" fill="#C2881A"/>'}
      </g>

      <!-- Swinging Pendulum Behind Lower Case -->
      <g class="ar-pendulum-group" data-action="swing-pendulum" style="cursor:pointer;">
        <rect x="155" y="290" width="10" height="106" rx="5" fill="${theme.pendulumRod}"/>
        <circle cx="160" cy="400" r="28" fill="${theme.pendulumLip}"/>
        <circle cx="160" cy="395" r="26" fill="${theme.pendulumBob}"/>
        <circle cx="151" cy="386" r="7" fill="#FFFFFF" opacity="0.45"/>
      </g>

      <!-- Side Brass Wind-Up Key -->
      <g class="ar-wind-key-hit" data-action="wind-key" style="cursor:pointer;">
        <rect x="274" y="184" width="26" height="24" rx="8" fill="${theme.dialRimLip}"/>
        <rect x="274" y="180" width="24" height="22" rx="7" fill="${theme.dialRim}"/>
        <g class="ar-wind-key-handle" transform="translate(304, 192)">
          <ellipse cx="0" cy="-16" rx="14" ry="18" fill="${theme.dialRimLip}"/>
          <ellipse cx="0" cy="-19" rx="13" ry="17" fill="${theme.dialRim}"/>
          <ellipse cx="0" cy="-19" rx="6" ry="9" fill="#FFFFFF" opacity="0.35"/>
          <ellipse cx="0" cy="18" rx="14" ry="18" fill="${theme.dialRimLip}"/>
          <ellipse cx="0" cy="15" rx="13" ry="17" fill="${theme.dialRim}"/>
          <ellipse cx="0" cy="15" rx="6" ry="9" fill="#FFFFFF" opacity="0.35"/>
          <circle cx="0" cy="-2" r="10" fill="#FFF4CC"/>
        </g>
      </g>

      <!-- Main Wall Clock Housing -->
      <rect x="34" y="64" width="252" height="288" rx="126" fill="${theme.caseLip}"/>
      <rect x="34" y="54" width="252" height="284" rx="126" fill="${theme.caseMain}"/>
      <path d="M 88 68 A 118 118 0 0 1 232 68" stroke="${theme.caseTop}" stroke-width="10" stroke-linecap="round" opacity="0.65"/>

      <!-- Outer Bezel Ring -->
      <circle cx="160" cy="196" r="116" fill="${theme.dialRimLip}"/>
      <circle cx="160" cy="192" r="114" fill="${theme.dialRim}"/>
      <circle cx="160" cy="196" r="103" fill="${theme.dialBg}"/>

      <!-- Skeleton Gear Cavity -->
      <circle cx="160" cy="196" r="76" fill="${theme.caseInner}" opacity="0.14"/>

      <!-- Mainspring Power Arc -->
      <circle cx="160" cy="196" r="107" fill="none" stroke="#FFFFFF" stroke-width="5" opacity="0.3"/>
      <circle class="ar-power-arc" cx="160" cy="196" r="107" fill="none" stroke="#4ADE80" stroke-width="5.5"
        stroke-linecap="round" stroke-dasharray="672" stroke-dashoffset="672" transform="rotate(-90 160 196)"/>

      <!-- Clock Numbers -->
      <g class="ar-clock-numbers">${numItems.join('')}</g>

      <!-- 4 Meshing Gear Slots & Rotors -->
      <g class="ar-gears-layer">${slotMarkup}</g>

      <!-- Clock Hands -->
      <g class="ar-hands-layer" data-action="drag-hand" style="cursor:pointer;">
        <g class="ar-hand-hour" transform="translate(160, 196) rotate(300)">
          <rect x="-5" y="-56" width="10" height="62" rx="5" fill="${theme.handHour}"/>
        </g>
        <g class="ar-hand-min" transform="translate(160, 196) rotate(0)">
          <rect x="-4" y="-82" width="8" height="90" rx="4" fill="${theme.handMin}"/>
          <circle cx="0" cy="-78" r="8" fill="${theme.handMin}" opacity="0.28"/>
        </g>
        <circle cx="160" cy="196" r="11" fill="${theme.dialRimLip}"/>
        <circle cx="160" cy="194" r="9" fill="${theme.dialRim}"/>
        <circle cx="160" cy="194" r="4" fill="#FFFDF8"/>
      </g>

      <!-- Cute Cuckoo Door Badge at 12 o'clock -->
      <g class="ar-cuckoo-badge" transform="translate(160, 74)" style="opacity:0;">
        <circle cx="0" cy="0" r="18" fill="#FFD65A"/>
        <circle cx="-5" cy="-3" r="2.5" fill="#5B3A24"/>
        <circle cx="5" cy="-3" r="2.5" fill="#5B3A24"/>
        <polygon points="-4,2 4,2 0,8" fill="#F05A5B"/>
      </g>
    </svg>
  `;
}

export const UI_ICONS = {
  camera: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="13" rx="4" fill="currentColor"/><path d="M8 6 L9.5 3.5 H14.5 L16 6" fill="currentColor"/><circle cx="12" cy="12.5" r="3.6" fill="#266867"/></svg>`,
  cameraOff: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="13" rx="4" fill="currentColor" opacity="0.5"/><line x1="4" y1="4" x2="20" y2="20" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>`,
  plus: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><line x1="12" y1="5" x2="12" y2="19" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><line x1="5" y1="12" x2="19" y2="12" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>`,
  minus: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><line x1="5" y1="12" x2="19" y2="12" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>`,
  pin: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="9" r="5" fill="currentColor"/><path d="M12 14 V21" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>`,
  arCube: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M12 3 L20 7.5 V16.5 L12 21 L4 16.5 V7.5 Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/><path d="M12 12 L20 7.5 M12 12 L4 7.5 M12 12 V21" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  guideArrow: `<svg width="34" height="34" viewBox="0 0 34 34" fill="none"><circle cx="17" cy="17" r="15" fill="#F7C948"/><path d="M14 11 L21 17 L14 23" stroke="#4A2C1A" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
};
