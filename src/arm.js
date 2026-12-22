// 主人公(アンドロイド)の右腕。前腕の先がそのまま銃になっている。
// 街とは別のシーンで、深度を消してから上に重ねて描く(壁にめり込まない)
import * as THREE from 'three';

export const MUZZLE = new THREE.Vector3(0.17, -0.135, -0.95); // カメラから見た銃口

export function createArm(aspect) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, aspect, 0.02, 10);
  const hemi = new THREE.HemisphereLight(0x9fdcff, 0x10181c, 1.2);
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(-1, 2, 1.2);
  scene.add(hemi, key);

  const shell = new THREE.MeshStandardMaterial({ color: 0xd4dbe0, roughness: 0.38, metalness: 0.15 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23292e, roughness: 0.5, metalness: 0.35 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6b757c, roughness: 0.3, metalness: 0.5 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x19e0ff });

  const arm = new THREE.Group();
  const add = (geo, mat, x, y, z, parent = arm) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const tube = (r0, r1, len, seg = 24) => new THREE.CylinderGeometry(r0, r1, len, seg).rotateX(-Math.PI / 2); // r0=前側, r1=手前側
  const ring = (r, t) => new THREE.TorusGeometry(r, t, 8, 28);

  // ひじ側: 蛇腹の関節
  add(tube(0.058, 0.066, 0.34), dark, 0, 0, 0.32);
  for (let i = 0; i < 6; i++) add(ring(0.062, 0.007), steel, 0, 0, 0.2 + i * 0.035);
  // 前腕の外装(白い装甲)と継ぎ目
  add(tube(0.066, 0.086, 0.24), shell, 0, 0, 0.06);
  add(tube(0.074, 0.074, 0.012), dark, 0, 0, -0.06);
  add(tube(0.058, 0.066, 0.1), shell, 0, 0, -0.115);
  add(new THREE.BoxGeometry(0.05, 0.018, 0.2), dark, 0, 0.076, 0.06);
  const gauge = add(new THREE.BoxGeometry(0.018, 0.006, 0.17).translate(0, 0, 0.085), glow, 0, 0.088, -0.025); // 残弾で縮む光
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.012, 0.045, 0.16), dark, s * 0.075, 0, 0.05);
    add(new THREE.BoxGeometry(0.004, 0.01, 0.13), glow, s * 0.083, 0, 0.05);
    for (const z of [-0.02, 0.13]) add(tube(0.007, 0.007, 0.006, 8).rotateY(Math.PI / 2), steel, s * 0.079, 0.032, z);
  }
  // 手首から先: 機関部と3本の銃身。撃つと後退する
  const front = new THREE.Group();
  arm.add(front);
  add(tube(0.05, 0.05, 0.05), dark, 0, 0, -0.185, front);
  add(ring(0.05, 0.006), glow, 0, 0, -0.212, front);
  add(new THREE.BoxGeometry(0.074, 0.082, 0.17), dark, 0, 0, -0.29, front);
  add(new THREE.BoxGeometry(0.05, 0.02, 0.15), shell, 0, 0.05, -0.29, front);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) add(new THREE.BoxGeometry(0.004, 0.05, 0.012), steel, s * 0.039, 0, -0.235 - i * 0.032, front);
  const spin = new THREE.Group();
  front.add(spin);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    add(tube(0.012, 0.012, 0.26, 12), steel, Math.cos(a) * 0.021, Math.sin(a) * 0.021, -0.49, spin);
  }
  for (const z of [-0.44, -0.6]) add(tube(0.039, 0.039, 0.022, 18), dark, 0, 0, z, spin);
  // 手首と機関部をつなぐケーブル
  for (const s of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(s * 0.05, -0.035, -0.08), new THREE.Vector3(s * 0.078, -0.055, -0.17), new THREE.Vector3(s * 0.034, -0.035, -0.27)]);
    add(new THREE.TubeGeometry(curve, 14, 0.007, 6), dark, 0, 0, 0);
  }
  arm.position.set(0.24, -0.2, -0.36);
  arm.rotation.set(0.1, 0.12, 0);
  scene.add(arm);

  const flash = new THREE.Mesh(
    new THREE.PlaneGeometry(0.26, 0.26),
    new THREE.MeshBasicMaterial({ color: 0xffb040, map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  flash.position.copy(MUZZLE);
  flash.visible = false;
  scene.add(flash);

  let spinV = 0, bob = 0;
  return {
    scene, camera, flash,
    // recoil 0..1, reload 0..1(終わりに向けて0へ), ammo 0..1, move=移動中, day=明るさ 0..1
    update(dt, { recoil, reload, ammo, move, firing, day }) {
      spinV += ((firing ? 28 : 0) - spinV) * Math.min(1, dt * 6);
      spin.rotation.z += spinV * dt;
      bob += dt * (move ? 9 : 1.6);
      const r = Math.sin(reload * Math.PI), k = move ? 0.006 : 0.002;
      front.position.z = recoil * 0.035;
      arm.position.set(0.24 + Math.cos(bob) * k, -0.2 - Math.abs(Math.sin(bob)) * k - r * 0.06, -0.36 + recoil * 0.02);
      arm.rotation.set(0.1 + recoil * 0.03 + r * 0.35, 0.12, r * -1.1);
      gauge.scale.z = Math.max(0.02, ammo);
      hemi.intensity = 1.2 + day * 1.4;
      key.intensity = 1.6 + day * 1.2;
    },
  };
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, '#fff'); r.addColorStop(0.25, '#ffd890'); r.addColorStop(1, '#0000');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
