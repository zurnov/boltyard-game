// Painted sky dome (drawn last among opaque objects, only where nothing covers it): vertical gradient, sun glow, soft drifting cartoon clouds with shaded
// bellies, optional stars and a ringed planet (space themes). Unaffected by fog; its
// horizon colour matches the fog so distant set pieces melt into it.

import * as THREE from 'three';
import { WORLD_TIME } from './materials';
import type { SkyLook } from './themes';

export function createSky(look: SkyLook, sunDir: THREE.Vector3, radius = 600): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 48, 24);
  const p = look.planet;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color(look.zenith) },
      uHorizon: { value: new THREE.Color(look.horizon) },
      uGround: { value: new THREE.Color(look.ground) },
      uCloud: { value: new THREE.Color(look.cloud) },
      uCloudShade: { value: new THREE.Color(look.cloudShade) },
      uSunGlow: { value: new THREE.Color(look.sunGlow) },
      uSunDir: { value: sunDir.clone().normalize() },
      uCover: { value: look.cover },
      uStars: { value: look.stars ? 1 : 0 },
      uPlanetDir: { value: new THREE.Vector3(...(p?.dir ?? [0, -1, 0])).normalize() },
      uPlanetSize: { value: p?.size ?? 0 },
      uPlanet: { value: new THREE.Color(p?.color ?? '#000000') },
      uPlanetRing: { value: new THREE.Color(p?.ring ?? '#000000') },
      uTime: WORLD_TIME,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * p;
        gl_Position.z = gl_Position.w * 0.99999;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith, uHorizon, uGround, uCloud, uCloudShade, uSunGlow, uSunDir, uPlanetDir, uPlanet, uPlanetRing;
      uniform float uCover, uStars, uPlanetSize, uTime;
      varying vec3 vDir;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n2(p); p = p * 2.02 + 31.7; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.85, y), 0.7));
        col = mix(col, uGround, smoothstep(0.0, -0.12, y));
        // warm band just above the horizon
        col = mix(col, uHorizon * 1.08, (1.0 - smoothstep(0.0, 0.12, abs(y))) * 0.5);
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunGlow * (pow(sd, 8.0) * 0.35 + pow(sd, 64.0) * 0.6);
        if (uStars > 0.5 && y > -0.05) {
          vec2 sp = vec2(atan(d.z, d.x) * 60.0, asin(clamp(d.y, -1.0, 1.0)) * 60.0);
          vec2 cell = floor(sp);
          float r = h21(cell);
          vec2 off = fract(sp) - 0.5 - (vec2(h21(cell + 3.1), h21(cell + 7.7)) - 0.5) * 0.6;
          float star = smoothstep(0.08, 0.0, length(off)) * step(0.93, r);
          float tw = 0.6 + 0.4 * sin(uTime * (1.0 + r * 3.0) + r * 40.0);
          col += vec3(1.0, 0.95, 0.9) * star * tw * 1.4 * smoothstep(-0.05, 0.2, y);
          // nebula wisps
          float neb = fbm(sp * 0.02 + 3.0);
          col += uCloud * smoothstep(0.55, 0.9, neb) * 0.35 * smoothstep(0.0, 0.3, y);
        }
        if (uPlanetSize > 0.0) {
          vec3 pd = normalize(uPlanetDir);
          float a = acos(clamp(dot(d, pd), -1.0, 1.0));
          float disc = smoothstep(uPlanetSize, uPlanetSize - 0.004, a);
          vec3 tang = normalize(cross(pd, vec3(0, 1, 0)));
          vec3 bit = cross(tang, pd);
          vec2 q = vec2(dot(d - pd, tang), dot(d - pd, bit)) / uPlanetSize;
          float shade = clamp(0.35 + 0.9 * dot(normalize(vec3(q, sqrt(max(0.0, 1.0 - dot(q, q))))), normalize(vec3(0.6, 0.5, 0.6))), 0.0, 1.0);
          float bands = 0.85 + 0.15 * sin(q.y * 14.0 + n2(q * 6.0) * 3.0);
          vec3 pc = uPlanet * shade * bands;
          col = mix(col, pc, disc);
          // ring: thin ellipse around the disc
          vec2 rq = vec2(q.x, q.y * 3.2 + q.x * 0.6);
          float rr = length(rq);
          float ring = smoothstep(0.04, 0.0, abs(rr - 1.55)) + 0.6 * smoothstep(0.03, 0.0, abs(rr - 1.8));
          float behind = step(0.0, -(q.y * 3.2 + q.x * 0.6)) * disc;
          col = mix(col, uPlanetRing, clamp(ring, 0.0, 1.0) * (1.0 - behind) * 0.85);
          col += uPlanet * 0.25 * smoothstep(uPlanetSize * 1.35, uPlanetSize, a) * (1.0 - disc);
        }
        if (uCover > 0.0 && y > -0.02) {
          vec2 cp = d.xz / (y + 0.22) * 1.3 + vec2(uTime * 0.012, uTime * 0.004);
          float c = fbm(cp);
          float c2 = fbm(cp + normalize(uSunDir.xz) * 0.08);
          float th = 1.0 - uCover;
          float m = smoothstep(th, th + 0.12, c);
          float shade = smoothstep(th - 0.05, th + 0.35, c2);
          vec3 cc = mix(uCloud, uCloudShade, clamp(shade - 0.25, 0.0, 1.0) * 0.8);
          cc += uSunGlow * pow(sd, 6.0) * 0.4 * (1.0 - shade);
          float fade = smoothstep(-0.02, 0.18, y);
          col = mix(col, cc, m * fade * 0.95);
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sky';
  // drawn after every opaque object, at the far plane (vertex z = w): early depth rejection skips
  // the noise everywhere the scene covers the sky; transparent things are drawn after it
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (_r, _s, camera) => {
    mesh.position.copy(camera.position);
    mesh.updateMatrixWorld();
  };
  return mesh;
}
