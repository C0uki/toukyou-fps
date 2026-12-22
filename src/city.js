// 街(PLATEAU建物)の当たり判定と描画をまとめたモジュール
import * as THREE from 'three';

const CELL = 20; // 空間ハッシュの1マス(m)
const PAD = 4; // 建物の外接矩形をこの分だけ広げて登録する(当たり半径・レイのサンプル間隔をカバー)
const RAY_STEP = 8; // レイを空間ハッシュで辿るときのサンプル間隔(m)。PAD*2 以下にすること

// ---------------------------------------------------------------
// 当たり判定(2D)。three.js に依存しないので node でも検査できる
// ---------------------------------------------------------------
export function createCollision(data) {
  const { box } = data;
  const B = data.buildings.map((b) => ({ h: b.h, p: Float64Array.from(b.p) }));
  const n = B.length;
  const bb = new Float64Array(n * 4); // minX, minZ, maxX, maxZ
  const cols = Math.ceil((box.maxX - box.minX) / CELL) + 1;
  const rows = Math.ceil((box.maxZ - box.minZ) / CELL) + 1;
  const cells = Array.from({ length: cols * rows }, () => []);

  const cx = (x) => Math.min(cols - 1, Math.max(0, Math.floor((x - box.minX) / CELL)));
  const cz = (z) => Math.min(rows - 1, Math.max(0, Math.floor((z - box.minZ) / CELL)));

  for (let i = 0; i < n; i++) {
    const p = B[i].p;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < p.length; k += 2) {
      x0 = Math.min(x0, p[k]); x1 = Math.max(x1, p[k]);
      z0 = Math.min(z0, p[k + 1]); z1 = Math.max(z1, p[k + 1]);
    }
    bb[i * 4] = x0; bb[i * 4 + 1] = z0; bb[i * 4 + 2] = x1; bb[i * 4 + 3] = z1;
    for (let gz = cz(z0 - PAD); gz <= cz(z1 + PAD); gz++)
      for (let gx = cx(x0 - PAD); gx <= cx(x1 + PAD); gx++) cells[gz * cols + gx].push(i);
  }

  function pointInPoly(p, x, z) {
    let inside = false;
    for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2) {
      const xa = p[a], za = p[a + 1], xb = p[b], zb = p[b + 1];
      if ((za > z) !== (zb > z) && x < ((xb - xa) * (z - za)) / (zb - za) + xa) inside = !inside;
    }
    return inside;
  }

  // 一番近い辺上の点を返す(結果は near に入れる。new しない)
  const near = { x: 0, z: 0, d2: 0 };
  function nearestEdge(p, x, z) {
    near.d2 = Infinity;
    for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2) {
      const xa = p[b], za = p[b + 1], ex = p[a] - xa, ez = p[a + 1] - za;
      const l2 = ex * ex + ez * ez;
      let t = l2 > 0 ? ((x - xa) * ex + (z - za) * ez) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = xa + ex * t, qz = za + ez * t;
      const d2 = (x - qx) ** 2 + (z - qz) ** 2;
      if (d2 < near.d2) { near.d2 = d2; near.x = qx; near.z = qz; }
    }
  }

  // 円(半径r)を建物の外へ押し出す。壁に沿って滑る動きはこの押し出しで生まれる。
  // pos は {x, z} を直接書き換える
  function collide(pos, r) {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      const list = cells[cz(pos.z) * cols + cx(pos.x)];
      for (let j = 0; j < list.length; j++) {
        const i = list[j];
        if (pos.x + r < bb[i * 4] || pos.x - r > bb[i * 4 + 2] || pos.z + r < bb[i * 4 + 1] || pos.z - r > bb[i * 4 + 3]) continue;
        const p = B[i].p;
        const inside = pointInPoly(p, pos.x, pos.z);
        nearestEdge(p, pos.x, pos.z);
        if (!inside && near.d2 >= r * r) continue;
        const d = Math.sqrt(near.d2) || 1e-6;
        let nx = (pos.x - near.x) / d, nz = (pos.z - near.z) / d;
        if (inside) { nx = -nx; nz = -nz; } // 中に入っていたら外向きへ
        pos.x = near.x + nx * r;
        pos.z = near.z + nz * r;
        moved = true;
      }
      if (!moved) break;
    }
    // 範囲 box の外へは出さない
    pos.x = Math.min(box.maxX - r, Math.max(box.minX + r, pos.x));
    pos.z = Math.min(box.maxZ - r, Math.max(box.minZ + r, pos.z));
  }

  // 点が建物の中か、壁から clear 未満なら true
  function blocked(x, z, clear) {
    if (x < box.minX + clear || x > box.maxX - clear || z < box.minZ + clear || z > box.maxZ - clear) return true;
    const list = cells[cz(z) * cols + cx(x)];
    for (let j = 0; j < list.length; j++) {
      const p = B[list[j]].p;
      if (pointInPoly(p, x, z)) return true;
      nearestEdge(p, x, z);
      if (near.d2 < clear * clear) return true;
    }
    return false;
  }

  // 3D線分 a→b が建物の壁に当たる最初の位置(0..1)。当たらなければ 1 を超える値(2)を返す。
  // 壁を横切る点の高さが建物高さより低ければ当たり。屋上だけに当たるケースは無視
  // (プレイヤーは屋上に乗らず目線1.7mなので、上から屋上を撃つことは起きない)
  const stamp = new Uint32Array(n);
  let stampId = 0;
  function segBlock(ax, ay, az, bx, by, bz) {
    stampId++;
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / RAY_STEP));
    let best = 2;
    for (let s = 0; s <= steps; s++) {
      const ts = s / steps;
      if (ts - RAY_STEP / Math.max(len, 1e-6) > best) break; // これより先のマスは見なくてよい
      const list = cells[cz(az + dz * ts) * cols + cx(ax + dx * ts)];
      for (let j = 0; j < list.length; j++) {
        const i = list[j];
        if (stamp[i] === stampId) continue;
        stamp[i] = stampId;
        const { p, h } = B[i];
        for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2) {
          // 線分同士の交差(2D)
          const ex = p[a] - p[b], ez = p[a + 1] - p[b + 1];
          const den = dx * ez - dz * ex;
          if (den === 0) continue;
          const fx = p[b] - ax, fz = p[b + 1] - az;
          const t = (fx * ez - fz * ex) / den;
          const u = (fx * dz - fz * dx) / den;
          if (t < 0 || t > 1 || u < 0 || u > 1 || t >= best) continue;
          if (ay + (by - ay) * t < h) best = t;
        }
      }
    }
    return best;
  }

  return { box, buildings: B, collide, blocked, segBlock };
}

// ---------------------------------------------------------------
// 描画。建物は1つの Mesh、輪郭は1つの LineSegments、地面は1枚の板
// ---------------------------------------------------------------

// 全シェーダーで共有する uniform(main.js から値を書き換える)
export const uniforms = {
  uIntro: { value: 0 }, // 起動演出の経過秒
  uOrigin: { value: new THREE.Vector3() }, // 起動演出の起点
  uScanO: { value: new THREE.Vector3() }, // スキャンの起点
  uScanR: { value: -1 }, // スキャン帯の先端の距離(距離 = 水平距離 + 高さ×2.5)
  uScanA: { value: 0 }, // スキャン帯の強さ
};

const COMMON = /* glsl */ `
uniform float uIntro;
uniform vec3 uOrigin;
uniform vec3 uScanO;
uniform float uScanR;
uniform float uScanA;

// 熱カメラの配色 0..1 → 黒→紫→赤→橙→黄→白
vec3 thermal(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 c = mix(vec3(0.0, 0.0, 0.04), vec3(0.32, 0.0, 0.55), smoothstep(0.0, 0.22, t));
  c = mix(c, vec3(0.9, 0.04, 0.12), smoothstep(0.2, 0.45, t));
  c = mix(c, vec3(1.0, 0.5, 0.0), smoothstep(0.45, 0.7, t));
  c = mix(c, vec3(1.0, 0.92, 0.3), smoothstep(0.7, 0.88, t));
  return mix(c, vec3(1.0), smoothstep(0.88, 1.0, t));
}

// 表面に沿った距離: 水平距離 + 高さ×2.5。壁を下から登って屋上を渡る
float surfDist(vec3 w, vec3 o) { return length(w.xz - o.xz) + max(w.y, 0.0) * 2.5; }

// 光の帯。先端は白熱、後ろへ行くほど冷えて消える
vec3 band(vec3 w, vec3 o, float r, float a, float width) {
  float k = r - surfDist(w, o);
  float m = smoothstep(-1.5, 0.0, k) * (1.0 - smoothstep(0.0, width, k));
  return thermal(m) * m * a;
}

// 起動演出: 建物の立ち上がり具合(0..1)
float riseOf(vec2 c) {
  float t = clamp((uIntro - 2.2 - length(c - uOrigin.xz) / 320.0) / 1.3, 0.0, 1.0);
  return 1.0 - pow(1.0 - t, 3.0);
}

// 起動演出の帯の位置
float introR() { return (uIntro - 2.2) * 320.0; }
`;

const BUILD_VS = /* glsl */ `
${COMMON}
attribute vec3 aInfo; // 建物の中心x, 中心z, 高さ
varying vec3 vW;
varying float vTop;
varying float vRise;
void main() {
  vRise = riseOf(aInfo.xy);
  vec3 p = position;
  p.y *= vRise;
  vTop = aInfo.z * vRise;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const BUILD_FS = /* glsl */ `
${COMMON}
varying vec3 vW;
varying float vTop;
varying float vRise;
void main() {
  if (vRise <= 0.001) discard;
  vec3 c = vec3(0.004, 0.008, 0.012);
  // 立ち上がり中は上端が光る
  if (vRise < 1.0) c += vec3(0.0, 0.8, 1.0) * smoothstep(vTop - 2.0, vTop, vW.y) * 0.8;
  c += band(vW, uOrigin, introR(), smoothstep(7.5, 5.5, uIntro), 40.0) * 0.8;
  c += band(vW, uScanO, uScanR, uScanA, 30.0);
  gl_FragColor = vec4(c, 1.0);
}
`;

const LINE_FS = /* glsl */ `
${COMMON}
varying vec3 vW;
varying float vTop;
varying float vRise;
void main() {
  if (vRise <= 0.001) discard;
  float fog = 1.0 - 0.85 * smoothstep(80.0, 900.0, distance(vW, cameraPosition));
  vec3 c = vec3(0.0, 0.75, 0.95) * 0.75 * fog;
  c += band(vW, uOrigin, introR(), smoothstep(7.5, 5.5, uIntro), 40.0) * 1.5;
  c += band(vW, uScanO, uScanR, uScanA, 30.0) * 1.5;
  gl_FragColor = vec4(c, 1.0);
}
`;

const GROUND_VS = /* glsl */ `
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const GROUND_FS = /* glsl */ `
${COMMON}
uniform vec4 uBox;
varying vec3 vW;
float gridLine(vec2 p, float size) {
  vec2 g = abs(fract(p / size - 0.5) - 0.5) / fwidth(p / size);
  return 1.0 - min(min(g.x, g.y), 1.0);
}
void main() {
  // 起動演出: 起点からの輪が広がった範囲だけグリッドが現れる
  float d = length(vW.xz - uOrigin.xz);
  float rr = uIntro * 320.0;
  float reveal = smoothstep(rr, rr - 20.0, d);
  float g = gridLine(vW.xz, 10.0) * 0.35 + gridLine(vW.xz, 100.0) * 0.8;
  float fog = 1.0 - 0.9 * smoothstep(60.0, 700.0, distance(vW, cameraPosition));
  float inBox = step(uBox.x, vW.x) * step(vW.x, uBox.y) * step(uBox.z, vW.z) * step(vW.z, uBox.w);
  vec3 c = vec3(0.0, 0.45, 0.6) * g * fog * reveal * (0.25 + 0.75 * inBox);
  c += vec3(0.0, 0.04, 0.06) * reveal * inBox;
  // 輪の先端
  c += thermal(1.0 - abs(d - rr) / 12.0) * step(abs(d - rr), 12.0) * smoothstep(5.0, 3.0, uIntro) * 0.6;
  c += band(vW, uScanO, uScanR, uScanA, 30.0) * 0.7;
  gl_FragColor = vec4(c, 1.0);
}
`;

export function createCityMeshes(col) {
  const pos = [], info = [], lpos = [], linfo = [];
  const contour = [];
  for (const { h, p } of col.buildings) {
    const m = p.length / 2;
    let cx = 0, cz = 0;
    for (let k = 0; k < p.length; k += 2) { cx += p[k]; cz += p[k + 1]; }
    cx /= m; cz /= m;
    const v = (x, y, z) => { pos.push(x, y, z); info.push(cx, cz, h); };
    const l = (x, y, z) => { lpos.push(x, y, z); linfo.push(cx, cz, h); };
    // 壁
    for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2) {
      const x0 = p[b], z0 = p[b + 1], x1 = p[a], z1 = p[a + 1];
      v(x0, 0, z0); v(x1, 0, z1); v(x1, h, z1);
      v(x0, 0, z0); v(x1, h, z1); v(x0, h, z0);
      l(x0, h, z0); l(x1, h, z1); // 屋上の縁
      l(x0, 0.03, z0); l(x1, 0.03, z1); // 足元
      l(x0, 0, z0); l(x0, h, z0); // 縦の角
    }
    // 屋上(起動時の読み込みだけなので Vector2 を作ってよい)
    contour.length = 0;
    for (let k = 0; k < p.length; k += 2) contour.push(new THREE.Vector2(p[k], p[k + 1]));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      v(p[a * 2], h, p[a * 2 + 1]); v(p[b * 2], h, p[b * 2 + 1]); v(p[c * 2], h, p[c * 2 + 1]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 3));
  geo.computeBoundingSphere();
  const buildMat = new THREE.ShaderMaterial({
    uniforms, vertexShader: BUILD_VS, fragmentShader: BUILD_FS, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, // 輪郭線が面に埋もれないように
  });
  const mesh = new THREE.Mesh(geo, buildMat);
  mesh.frustumCulled = false; // 起動演出で頂点が動くため

  const lgeo = new THREE.BufferGeometry();
  lgeo.setAttribute('position', new THREE.Float32BufferAttribute(lpos, 3));
  lgeo.setAttribute('aInfo', new THREE.Float32BufferAttribute(linfo, 3));
  const lines = new THREE.LineSegments(lgeo, new THREE.ShaderMaterial({ uniforms, vertexShader: BUILD_VS, fragmentShader: LINE_FS }));
  lines.frustumCulled = false;

  const { box } = col;
  const W = box.maxX - box.minX + 1600, D = box.maxZ - box.minZ + 1600;
  const ggeo = new THREE.PlaneGeometry(W, D);
  ggeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(ggeo, new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uBox: { value: new THREE.Vector4(box.minX, box.maxX, box.minZ, box.maxZ) } },
    vertexShader: GROUND_VS, fragmentShader: GROUND_FS,
  }));
  ground.position.set((box.minX + box.maxX) / 2, -0.02, (box.minZ + box.maxZ) / 2);

  return { mesh, lines, ground };
}
