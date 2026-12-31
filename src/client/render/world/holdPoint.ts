// King of the Yard's point on the map (objective kind 'hold'): ONE mesh, one draw call, built
// once; only uniforms change per frame. Three parts share one geometry and one shader:
//  - the ground disc: a polar grid draped on the floor (a ray per vertex at build time, inside
//    the sim's height window: MAX_DY), with the rim band (dark outline for bright floors such as
//    ice and sand) and a faint fill; vertices with no floor in the window (off the edge of the
//    Gulch's bridge, inside the Foundry's crucible) fade out, so the ring shows where the point
//    counts;
//  - a low fence of light standing on the rim (reads at a grazing angle from 40 m away);
//  - a thin beam above the centre, faded near the camera (finds the point across the map, gone
//    when you stand in the fight).
// States (colour-blind safe: pattern and motion differ, not colour alone):
//  locked     dim grey dashes; the dashes light up as the opening nears (uProgress)
//  empty      solid warm-white rim, slow breathing
//  held       solid rim in the holder's colour, rings flowing inward over the fill
//  contested  rim of alternating red / blue segments turning round; the beam striped

import * as THREE from 'three';
import type { Team, Vec3 } from '../../../shared/types';
import { MAX_DY } from '../../../sim/modes/objectives';
import { G_MAP } from '../../../sim/physics';
import type { World } from '../../../sim/World';
import { TEAM_COLORS } from '../robotModel';
import { WORLD_TIME } from './materials';

/** Rim band width (m) and fence height (m). */
const RIM = 0.7;
const FENCE = 1.1;
/** Beam: from this high above the point to this high, this thick. */
const BEAM_FROM = 3;
const BEAM_TO = 46;
const BEAM_R = 0.45;
const SEGMENTS = 128;
const NEUTRAL = '#fff1c9';
const LOCKED = '#9aa3b5';

const MODE: Record<string, number> = { locked: 0, empty: 1, held: 2, contested: 3 };

const vert = /* glsl */ `
  attribute float aOn;
  attribute float aPart;
  attribute float aV;
  varying vec2 vLocal;
  varying float vOn;
  varying float vPart;
  varying float vV;
  varying float vCam;
  varying vec3 vPos;
  #include <fog_pars_vertex>
  void main() {
    vLocal = position.xz;
    vPos = position;
    vOn = aOn;
    vPart = aPart;
    vV = aV;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vCam = length(cameraPosition.xz - wp.xz);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const frag = /* glsl */ `
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform float uMode;
  uniform float uTime;
  uniform float uR;
  uniform float uProgress;
  varying vec2 vLocal;
  varying float vOn;
  varying float vPart;
  varying float vV;
  varying float vCam;
  varying vec3 vPos;
  #include <fog_pars_fragment>
  const float TAU = 6.2831853;
  void main() {
    float r = length(vLocal);
    // 0..1 round the rim (atan(0, 0) is undefined: the disc has a vertex at the centre)
    float turn = r > 1e-4 ? atan(vLocal.y, vLocal.x) / TAU + 0.5 : 0.0;
    bool locked = uMode < 0.5;
    bool empty = uMode > 0.5 && uMode < 1.5;
    bool held = uMode > 1.5 && uMode < 2.5;
    bool contested = uMode > 2.5;
    // rim pattern: dashes when locked, alternating turning segments when contested
    float dash = step(0.42, fract(turn * 32.0));
    float lit = step(turn, uProgress);
    float seg = step(0.5, fract(turn * 12.0 + uTime * 0.18));
    vec3 col = locked ? mix(vec3(0.55, 0.58, 0.66), vec3(1.0, 0.82, 0.45), lit) : contested ? mix(uColA, uColB, seg) : uColA;
    float breathe = 0.85 + 0.15 * sin(uTime * 2.0);
    float a = 0.0;
    if (vPart < 0.5) {
      // ground: rim band, dark outline both sides, faint fill
      float band = smoothstep(uR - ${RIM.toFixed(2)} - 0.03, uR - ${RIM.toFixed(2)}, r) * (1.0 - smoothstep(uR - 0.03, uR, r));
      float lineIn = smoothstep(uR - ${(RIM + 0.22).toFixed(2)}, uR - ${(RIM + 0.17).toFixed(2)}, r) * (1.0 - smoothstep(uR - ${(RIM + 0.03).toFixed(2)}, uR - ${RIM.toFixed(2)}, r));
      float lineOut = smoothstep(uR - 0.01, uR + 0.02, r) * (1.0 - smoothstep(uR + 0.12, uR + 0.16, r));
      float fill = 1.0 - smoothstep(uR - ${(RIM + 0.25).toFixed(2)}, uR - ${(RIM + 0.2).toFixed(2)}, r);
      float dark = lineIn + lineOut;
      float bandA;
      float fillA;
      if (locked) { bandA = dash * mix(0.45, 0.9, lit); fillA = 0.0; dark *= dash * 0.5; }
      else if (empty) { bandA = 0.85 * breathe; fillA = 0.07; }
      else if (held) {
        bandA = 0.95;
        // rings flowing inward (motion), over a tinted fill
        float wave = smoothstep(0.78, 1.0, fract(r * 0.42 + uTime * 0.7));
        fillA = 0.12 + 0.2 * wave;
      } else {
        bandA = 0.95;
        // sectors of both colours, turning with the rim
        fillA = 0.1;
      }
      // dark outline under the colour so the ring reads on ice, sand and painted steel
      vec3 c = mix(vec3(0.03, 0.035, 0.05), col, clamp(band + fill, 0.0, 1.0));
      a = max(band * bandA, fill * fillA);
      a = max(a, dark * 0.55);
      col = c;
      a *= smoothstep(0.5, 1.0, vOn);
      // a ground triangle spanning a step (a kerb, a parapet, the edge of a deck) stands nearly
      // upright: fade it, so the disc lies only on the floors themselves
      // (no normalize: a zero cross product, a triangle seen edge-on, would give NaN)
      vec3 n = cross(dFdx(vPos), dFdy(vPos));
      float nn = dot(n, n);
      a *= nn > 1e-12 ? smoothstep(0.55, 0.8, abs(n.y) * inversesqrt(nn)) : 0.0;
    } else if (vPart < 1.5) {
      // fence of light on the rim, fading upward. vV is clamped before pow(): with MSAA a pixel
      // the fence only partly covers shades at its centre, outside the triangle, where vV runs
      // past 1, and pow() of a negative base is NaN. One NaN pixel in the HDR scene target, spread
      // by the bloom blur, turned the whole 3D view dark (High / Auto, the fence or beam in view).
      float k = locked ? 0.22 * dash * mix(0.6, 1.4, lit) : empty ? 0.3 * breathe : 0.5;
      a = pow(clamp(1.0 - vV, 0.0, 1.0), 1.6) * k;
      a *= smoothstep(0.5, 1.0, vOn);
    } else {
      // beam: soft ends, gone near the camera; striped and climbing when contested (vV clamped
      // as for the fence; a NaN times the zero camera fade is still NaN)
      float stripe = step(0.5, fract(vV * 14.0 - uTime * 0.6));
      if (contested) col = mix(uColA, uColB, stripe);
      float k = locked ? 0.12 : empty ? 0.22 : 0.32;
      a = smoothstep(0.0, 0.1, vV) * pow(clamp(1.0 - vV, 0.0, 1.0), 1.3) * k * smoothstep(14.0, 40.0, vCam);
    }
    // written so a NaN alpha is discarded where the compiler keeps IEEE comparisons (not
    // guaranteed by GLSL ES: the clamps above are the fix, this is only a second line)
    if (!(a >= 0.003)) discard;
    gl_FragColor = vec4(col, a);
    #include <fog_fragment>
  }`;

export interface HoldPointView {
  root: THREE.Group;
  /** Per frame: state colours and pattern from the objective (uniforms only). */
  update(o: { state: string; team: Team | null; timer: number | null }): void;
}

/**
 * Floor height under (x, z) inside the sim's height window round the point (MAX_DY above and
 * below: where a robot counts as on it), or null where there is none or a solid stands there.
 */
function floorAt(world: World, x: number, y0: number, z: number): number | null {
  const top = y0 + MAX_DY;
  const hit = world.physics.raycast([x, top, z], [0, -1, 0], 2 * MAX_DY, G_MAP, (t) => t.kind !== 'map' || t.navIgnore);
  if (!hit) return null;
  if (hit.point[1] >= top - 0.02) return null; // the ray started inside something solid (the crucible)
  return hit.point[1];
}

export function buildHoldPoint(world: World, centre: Vec3, radius: number, openDelay: number): HoldPointView {
  const [cx, cy, cz] = centre;
  const R = radius;
  const pos: number[] = [];
  const on: number[] = [];
  const part: number[] = [];
  const vv: number[] = [];
  const idx: number[] = [];
  const N = SEGMENTS;
  // ground: rings of radii (dense near the rim, where the band is)
  const radii = [0, 1.6, 3.2, 4.8, 6.0, R - RIM - 0.6, R - RIM - 0.2, R - RIM, R - 0.35, R, R + 0.18].filter((r, i, a) => r >= 0 && (i === 0 || r > a[i - 1]!));
  const rimH: number[] = [];
  const rimOn: number[] = [];
  for (let j = 0; j < radii.length; j++) {
    const r = radii[j]!;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2;
      const x = Math.cos(t) * r;
      const z = Math.sin(t) * r;
      const h = floorAt(world, cx + x, cy, cz + z);
      const y = (h ?? cy) - cy + 0.05;
      pos.push(x, y, z);
      on.push(h === null ? 0 : 1);
      part.push(0);
      vv.push(0);
      if (Math.abs(r - R) < 1e-6) {
        rimH.push(y);
        // the fence stands only on the point's own floor level (not on parapets, kerbs or ledges)
        rimOn.push(h === null || Math.abs(h - cy) > 0.6 ? 0 : 1);
      }
    }
  }
  const row = N + 1;
  for (let j = 0; j < radii.length - 1; j++)
    for (let i = 0; i < N; i++) {
      const a = j * row + i;
      const b = a + row;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  // fence on the rim (two rows: foot and top)
  let base = pos.length / 3;
  for (let k = 0; k < 2; k++)
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * Math.PI * 2;
      pos.push(Math.cos(t) * R, rimH[i]! + k * FENCE, Math.sin(t) * R);
      on.push(rimOn[i]!);
      part.push(1);
      vv.push(k);
    }
  for (let i = 0; i < N; i++) idx.push(base + i, base + i + 1, base + row + i, base + i + 1, base + row + i + 1, base + row + i);
  // beam above the centre
  base = pos.length / 3;
  const B = 10;
  const floor0 = floorAt(world, cx, cy, cz);
  const y0 = (floor0 ?? cy) - cy;
  for (let k = 0; k < 2; k++)
    for (let i = 0; i <= B; i++) {
      const t = (i / B) * Math.PI * 2;
      pos.push(Math.cos(t) * BEAM_R, y0 + (k ? BEAM_TO : BEAM_FROM), Math.sin(t) * BEAM_R);
      on.push(1);
      part.push(2);
      vv.push(k);
    }
  for (let i = 0; i < B; i++) idx.push(base + i, base + i + 1, base + B + 1 + i, base + i + 1, base + B + 2 + i, base + B + 1 + i);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aOn', new THREE.Float32BufferAttribute(on, 1));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  geo.setAttribute('aV', new THREE.Float32BufferAttribute(vv, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  const colA = new THREE.Color(NEUTRAL);
  const colB = new THREE.Color(NEUTRAL);
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    { uColA: { value: colA }, uColB: { value: colB }, uMode: { value: 0 }, uR: { value: R }, uProgress: { value: 0 } },
  ]) as Record<string, THREE.IUniform>;
  // merge() clones values: keep our own colour objects and share the world clock
  uniforms['uColA']!.value = colA;
  uniforms['uColB']!.value = colB;
  uniforms['uTime'] = WORLD_TIME;
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'hold-point';
  mesh.position.set(cx, cy, cz);
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  const root = new THREE.Group();
  root.name = 'hold-point';
  root.matrixAutoUpdate = false;
  root.add(mesh);
  const red = new THREE.Color(TEAM_COLORS.red).multiplyScalar(1.15);
  const blue = new THREE.Color(TEAM_COLORS.blue).multiplyScalar(1.15);
  const neutral = new THREE.Color(NEUTRAL);
  const locked = new THREE.Color(LOCKED);
  return {
    root,
    update(o) {
      const m = MODE[o.state] ?? 1;
      uniforms['uMode']!.value = m;
      if (m === 0) {
        colA.copy(locked);
        uniforms['uProgress']!.value = typeof o.timer === 'number' ? Math.max(0, Math.min(1, 1 - o.timer / openDelay)) : 0;
      } else if (m === 2 && o.team) colA.copy(o.team === 'red' ? red : blue);
      else if (m === 3) {
        colA.copy(red);
        colB.copy(blue);
      } else colA.copy(neutral);
    },
  };
}
