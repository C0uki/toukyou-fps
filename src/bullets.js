// 飛んでいく弾。光る粒(Points)と短い尾(LineSegments)を、それぞれ1回の描画でまとめて出す
import * as THREE from 'three';

const MAX = 600;

export function createBullets(scene) {
  const list = Array.from({ length: MAX }, () => ({ on: false }));
  let next = 0;
  const attr = (n, k) => new THREE.BufferAttribute(new Float32Array(n * k), k).setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.BufferGeometry(), tgeo = new THREE.BufferGeometry();
  const pos = attr(MAX, 3), col = attr(MAX, 3), size = attr(MAX, 1), tpos = attr(MAX * 2, 3), tcol = attr(MAX * 2, 4);
  geo.setAttribute('position', pos); geo.setAttribute('aCol', col); geo.setAttribute('aSize', size);
  tgeo.setAttribute('position', tpos); tgeo.setAttribute('color', tcol);
  const uH = { value: 800 };
  const dots = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { uH }, transparent: true, depthWrite: false,
    vertexShader: `attribute vec3 aCol; attribute float aSize; uniform float uH; varying vec3 vC;
      void main() { vC = aCol; vec4 m = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * m;
        gl_PointSize = clamp(aSize * uH * projectionMatrix[1][1] / max(-m.z, 0.1), 5.0, 160.0); }`,
    // 白い芯・色の輪・外側のにじみ。明るい昼でも沈まないよう加算ではなく重ね塗り
    fragmentShader: `varying vec3 vC;
      void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
        float body = 1.0 - smoothstep(0.48, 0.56, d);
        gl_FragColor = vec4(mix(vC, vec3(1.0), 1.0 - smoothstep(0.12, 0.4, d)), max(body, (1.0 - d) * 0.55)); }`,
  }));
  const trails = new THREE.LineSegments(tgeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
  dots.frustumCulled = trails.frustumCulled = false;
  scene.add(trails, dots);

  return {
    list,
    // from から dir(長さ1) へ。max=壁や射程で止まる距離。muzzle は見た目だけの出発点(遠ざかるほど本当の道筋に寄る)
    fire(from, dir, o, muzzle = from) {
      const b = list[next]; next = (next + 1) % MAX;
      Object.assign(b, o);
      b.on = true; b.x = from.x; b.y = from.y; b.z = from.z; b.dx = dir.x; b.dy = dir.y; b.dz = dir.z; b.dist = 0;
      b.ox = muzzle.x - from.x; b.oy = muzzle.y - from.y; b.oz = muzzle.z - from.z;
      return b;
    },
    clear() { for (const b of list) b.on = false; },
    draw(height) {
      uH.value = height;
      let n = 0;
      for (const b of list) {
        if (!b.on) continue;
        const f = Math.max(0, 1 - b.dist / 25), t = Math.min(b.trail, b.dist), g = Math.max(0, 1 - (b.dist - t) / 25);
        pos.setXYZ(n, b.x + b.ox * f, b.y + b.oy * f, b.z + b.oz * f);
        col.setXYZ(n, ...b.color);
        size.setX(n, b.size);
        tpos.setXYZ(n * 2, b.x + b.ox * f, b.y + b.oy * f, b.z + b.oz * f);
        tpos.setXYZ(n * 2 + 1, b.x - b.dx * t + b.ox * g, b.y - b.dy * t + b.oy * g, b.z - b.dz * t + b.oz * g);
        tcol.setXYZW(n * 2, ...b.color, 0.85); tcol.setXYZW(n * 2 + 1, ...b.color, 0);
        n++;
      }
      geo.setDrawRange(0, n); tgeo.setDrawRange(0, n * 2);
      for (const a of [pos, col, size, tpos, tcol]) a.needsUpdate = true;
    },
  };
}
