// 地球外生命体「タナトス」の体。曲線の肢・球・棘を組み合わせて種類ごとに1つの形にまとめ、
// 歩き・羽ばたき・呼吸は頂点シェーダーで動かす。正面は +z
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COMMON, uniforms } from './city.js';

const SKIN = [0.16, 0.13, 0.19], FLESH = [0.36, 0.13, 0.17], BONE = [0.74, 0.69, 0.57], MEMB = [0.30, 0.16, 0.30], CORE = [1.0, 0.25, 0.45];

// 部品を集める。swing=[振れ幅, 位相, 支点の高さ, 支点の前後], flap=羽ばたきの強さ(支点は x=0), heat=体温(1で発光)
function body() {
  const parts = [];
  const add = (g, col, { heat = 0.45, swing = [0, 0, 0, 0], flap = 0 } = {}) => {
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3), s = new Float32Array(n * 4), f = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { c.set(col, i * 3); s.set(swing, i * 4); f[i * 2] = heat; f[i * 2 + 1] = flap; }
    g.setAttribute('aCol', new THREE.BufferAttribute(c, 3));
    g.setAttribute('aSwing', new THREE.BufferAttribute(s, 4));
    g.setAttribute('aFx', new THREE.BufferAttribute(f, 2));
    g.deleteAttribute('uv');
    parts.push(g);
  };
  const api = {
    // 点を通る曲線の肢。radii は根元→先の太さ。flat で上下に潰す(膜)
    limb(pts, radii, col = SKIN, o = {}) {
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
      const S = o.seg ?? 10, R = 7, g = new THREE.TubeGeometry(curve, S, 1, R), p = g.attributes.position;
      const c = new THREE.Vector3();
      for (let i = 0; i <= S; i++) {
        curve.getPointAt(i / S, c);
        const t = (i / S) * (radii.length - 1), k = Math.min(radii.length - 2, Math.floor(t));
        const r = radii[k] + (radii[k + 1] - radii[k]) * (t - k);
        for (let j = 0; j <= R; j++) {
          const n = i * (R + 1) + j;
          p.setXYZ(n, c.x + (p.getX(n) - c.x) * r, c.y + (p.getY(n) - c.y) * r * (o.flat ?? 1), c.z + (p.getZ(n) - c.z) * r);
        }
      }
      g.computeVertexNormals();
      add(g, col, o);
      return api;
    },
    ball(x, y, z, rx, ry = rx, rz = rx, col = SKIN, o = {}) {
      add(new THREE.SphereGeometry(1, 14, 10).scale(rx, ry, rz).translate(x, y, z), col, o);
      return api;
    },
    spike: (a, b, r, col = BONE, o = {}) => api.limb([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.02, (a[2] + b[2]) / 2], b], [r, r * 0.6, 0.002], col, { seg: 4, ...o }),
    both(fn) { fn(1); fn(-1); return api; }, // 左右対称
    // 後ろへ伸びた頭骨・裂けた顎・複数の目
    skull(x, y, z, s, o = {}) {
      api.ball(x, y, z, 0.12 * s, 0.13 * s, 0.17 * s, BONE, { heat: 0.7, ...o });
      api.limb([[x, y + 0.05 * s, z - 0.05 * s], [x, y + 0.15 * s, z - 0.3 * s], [x, y + 0.08 * s, z - 0.62 * s]], [0.12 * s, 0.1 * s, 0.01], BONE, { heat: 0.6, ...o });
      api.both((m) => {
        api.spike([x + m * 0.07 * s, y - 0.08 * s, z + 0.08 * s], [x + m * 0.03 * s, y - 0.28 * s, z + 0.24 * s], 0.035 * s, BONE, o);
        api.spike([x + m * 0.03 * s, y - 0.09 * s, z + 0.13 * s], [x + m * 0.015 * s, y - 0.2 * s, z + 0.2 * s], 0.018 * s, BONE, o);
        for (const [a, b, c, r] of [[0.06, 0.02, 0.145, 0.026], [0.085, 0.075, 0.105, 0.018], [0.035, 0.085, 0.14, 0.014]])
          api.ball(x + m * a * s, y + b * s, z + c * s, r * s, r * s, r * s, CORE, { ...o, heat: 1 });
      });
      return api;
    },
    ribs(y, z, w, n, step) {
      for (let i = 0; i < n; i++) api.both((m) => api.limb(
        [[0, y - i * step + 0.03, z - w * 0.75], [m * w * (1 - i * 0.07), y - i * step, z], [m * 0.04, y - i * step - 0.05, z + w * 0.85]], [w * 0.1, w * 0.12, w * 0.05], BONE, { seg: 6, heat: 0.5 }));
      return api;
    },
    done: () => mergeGeometries(parts),
  };
  return api;
}

const BUILD = {
  // やせ細った二足。腕が地面に届くほど長い
  walker() {
    const b = body();
    b.limb([[0, 1.02, -0.06], [0, 1.3, -0.1], [0, 1.62, 0.02], [0, 1.88, 0.16]], [0.12, 0.11, 0.2, 0.07]).ribs(1.68, 0.02, 0.23, 4, 0.1);
    b.ball(0, 1.5, 0.08, 0.08, 0.1, 0.07, CORE, { heat: 1 }).skull(0, 2.0, 0.2, 1.05);
    for (let i = 0; i < 5; i++) b.spike([0, 1.8 - i * 0.16, -0.1 - (i < 2 ? 0 : 0.04)], [0, 1.95 - i * 0.16, -0.36 + i * 0.03], 0.03);
    b.both((m) => {
      const arm = { swing: [0.35, m > 0 ? 0 : 3.14, 1.7, 0] }, leg = { swing: [0.55, m > 0 ? 3.14 : 0, 1.05, 0] };
      b.limb([[m * 0.2, 1.72, 0], [m * 0.46, 1.32, -0.12], [m * 0.42, 0.75, 0.22], [m * 0.36, 0.4, 0.4]], [0.075, 0.05, 0.05, 0.03], SKIN, arm);
      for (const k of [-1, 0, 1]) b.spike([m * 0.36, 0.42, 0.4], [m * 0.36 + k * 0.07, 0.12, 0.52], 0.022, BONE, arm);
      b.limb([[m * 0.1, 1.05, -0.04], [m * 0.2, 0.68, 0.2], [m * 0.19, 0.34, -0.14], [m * 0.19, 0.05, 0.02]], [0.1, 0.065, 0.04, 0.035], SKIN, leg);
      for (const k of [-1, 1]) b.spike([m * 0.19, 0.05, 0], [m * 0.19 + k * 0.06, 0.01, 0.22], 0.03, BONE, leg);
    });
    return b.done();
  },
  // 地を這う六脚。鎌のような尾
  runner() {
    const b = body();
    b.limb([[0, 0.72, -0.75], [0, 0.95, -0.35], [0, 0.95, 0.2], [0, 0.85, 0.65]], [0.1, 0.24, 0.27, 0.12]).skull(0, 0.86, 0.8, 1.15);
    b.ball(0, 0.82, 0.05, 0.16, 0.14, 0.3, CORE, { heat: 0.95 });
    b.limb([[0, 0.75, -0.7], [0, 1.15, -1.25], [0, 1.75, -1.15], [0, 1.95, -0.6]], [0.09, 0.07, 0.05, 0.01], FLESH, { swing: [0.12, 1, 0.75, -0.7] }).spike([0, 1.85, -0.9], [0, 1.5, 0.0], 0.07, BONE, { swing: [0.12, 1, 0.75, -0.7] });
    for (let i = 0; i < 6; i++) b.spike([0, 1.12, 0.35 - i * 0.18], [0, 1.42 - Math.abs(i - 2) * 0.05, 0.12 - i * 0.18], 0.04);
    [0.45, 0, -0.45].forEach((z, i) => b.both((m) => {
      const o = { swing: [0.5, (i % 2 ? 3.14 : 0) + (m > 0 ? 0 : 3.14), 0.9, z] };
      b.limb([[m * 0.16, 0.88, z], [m * 0.52, 1.18, z + 0.1], [m * 0.72, 0.6, z + 0.22], [m * 0.76, 0.02, z + 0.3]], [0.08, 0.06, 0.045, 0.008], SKIN, o);
      b.spike([m * 0.52, 1.16, z + 0.1], [m * 0.62, 1.45, z - 0.08], 0.03, BONE, o);
    }));
    return b.done();
  },
  // 膨れた袋を抱えた個体
  burster() {
    const b = body();
    b.ball(0, 1.28, -0.02, 0.6, 0.68, 0.6, FLESH, { heat: 0.8 });
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4, y = 1 - (i + 0.5) / 8, r = Math.sqrt(1 - y * y), s = 0.09 + (i % 4) * 0.035;
      b.ball(Math.cos(a) * r * 0.57, 1.28 + y * 0.63, Math.sin(a) * r * 0.55, s, s, s, CORE, { heat: 1 });
    }
    b.skull(0, 1.15, 0.66, 0.85);
    for (let i = 0; i < 7; i++) b.both((m) => b.limb([[m * 0.12, 0.7, 0.3 - i * 0.1], [m * (0.4 + (i % 3) * 0.1), 0.52, 0.4 - i * 0.14], [m * (0.42 + (i % 2) * 0.18), 0.02, 0.55 - i * 0.19]], [0.07, 0.05, 0.015], SKIN, { swing: [0.4, i * 1.3 + (m > 0 ? 0 : 2), 0.7, 0.3 - i * 0.1], seg: 6 }));
    b.both((m) => b.limb([[m * 0.5, 1.5, 0.1], [m * 0.8, 1.75, 0.35], [m * 0.6, 1.5, 0.8]], [0.07, 0.05, 0.01], SKIN, { swing: [0.2, m, 1.5, 0.1] }));
    return b.done();
  },
  // 膜の翼と触手で漂う(原点が体の中心)
  flyer() {
    const b = body();
    b.ball(0, 0, 0, 0.32, 0.24, 0.52).ball(0, -0.05, 0.44, 0.17, 0.17, 0.15, CORE, { heat: 1 });
    b.limb([[0, 0.1, 0.3], [0, 0.34, -0.2], [0, 0.2, -0.85]], [0.2, 0.17, 0.01], BONE);
    b.both((m) => {
      b.limb([[m * 0.1, 0.03, 0], [m * 0.9, 0.2, 0.05], [m * 1.7, 0.1, -0.25], [m * 2.3, -0.1, -0.7]], [0.5, 0.52, 0.32, 0.02], MEMB, { flat: 0.07, flap: 1, seg: 14, heat: 0.35 });
      b.limb([[m * 0.1, 0.05, 0.3], [m * 0.95, 0.26, 0.45], [m * 1.75, 0.14, 0.05], [m * 2.4, -0.1, -0.68]], [0.07, 0.05, 0.035, 0.005], BONE, { flap: 1, seg: 14 });
      b.spike([m * 0.18, -0.08, 0.45], [m * 0.1, -0.3, 0.85], 0.05);
    });
    for (let i = 0; i < 8; i++) {
      const a = i * 0.785, x = Math.cos(a) * 0.2, z = Math.sin(a) * 0.32;
      b.limb([[x, -0.12, z], [x * 1.8, -0.65, z - 0.1], [x * 1.2, -1.15 - (i % 3) * 0.2, z - 0.35]], [0.045, 0.03, 0.004], FLESH, { swing: [0.3, i, -0.1, z], seg: 8 });
    }
    return b.done();
  },
  // 殻をまとった巨体。拳をついて歩く
  brute() {
    const b = body();
    b.ball(0, 2.1, -0.1, 0.85, 0.75, 0.75).ball(0, 1.25, -0.05, 0.6, 0.6, 0.5, FLESH);
    b.skull(0, 1.95, 0.85, 1.9);
    for (let i = 0; i < 5; i++) b.ball(0, 2.75 - i * 0.36, -0.42 - Math.sin(i * 0.75) * 0.28, 0.78 - i * 0.07, 0.24, 0.42, BONE, { heat: 0.2 });
    for (let i = 0; i < 4; i++) b.both((m) => b.spike([m * (0.3 + i * 0.12), 2.7 - i * 0.3, -0.5], [m * (0.55 + i * 0.22), 3.35 - i * 0.42, -1.05], 0.1));
    b.both((m) => {
      const arm = { swing: [0.28, m > 0 ? 0 : 3.14, 2.4, 0] }, leg = { swing: [0.4, m > 0 ? 3.14 : 0, 1.1, 0] };
      b.limb([[m * 0.75, 2.4, 0], [m * 1.25, 1.75, 0.05], [m * 1.15, 0.85, 0.5], [m * 1.0, 0.28, 0.65]], [0.34, 0.28, 0.27, 0.24], SKIN, arm);
      b.ball(m * 0.98, 2.5, -0.05, 0.42, 0.34, 0.42, BONE, { heat: 0.2, ...arm }).ball(m * 1.18, 1.05, 0.5, 0.29, 0.42, 0.3, BONE, { heat: 0.2, ...arm });
      for (const k of [-1, 0, 1]) b.spike([m + k * 0.13, 0.25, 0.75], [m + k * 0.16, 0.03, 1.12], 0.08, BONE, arm);
      b.limb([[m * 0.35, 1.15, -0.1], [m * 0.55, 0.65, 0.15], [m * 0.5, 0.08, -0.05]], [0.3, 0.24, 0.2], SKIN, leg);
      b.ball(m * 0.3, 1.5, 0.42, 0.09, 0.14, 0.06, CORE, { heat: 1 });
    });
    return b.done();
  },
  // 大型。鎌の腕を持ち、触手の裾を引いて立つ
  reaper() {
    const b = body();
    b.limb([[0, 1.9, -0.2], [0, 3.0, -0.3], [0, 4.2, 0], [0, 5.3, 0.1]], [0.5, 0.36, 0.72, 0.22], SKIN, { seg: 16 }).ribs(4.75, 0.05, 0.85, 6, 0.27);
    b.ball(0, 4.2, 0.5, 0.33, 0.42, 0.28, CORE, { heat: 1 }).skull(0, 5.75, 0.25, 2.9);
    for (let i = 0; i < 11; i++) { // 頭の後ろの棘の輪
      const a = (i / 10) * Math.PI, c = Math.cos(a), s = Math.sin(a);
      b.spike([c * 0.45, 5.2 + s * 0.35, -0.35], [c * 1.75, 5.3 + s * 1.75, -0.85], 0.1);
    }
    b.both((m) => {
      const o = { swing: [0.22, m > 0 ? 0 : 1.6, 5.0, 0] }, lo = { swing: [0.3, m > 0 ? 2 : 0.5, 4.2, 0.2] };
      b.limb([[m * 0.6, 5.0, 0], [m * 1.75, 5.5, -0.3], [m * 2.3, 4.3, 0.5], [m * 1.95, 3.6, 1.1]], [0.26, 0.19, 0.16, 0.13], SKIN, { ...o, seg: 14 });
      b.limb([[m * 2.0, 3.8, 0.95], [m * 1.95, 2.6, 2.0], [m * 1.55, 1.5, 2.1], [m * 1.1, 0.6, 1.5]], [0.17, 0.2, 0.13, 0.01], BONE, { ...o, seg: 14, heat: 0.5 });
      b.spike([m * 1.75, 5.45, -0.3], [m * 2.3, 6.4, -0.8], 0.14, BONE, o).ball(m * 0.72, 5.0, 0, 0.42, 0.34, 0.42, BONE, { heat: 0.3 });
      b.limb([[m * 0.55, 4.2, 0.2], [m * 1.05, 3.6, 0.7], [m * 0.5, 3.5, 1.4]], [0.13, 0.09, 0.05], FLESH, lo);
      for (const k of [-1, 0, 1]) b.spike([m * 0.5, 3.5, 1.35], [m * 0.4 + k * 0.13, 3.3, 1.85], 0.045, BONE, lo);
    });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = 1 + (i % 3) * 0.18;
      b.limb([[c * 0.3, 2.3, s * 0.3 - 0.2], [c * 0.75 * k, 1.3, s * 0.7 * k - 0.2], [c * 1.15 * k, 0.05, s * 1.1 * k - 0.3]], [0.22, 0.17, 0.03], i % 2 ? FLESH : MEMB, { swing: [0.13, i * 1.1, 2.3, s * 0.3], seg: 9 });
    }
    return b.done();
  },
};
export const GEO = Object.fromEntries(Object.entries(BUILD).map(([k, f]) => [k, f()]));

const VS = /* glsl */ `
attribute vec3 aCol;
attribute vec4 aSwing;
attribute vec2 aFx;
uniform float uPhase, uBreath;
varying vec3 vN, vW, vC, vL;
varying float vHeat;
mat2 rot(float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }
void main() {
  vec3 p = position, n = normal;
  p += n * sin(uBreath + position.y * 3.0) * 0.008; // 呼吸
  mat2 r = rot(aSwing.x * sin(uPhase + aSwing.y));
  p.yz = r * (p.yz - aSwing.zw) + aSwing.zw; n.yz = r * n.yz;
  mat2 f = rot(-aFx.y * sign(position.x) * (0.15 + 0.5 * sin(uPhase - abs(position.x) * 0.7)));
  p.xy = f * p.xy; n.xy = f * n.xy;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz; vL = position; vC = aCol; vHeat = aFx.x;
  vN = mat3(modelMatrix) * n;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FS = /* glsl */ `
${COMMON}
uniform float uFlash, uDie, uBreath;
varying vec3 vN, vW, vC, vL;
varying float vHeat;
void main() {
  float grain = noise(vL.xy * 14.0 + vL.z * 9.0);
  // 倒れたら体が溶けるように消える
  float hole = grain * 0.6 + noise(vL.zy * 5.0) * 0.4;
  if (hole < uDie) discard;
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float facing = max(dot(N, V), 0.0), rim = pow(1.0 - facing, 3.0), day = dayness();
  float pulse = 0.75 + 0.25 * sin(uBreath * 1.7 + vL.y * 2.0);
  // 序盤: 熱カメラの像。細部は見えない
  vec3 heat = thermal(0.3 + vHeat * 0.55 * (0.55 + 0.45 * facing) + grain * 0.05);
  // 姿が見えたあと: 濡れた外皮・骨・発光する核
  vec3 c = vC * (0.55 + 0.7 * grain);
  c = mix(c, vec3(0.30, 0.05, 0.10), smoothstep(0.62, 0.75, noise(vL.yz * 7.0 + vL.x * 5.0)) * 0.5); // 血管
  float up = N.y * 0.5 + 0.5;
  c *= mix(0.55, 0.75, day) * (0.5 + 0.7 * up) + max(dot(N, SUN), 0.0) * 0.8 * day;
  vec3 H = normalize(V + normalize(vec3(-0.4, 1.0, 0.3)));
  c += pow(max(dot(N, H), 0.0), 38.0) * vec3(0.55, 0.65, 0.75);
  c += rim * mix(vec3(0.45, 0.10, 0.55), vec3(0.25, 0.28, 0.35), day) * 0.9; // 夜でも輪郭が沈まない
  c += vec3(1.0, 0.16, 0.42) * smoothstep(0.9, 1.0, vHeat) * pulse * 0.9;
  vec3 col = mix(heat, c, smoothstep(0.03, 0.12, uReal)); // 第4波あたりから、第10〜13波で完全に見える
  col += band(vW, uScanO, uScanR, uScanA, 30.0) * 0.6;
  col = mix(col, vec3(1.0, 0.95, 0.9), uFlash);
  col += vec3(0.5, 1.0, 0.3) * smoothstep(uDie + 0.12, uDie, hole) * step(0.001, uDie);
  gl_FragColor = vec4(col, 1.0);
}`;

const GHOST_FS = 'void main() { gl_FragColor = vec4(1.0, 0.72, 0.2, 0.28); }';

// 敵1体ぶんの表示。種類は set() で切り替えて使い回す
export function createAlien() {
  const own = { uPhase: { value: 0 }, uBreath: { value: Math.random() * 9 }, uFlash: { value: 0 }, uDie: { value: 0 } };
  const mat = new THREE.ShaderMaterial({ uniforms: { ...uniforms, ...own }, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide });
  const gmat = new THREE.ShaderMaterial({ uniforms: own, vertexShader: VS, fragmentShader: GHOST_FS, wireframe: true, transparent: true, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(GEO.walker, mat), ghost = new THREE.Mesh(GEO.walker, gmat);
  ghost.renderOrder = 900;
  ghost.visible = false;
  const group = new THREE.Group();
  group.add(mesh, ghost);
  group.visible = false;
  return { group, ghost, own, set(type) { mesh.geometry = ghost.geometry = GEO[type]; own.uDie.value = 0; own.uFlash.value = 0; } };
}
