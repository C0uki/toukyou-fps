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
  uReal: { value: 0 }, // 街のリアルさ 0(線画)..1(実景)
  uShade: { value: null }, // 地面の影(R)と建物からの近さ(G)
  uSigns: { value: null }, // 看板の文字
  uWalls: { value: Array.from({ length: 5 }, () => new THREE.Vector3()) }, // 街ごとの外壁の色
  uTower: { value: new THREE.Vector3() }, // 高層の色
  uSignK: { value: new THREE.Vector2() }, // 看板が並ぶ階数, 看板のない間口の割合
  uBrick: { value: new THREE.Vector3() }, // 赤れんがの建物の中心x, 中心z, 半径(0=なし)
  uArea: { value: new THREE.Vector4() }, // uShade が覆う範囲 minX, minZ, 幅, 奥行き
};

// 太陽の向き(シェーダーと影の絵で共用)
const SUN = [-0.55, 0.62, 0.56];

export const COMMON = /* glsl */ `
uniform float uIntro;
uniform vec3 uOrigin;
uniform vec3 uScanO;
uniform float uScanR;
uniform float uScanA;
uniform float uReal;
uniform vec4 uArea;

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
  if (a <= 0.0) return vec3(0.0); // 出ていないときは計算しない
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

float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}

const vec3 SUN = vec3(${SUN.join(', ')}); // 南西の空
// 夜 → 夜明け → 昼。街が実景に近づく終盤で明るくなる
float dayness() { return smoothstep(0.5, 1.0, uReal); }
// 建物ごとに順番をずらして実景化する(0..1)
float localReal(float seed) { return clamp(uReal * 1.6 - seed * 0.6, 0.0, 1.0); }
float lineKeep(float seed) { return 1.0 - smoothstep(0.1, 0.55, localReal(seed)); } // 輪郭線の濃さ
vec3 skyCol(vec3 d) {
  float t = clamp(d.y, 0.0, 1.0), day = dayness();
  vec3 night = mix(vec3(0.07, 0.08, 0.13), vec3(0.008, 0.014, 0.04), sqrt(t));
  vec3 noon = mix(vec3(0.76, 0.84, 0.91), vec3(0.22, 0.45, 0.76), pow(t, 0.6));
  vec3 c = mix(night, noon, day);
  c += vec3(0.55, 0.22, 0.05) * day * (1.0 - day) * 2.6 * pow(1.0 - t, 5.0);
  return mix(vec3(0.004, 0.02, 0.04), c, smoothstep(0.0, 0.3, uReal));
}
vec3 haze(vec3 c, vec3 w, float amount) {
  vec3 d = w - cameraPosition;
  float l = length(d);
  return mix(c, skyCol(vec3(d.x / l, 0.03, d.z / l)), (1.0 - exp(-l * 0.0007)) * amount);
}
`;

const BUILD_VS = /* glsl */ `
${COMMON}
attribute vec3 aInfo; // 建物の中心x, 中心z, 高さ
attribute vec3 aWall; // 壁に沿った位置(m), 壁の長さ(屋上は0), 建物ごとの乱数
uniform vec3 uBrick;
flat varying float vBrick;
varying float vU; // 壁に沿った位置
flat varying vec3 vB; // 高さ, 壁の長さ, 乱数
varying vec3 vW;
varying float vTop;
varying float vRise;
invariant gl_Position; // 奥行きだけの描画と、色の描画で同じ値にする
void main() {
  vRise = riseOf(aInfo.xy);
  vec3 p = position;
  p.y *= vRise;
  vTop = aInfo.z * vRise;
  vBrick = step(distance(aInfo.xy, uBrick.xy), uBrick.z);
  vU = aWall.x;
  vB = vec3(aInfo.z, aWall.yz);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
  // 見えない建物は画面の外へ出して、画素の計算をさせない
  bool hidden = vRise <= 0.001;
#ifdef LINES
  hidden = hidden || lineKeep(aWall.z) <= 0.0;
#endif
  if (hidden) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const BUILD_FS = /* glsl */ `
${COMMON}
uniform sampler2D uSigns;
uniform vec3 uWalls[5];
uniform vec3 uTower;
uniform vec2 uSignK;
flat varying float vBrick;
varying float vU; // 壁に沿った位置
flat varying vec3 vB; // 高さ, 壁の長さ, 乱数
varying vec3 vW;
varying float vTop;
varying float vRise;

// 縞模様(1周期のうち duty だけ1)を画素の幅で平均したもの。遠くでちらつかない
float stripeI(float x, float duty) { return duty * floor(x) + min(fract(x), duty); }
float stripe(float x, float duty, float w) { w = max(w, 0.001); return (stripeI(x + w * 0.5, duty) - stripeI(x - w * 0.5, duty)) / w; }

vec3 facade(float real, vec3 N, vec3 V, vec2 cell, vec2 fw, vec4 sign) {
  float seed = vB.z, u = vU, y = vW.y, day = dayness();
  float tower = step(60.0, vB.x);
  float light = (0.10 + 0.42 * day) + max(dot(N, SUN), 0.0) * 0.62 * day;
  // 外壁の色: タイル・コンクリート・れんが。高層は冷たい灰色
  float k = hash1(seed * 91.7);
  vec3 wall = k < 0.3 ? uWalls[0] : k < 0.55 ? uWalls[1] : k < 0.75 ? uWalls[2] : k < 0.9 ? uWalls[3] : uWalls[4];
  wall = mix(wall, uTower * (0.8 + 0.4 * hash1(seed * 37.0)), tower * 0.8);
  if (vBrick > 0.5) wall = mix(vec3(0.56, 0.23, 0.17), vec3(0.85, 0.82, 0.76), step(fract(y / 5.6), 0.09)); // 赤れんがに白い石の帯
  float mat = smoothstep(0.12, 0.45, real), fine = smoothstep(0.45, 0.85, real);

  if (vB.y <= 0.0) { // 屋上
    vec3 c = vec3(0.50, 0.51, 0.50) * mix(1.0, 0.75 + 0.5 * noise(vW.xz * 0.6), fine);
    return c * light * mat;
  }
  // 雨だれ・汚れ・タイル目地
  if (fine > 0.0) {
    float dirt = noise(vec2(u * 1.7 + seed * 50.0, y * 0.12)) * 0.6 + noise(vec2(u, y) * 0.9) * 0.4;
    wall *= mix(1.0, 0.78 + 0.36 * dirt, fine);
  }
  float ao = 0.6 + 0.4 * smoothstep(0.0, 14.0, y);
  vec3 c = wall * light * ao * mat;

  // 窓
  vec2 duty = tower > 0.5 ? vec2(0.92, 0.74) : vec2(0.5 + 0.3 * hash1(seed * 13.0), 0.46 + 0.1 * hash1(seed * 7.0));
  float win = stripe(cell.x, duty.x, fw.x) * stripe(cell.y, duty.y, fw.y);
  win *= step(1.0 - vBrick, cell.y) * (1.0 - smoothstep(vB.x - 1.6, vB.x - 1.4, y));
  vec3 R = reflect(-V, N);
  float fres = 0.22 + 0.7 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
  if (win > 0.0) {
    vec2 id = floor(cell);
    float far = smoothstep(0.35, 1.2, max(fw.x, fw.y));
    float lit = mix(step(0.62, hash2(id + floor(seed * 997.0))), 0.38, far);
    float bright = 0.55 + 0.45 * hash2(id + 3.7);
    vec3 lamp = mix(vec3(1.0, 0.80, 0.50), vec3(0.82, 0.92, 1.0), step(0.55, hash1(seed * 23.0 + tower)));
    vec3 glass = vec3(0.05, 0.07, 0.09) * (0.4 + day) + skyCol(vec3(R.x, abs(R.y) + 0.08, R.z)) * fres * mat;
    // 近くでは窓枠とブラインドが見える
    vec2 f = fract(cell) / duty;
    float frame = max(smoothstep(0.035, 0.02, min(min(f.x, 1.0 - f.x), abs(f.x - 0.5) + 0.012)), smoothstep(0.05, 0.03, min(f.y, 1.0 - f.y)));
    glass = mix(glass, vec3(0.55, 0.56, 0.54) * light, step(hash2(id + 9.1), 0.35) * step(1.0 - 0.6 * hash2(id + 5.5), f.y) * fine * (1.0 - far) * 0.7);
    glass += lamp * lit * bright * mix(0.85, 0.10, day) * (0.75 + 0.25 * f.y);
    glass = mix(glass, vec3(0.16) * light * 1.4, frame * fine * (1.0 - far));
    c = mix(c, glass, win * smoothstep(0.0, 0.18, real));
  }

  // 1階の店と看板(低めの建物)
  float shop = smoothstep(0.3, 0.6, real) * (1.0 - tower) * (1.0 - vBrick);
  if (y < 3.3) {
    float sid = floor(u / 6.0) + floor(seed * 997.0);
    float fx = fract(u / 6.0);
    float open = step(0.3, hash1(sid)) * step(0.05, fx) * step(fx, 0.95) * step(0.35, y) * step(y, 2.8);
    vec3 inside = mix(vec3(1.0, 0.86, 0.62), vec3(0.86, 0.95, 1.0), step(0.5, hash1(sid + 0.5))) * (0.30 + 0.45 * smoothstep(0.4, 2.8, y));
    vec2 sh = vec2(u * 5.3, y * 3.1);
    vec3 goods = 0.62 + 0.38 * vec3(hash2(floor(sh)), hash2(floor(sh) + 7.0), hash2(floor(sh) + 13.0));
    float shelf = step(y, 1.9) * step(0.12, fract(sh.y)) * step(0.1, fract(sh.x)) * step(0.4, hash1(sid + 0.7)) * (1.0 - smoothstep(0.3, 1.0, fw.y * 8.0));
    inside *= mix(vec3(1.0), goods * 0.8, shelf);
    inside = mix(inside, skyCol(vec3(R.x, abs(R.y) + 0.05, R.z)), fres * 0.6);
    inside *= 1.0 - 0.8 * (1.0 - stripe(u / 1.5, 0.96, fw.x * 2.0));
    c = mix(c, mix(wall * light * 0.55, inside * mix(1.0, 0.55, day), open), shop);
  } else if (sign.a > 0.0) {
    c = mix(c, sign.rgb * mix(1.05, 0.9, day), shop * sign.a);
  }
  return c;
}

void main() {
  // 微分は分岐の外で取る
  vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 V = normalize(cameraPosition - vW);
  if (dot(N, V) < 0.0) N = -N;
  float len = max(vB.y, 0.01), seed = vB.z;
  float bay = vB.x > 60.0 ? 1.8 : 2.2 + 1.8 * hash1(seed * 5.0);
  float floorH = vB.x > 60.0 ? 4.0 : vBrick > 0.5 ? 5.6 : 3.3;
  vec2 cell = vec2(vU / len * max(1.0, floor(len / bay)), vW.y / floorH);
  vec2 fw = fwidth(cell);
  // 看板: 6m ごとに 16 種類から1つ選ぶ。看板のある高さだけ。階ごとに上へ重ねる
  vec2 g = vec2(0.25 / 6.0, 0.25 / 1.2);
  vec2 gx = vec2(dFdx(vU), dFdx(vW.y)) * g, gy = vec2(dFdy(vU), dFdy(vW.y)) * g;
  vec4 sign = vec4(0.0);
  float row = floor(vW.y / 3.3) - 1.0, sy = vW.y - 3.3 * (row + 1.0);
  if (uReal > 0.0 && row >= 0.0 && row < uSignK.x && sy < 1.2 && (row < 1.0 || vW.y - sy + 1.6 < vB.x)) {
    float sid = floor(vU / 6.0);
    float pick = floor(hash1(sid + floor(seed * 997.0) + 0.25 + row * 17.0) * 16.0);
    vec2 suv = vec2(fract(vU / 6.0), clamp(sy / 1.2, 0.02, 0.98));
    sign = textureGrad(uSigns, (vec2(mod(pick, 4.0), floor(pick / 4.0)) + suv) * 0.25, gx, gy);
    sign.a = step(0.03, suv.x) * step(suv.x, 0.97) * step(uSignK.y + row * 0.11, hash1(sid + seed * 31.0 + row * 5.0)) * step(6.0 * (sid + 1.0), len + 0.01);
  }

  vec3 c = vec3(0.004, 0.008, 0.012);
  float real = localReal(seed);
  if (real > 0.0) c = haze(mix(c, facade(real, N, V, cell, fw, sign), smoothstep(0.0, 0.12, real)), vW, real);
  // 立ち上がり中は上端が光る
  if (vRise < 0.999) c += vec3(0.0, 0.8, 1.0) * smoothstep(vTop - 2.0, vTop, vW.y) * 0.8;
  c += band(vW, uOrigin, introR(), smoothstep(7.5, 5.5, uIntro), 40.0) * 0.8;
  c += band(vW, uScanO, uScanR, uScanA, 30.0);
  gl_FragColor = vec4(c, 1.0);
}
`;

const LINE_FS = /* glsl */ `
${COMMON}
flat varying vec3 vB;
varying vec3 vW;
varying float vTop;
varying float vRise;
void main() {
  float keep = lineKeep(vB.z);
  float fog = 1.0 - 0.85 * smoothstep(80.0, 900.0, distance(vW, cameraPosition));
  vec3 c = vec3(0.0, 0.75, 0.95) * 0.75 * fog;
  c += band(vW, uOrigin, introR(), smoothstep(7.5, 5.5, uIntro), 40.0) * 1.5;
  c += band(vW, uScanO, uScanR, uScanA, 30.0) * 1.5;
  gl_FragColor = vec4(c, keep);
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
uniform sampler2D uShade;
varying vec3 vW;
float gridLine(vec2 p, vec2 fw, float size) { // fw = fwidth(p)。微分は分岐の外で取る
  vec2 g = abs(fract(p / size - 0.5) - 0.5) / (fw / size);
  return 1.0 - min(min(g.x, g.y), 1.0);
}
void main() {
  vec2 fw = fwidth(vW.xz);
  vec2 shade = texture2D(uShade, (vW.xz - uArea.xy) / uArea.zw).rg;
  float paved = smoothstep(0.12, 0.65, uReal); // 0=グリッドだけ 1=舗装だけ
  float d = length(vW.xz - uOrigin.xz);
  float rr = uIntro * 320.0;
  vec3 c = vec3(0.0);
  if (paved < 1.0) {
    // 起動演出: 起点からの輪が広がった範囲だけグリッドが現れる
    float reveal = smoothstep(rr, rr - 20.0, d);
    float g = gridLine(vW.xz, fw, 10.0) * 0.35 + gridLine(vW.xz, fw, 100.0) * 0.8;
    float fog = 1.0 - 0.9 * smoothstep(60.0, 700.0, distance(vW, cameraPosition));
    float inBox = step(uBox.x, vW.x) * step(vW.x, uBox.y) * step(uBox.z, vW.z) * step(vW.z, uBox.w);
    c = vec3(0.0, 0.45, 0.6) * g * fog * reveal * (0.25 + 0.75 * inBox);
    c += vec3(0.0, 0.04, 0.06) * reveal * inBox;
  }
  if (paved > 0.0) {
    // 舗装した地面: 建物のそばは歩道のタイル、離れるとアスファルト。昼は建物の影が落ちる
    float day = dayness();
    float walk = smoothstep(0.10, 0.13, shade.g);
    float curb = smoothstep(0.085, 0.10, shade.g) * (1.0 - walk);
    vec3 road = vec3(0.0), pave = vec3(0.0);
    if (walk < 1.0) road = vec3(0.23, 0.23, 0.24) * (0.82 + 0.25 * noise(vW.xz * 0.35) + 0.16 * noise(vW.xz * 9.0));
    if (walk > 0.0) {
      float tile = max(gridLine(vW.xz, fw, 0.6), gridLine(vW.xz, fw, 3.0) * 0.6) * exp(-distance(vW, cameraPosition) * 0.06);
      pave = vec3(0.46, 0.44, 0.42) * (0.88 + 0.2 * noise(vW.xz * 1.3)) * (1.0 - 0.28 * tile);
    }
    vec3 real = mix(mix(road, pave, walk), vec3(0.62), curb);
    real *= mix(0.2, 0.78 + 0.85 * (1.0 - shade.r), day) * (1.0 - 0.35 * shade.g);
    real += vec3(1.0, 0.72, 0.42) * shade.g * 0.13 * (1.0 - day); // 店の灯りの照り返し
    c = mix(c, haze(real, vW, 1.0), paved);
  }
  // 輪の先端
  if (uIntro < 5.0) c += thermal(1.0 - abs(d - rr) / 12.0) * step(abs(d - rr), 12.0) * smoothstep(5.0, 3.0, uIntro) * 0.6;
  c += band(vW, uScanO, uScanR, uScanA, 30.0) * 0.7;
  gl_FragColor = vec4(c, 1.0);
}
`;

const SKY_VS = /* glsl */ `
varying vec3 vD;
void main() {
  vD = position;
  gl_Position = (projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0)).xyww; // 一番奥
}
`;
const SKY_FS = /* glsl */ `
${COMMON}
varying vec3 vD;
void main() {
  vec3 d = normalize(vD);
  vec3 c = skyCol(d);
  float day = dayness();
  if (d.y > 0.02) {
    vec2 p = d.xz / (d.y + 0.15) * 1.6;
    float n = noise(p) * 0.55 + noise(p * 2.3) * 0.3 + noise(p * 5.1) * 0.15;
    c = mix(c, mix(vec3(0.10, 0.11, 0.15), vec3(0.97), day), smoothstep(0.5, 0.85, n) * smoothstep(0.02, 0.3, d.y) * 0.75 * smoothstep(0.3, 0.8, uReal));
  }
  c += vec3(1.0, 0.9, 0.7) * (pow(max(dot(d, SUN), 0.0), 900.0) * 2.0 + pow(max(dot(d, SUN), 0.0), 12.0) * 0.16) * day;
  gl_FragColor = vec4(c, 1.0);
}
`;

// 地面用の絵: R=建物の影(足元を太陽と反対へずらした帯)、G=建物からの近さ(ぼかした足元)
function shadeTexture({ box, buildings }) {
  const c = document.createElement('canvas');
  c.width = box.maxX - box.minX; c.height = box.maxZ - box.minZ; // 1m = 1px
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'lighter';
  const layer = document.createElement('canvas');
  layer.width = c.width; layer.height = c.height;
  const q = layer.getContext('2d');
  q.translate(-box.minX, -box.minZ);
  const poly = (pts) => { q.beginPath(); for (let k = 0; k < pts.length; k += 2) q.lineTo(pts[k], pts[k + 1]); q.closePath(); q.fill(); };
  q.fillStyle = '#0f0';
  for (const { p } of buildings) poly(p);
  g.filter = 'blur(5px)'; g.drawImage(layer, 0, 0);
  q.clearRect(box.minX, box.minZ, c.width, c.height);
  q.fillStyle = '#f00';
  for (const { p, h } of buildings) {
    const dx = -SUN[0] / SUN[1] * h, dz = -SUN[2] / SUN[1] * h;
    for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2)
      poly([p[b], p[b + 1], p[a], p[a + 1], p[a] + dx, p[a + 1] + dz, p[b] + dx, p[b + 1] + dz]);
    poly(p.map((v, k) => v + (k % 2 ? dz : dx)));
  }
  g.filter = 'blur(0.7px)'; g.drawImage(layer, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  return t;
}

// 看板 16 種。言葉は街ごとに変える(stages.js)
function signTexture(words) {
  const cols = ['#b3202a', '#12315f', '#f2efe6', '#0f6b4f', '#e8b51e', '#1b1b1f', '#e06a1b', '#5a2a6e'];
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 512;
  const g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold 88px "Yu Gothic", "Hiragino Sans", "Noto Sans CJK JP", sans-serif';
  words.forEach((w, i) => {
    const x = (i % 4) * 512, y = c.height - 128 - Math.floor(i / 4) * 128, bg = cols[(i * 5) % 8];
    g.fillStyle = bg; g.fillRect(x, y, 512, 128);
    g.fillStyle = bg === '#f2efe6' || bg === '#e8b51e' ? '#1b1b1f' : '#fff';
    g.fillText(w, x + 256, y + 68, 470);
  });
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

// 建物を TILE(m) 四方の区画ごとにまとめた頂点。画面に入る区画だけを描くため
const TILE = 300;
export function cityTiles(buildings) {
  const tiles = new Map();
  const contour = [];
  for (const { h, p } of buildings) {
    const m = p.length / 2;
    let cx = 0, cz = 0;
    for (let k = 0; k < p.length; k += 2) { cx += p[k]; cz += p[k + 1]; }
    cx /= m; cz /= m;
    const key = `${Math.floor(cx / TILE)},${Math.floor(cz / TILE)}`;
    if (!tiles.has(key)) tiles.set(key, { pos: [], info: [], wall: [], lpos: [], linfo: [], lwall: [] });
    const { pos, info, wall, lpos, linfo, lwall } = tiles.get(key);
    const seed = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453) % 1;
    let area = 0;
    for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2) area += p[b] * p[a + 1] - p[a] * p[b + 1];
    const v = (x, y, z, u = 0, len = 0) => { pos.push(x, y, z); info.push(cx, cz, h); wall.push(u, len, seed); };
    const l = (x, y, z) => { lpos.push(x, y, z); linfo.push(cx, cz, h); lwall.push(0, 0, seed); };
    // 壁
    for (let a = 0, b = p.length - 2; a < p.length; b = a, a += 2) {
      const x0 = p[b], z0 = p[b + 1], x1 = p[a], z1 = p[a + 1];
      // u は外から見て左→右に増やす(看板の文字が裏返らないように)
      const len = Math.hypot(x1 - x0, z1 - z0), u0 = area > 0 ? len : 0, u1 = len - u0;
      v(x0, 0, z0, u0, len); v(x1, 0, z1, u1, len); v(x1, h, z1, u1, len);
      v(x0, 0, z0, u0, len); v(x1, h, z1, u1, len); v(x0, h, z0, u0, len);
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

  return [...tiles.values()];
}

// 輪郭線がどの建物でも消える uReal(シェーダーの localReal と lineKeep から)
export const LINES_GONE = (0.55 + 0.6) / 1.6;

export function createCityMeshes(col, stage) {
  const buildMat = (fragmentShader, more) => new THREE.ShaderMaterial({
    uniforms, vertexShader: BUILD_VS, fragmentShader, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, // 輪郭線が面に埋もれないように
    ...more,
  });
  const depthMat = buildMat('void main() { gl_FragColor = vec4(0.0); }', { colorWrite: false });
  const meshMat = buildMat(BUILD_FS, { depthWrite: false });
  const lineMat = new THREE.ShaderMaterial({ uniforms, vertexShader: BUILD_VS, fragmentShader: LINE_FS, defines: { LINES: 1 }, transparent: true });
  // 壁の色は計算が重いので、先に奥行きだけを描き、手前に見える壁だけ色を計算する。
  // 描く順: 建物の奥行き → 敵(0) → 建物の色 → 地面 → 空
  // 起動演出の頂点は本来の高さより下にしか動かないので、区画の外接球で画面の外を省いてよい
  const depth = new THREE.Object3D(), mesh = new THREE.Object3D(), lines = new THREE.Object3D();
  const geometry = (pos, info, wall) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 3));
    g.setAttribute('aWall', new THREE.Float32BufferAttribute(wall, 3));
    return g;
  };
  for (const t of cityTiles(col.buildings)) {
    const geo = geometry(t.pos, t.info, t.wall);
    const d = new THREE.Mesh(geo, depthMat), m = new THREE.Mesh(geo, meshMat);
    d.renderOrder = -1; m.renderOrder = 1;
    depth.add(d); mesh.add(m);
    lines.add(new THREE.LineSegments(geometry(t.lpos, t.linfo, t.lwall), lineMat));
  }

  const { box } = col;
  uniforms.uArea.value.set(box.minX, box.minZ, box.maxX - box.minX, box.maxZ - box.minZ);
  uniforms.uShade.value?.dispose(); uniforms.uSigns.value?.dispose(); // 前の街の絵
  uniforms.uShade.value = shadeTexture(col);
  uniforms.uSigns.value = signTexture(stage.signs);
  stage.walls.forEach((c, i) => uniforms.uWalls.value[i].fromArray(c));
  uniforms.uTower.value.fromArray(stage.tower);
  uniforms.uSignK.value.set(stage.signRows, stage.signGap);
  uniforms.uBrick.value.fromArray(stage.brick ?? [0, 0, 0]); // 先頭の3つだけ使う
  const W = box.maxX - box.minX + 1600, D = box.maxZ - box.minZ + 1600;
  const ggeo = new THREE.PlaneGeometry(W, D);
  ggeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(ggeo, new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uBox: { value: new THREE.Vector4(box.minX, box.maxX, box.minZ, box.maxZ) } },
    vertexShader: GROUND_VS, fragmentShader: GROUND_FS,
  }));
  ground.renderOrder = 2;
  ground.position.set((box.minX + box.maxX) / 2, -0.02, (box.minZ + box.maxZ) / 2);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 24, 16), new THREE.ShaderMaterial({
    uniforms, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = 3;

  return { depth, mesh, lines, ground, sky };
}
