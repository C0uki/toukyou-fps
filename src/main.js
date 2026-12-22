// TOKYO SCAN OPS — 新宿 : ゲーム本体
import * as THREE from 'three';
import { createCollision, createCityMeshes, uniforms } from './city.js';
import { initAudio, sfxShot, sfxEnemyShot, sfxHurt, sfxHit, sfxScan, sfxReload, sfxEmpty } from './audio.js';

// ---------------------------------------------------------------
// 定数
// ---------------------------------------------------------------
const EYE = 1.7; // 目線の高さ
const RADIUS = 0.4; // プレイヤー・敵の当たり半径
const WALK = 6, DASH = 10.5, JUMP = 6.5, GRAVITY = 20;
const MAG = 30, RELOAD = 1.5, FIRE_INTERVAL = 0.1, RANGE = 400, DAMAGE = 34;
const SCAN_CD = 8, SCAN_SPEED = 150, SCAN_MAX = 480, REVEAL = 5;
const INTRO = 7.5; // 起動演出の長さ(秒)。終わったら第1波
const MAX_ENEMIES = 40;

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------
// レンダラーとシーン
// ---------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x01050a);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 3000);
camera.rotation.order = 'YXZ';
scene.add(camera); // 銃モデルをカメラの子にするため
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------
// 街データの読み込み
// ---------------------------------------------------------------
const data = await (await fetch(import.meta.env.BASE_URL + 'shinjuku.json')).json();
const city = createCollision(data);
const { mesh: cityMesh, lines: cityLines, ground } = createCityMeshes(city);
scene.add(ground, cityMesh, cityLines);

// 西口付近で、どの建物の中でもなく壁から2m以上離れた地点を探す
function findSpawn() {
  for (let r = 0; r < 200; r += 2)
    for (let a = 0; a < Math.PI * 2; a += 0.3) {
      const x = -120 + Math.cos(a) * r, z = Math.sin(a) * r;
      if (!city.blocked(x, z, 2)) return { x, z };
    }
  return { x: -120, z: 0 };
}
const SPAWN = findSpawn();
// 開始時は一番見通しのよい方向を向く
SPAWN.yaw = 0;
for (let k = 0, best = -1; k < 16; k++) {
  const yaw = (k * Math.PI) / 8;
  const t = city.segBlock(SPAWN.x, EYE, SPAWN.z, SPAWN.x - Math.sin(yaw) * 400, EYE, SPAWN.z - Math.cos(yaw) * 400);
  if (t > best) { best = t; SPAWN.yaw = yaw; }
}
uniforms.uOrigin.value.set(SPAWN.x, 0, SPAWN.z);

// スポーン地点から歩いて行ける場所(1m格子の塗りつぶし)。囲まれた中庭などに敵を出さないため
// 0=未調査 1=行ける 2=行けない
const RG = 1, RW = Math.ceil((city.box.maxX - city.box.minX) / RG), RH = Math.ceil((city.box.maxZ - city.box.minZ) / RG);
const reach = new Uint8Array(RW * RH);
{
  const q = new Int32Array(RW * RH);
  let qh = 0, qt = 0;
  const s0 = Math.floor((SPAWN.x - city.box.minX) / RG) + Math.floor((SPAWN.z - city.box.minZ) / RG) * RW;
  reach[s0] = 1; q[qt++] = s0;
  const visit = (ix, iz) => {
    if (ix < 0 || iz < 0 || ix >= RW || iz >= RH) return;
    const c = ix + iz * RW;
    if (reach[c]) return;
    if (city.blocked(city.box.minX + (ix + 0.5) * RG, city.box.minZ + (iz + 0.5) * RG, RADIUS)) { reach[c] = 2; return; }
    reach[c] = 1; q[qt++] = c;
  };
  while (qh < qt) {
    const c = q[qh++], ix = c % RW, iz = (c - ix) / RW;
    visit(ix + 1, iz); visit(ix - 1, iz); visit(ix, iz + 1); visit(ix, iz - 1);
  }
}
function reachable(x, z) {
  const ix = Math.floor((x - city.box.minX) / RG), iz = Math.floor((z - city.box.minZ) / RG);
  return ix >= 0 && iz >= 0 && ix < RW && iz < RH && reach[ix + iz * RW] === 1;
}

// ---------------------------------------------------------------
// 銃モデル・マズルフラッシュ(カメラの子。壁にめり込んでも見えるよう深度テストなし)
// ---------------------------------------------------------------
const gun = new THREE.Group();
{
  const g = new THREE.BoxGeometry(0.07, 0.09, 0.55);
  const body = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x000000, depthTest: false }));
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0x00d8ff, depthTest: false }));
  body.renderOrder = 1000; edge.renderOrder = 1001;
  gun.add(body, edge);
  gun.position.set(0.2, -0.17, -0.45);
  gun.visible = false; // 開始画面では隠す
  camera.add(gun);
}
const flash = new THREE.Mesh(
  new THREE.PlaneGeometry(0.28, 0.28),
  new THREE.MeshBasicMaterial({ color: 0xffb040, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false }),
);
flash.position.set(0.2, -0.14, -0.78);
flash.renderOrder = 1002;
flash.visible = false;
camera.add(flash);

// ---------------------------------------------------------------
// 弾道(トレーサー)と火花。決まった数の枠を使い回す
// ---------------------------------------------------------------
const TRACERS = 48;
const trPos = new Float32Array(TRACERS * 6), trCol = new Float32Array(TRACERS * 6);
const trLife = new Float32Array(TRACERS), trRGB = new Float32Array(TRACERS * 3);
let trNext = 0;
const trGeo = new THREE.BufferGeometry();
trGeo.setAttribute('position', new THREE.BufferAttribute(trPos, 3).setUsage(THREE.DynamicDrawUsage));
trGeo.setAttribute('color', new THREE.BufferAttribute(trCol, 3).setUsage(THREE.DynamicDrawUsage));
const tracers = new THREE.LineSegments(trGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
tracers.frustumCulled = false;
scene.add(tracers);

function addTracer(a, b, r, g, bl) {
  const i = trNext; trNext = (trNext + 1) % TRACERS;
  trPos[i * 6] = a.x; trPos[i * 6 + 1] = a.y; trPos[i * 6 + 2] = a.z;
  trPos[i * 6 + 3] = b.x; trPos[i * 6 + 4] = b.y; trPos[i * 6 + 5] = b.z;
  trLife[i] = 1; trRGB[i * 3] = r; trRGB[i * 3 + 1] = g; trRGB[i * 3 + 2] = bl;
}

const SPARKS = 200;
const spPos = new Float32Array(SPARKS * 3), spCol = new Float32Array(SPARKS * 3);
const spVel = new Float32Array(SPARKS * 3), spLife = new Float32Array(SPARKS);
let spNext = 0;
const spGeo = new THREE.BufferGeometry();
spGeo.setAttribute('position', new THREE.BufferAttribute(spPos, 3).setUsage(THREE.DynamicDrawUsage));
spGeo.setAttribute('color', new THREE.BufferAttribute(spCol, 3).setUsage(THREE.DynamicDrawUsage));
const sparks = new THREE.Points(spGeo, new THREE.PointsMaterial({ size: 0.22, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
sparks.frustumCulled = false;
scene.add(sparks);

// 着弾エフェクト。hot=true は熱源(敵)に当たったとき
function impact(p, hot) {
  for (let k = 0; k < 10; k++) {
    const i = spNext; spNext = (spNext + 1) % SPARKS;
    spPos[i * 3] = p.x; spPos[i * 3 + 1] = p.y; spPos[i * 3 + 2] = p.z;
    spVel[i * 3] = (Math.random() - 0.5) * 8;
    spVel[i * 3 + 1] = Math.random() * 6;
    spVel[i * 3 + 2] = (Math.random() - 0.5) * 8;
    spLife[i] = 0.3 + Math.random() * 0.4;
  }
  sparkHot = hot;
}
let sparkHot = false;

function updateFx(dt) {
  for (let i = 0; i < TRACERS; i++) {
    if (trLife[i] <= 0) continue;
    trLife[i] = Math.max(0, trLife[i] - dt * 9);
    const l = trLife[i];
    trCol[i * 6] = trRGB[i * 3] * l * 0.3; trCol[i * 6 + 1] = trRGB[i * 3 + 1] * l * 0.3; trCol[i * 6 + 2] = trRGB[i * 3 + 2] * l * 0.3;
    trCol[i * 6 + 3] = trRGB[i * 3] * l; trCol[i * 6 + 4] = trRGB[i * 3 + 1] * l; trCol[i * 6 + 5] = trRGB[i * 3 + 2] * l;
  }
  trGeo.attributes.position.needsUpdate = true;
  trGeo.attributes.color.needsUpdate = true;
  for (let i = 0; i < SPARKS; i++) {
    if (spLife[i] <= 0) { spCol[i * 3] = spCol[i * 3 + 1] = spCol[i * 3 + 2] = 0; continue; }
    spLife[i] -= dt;
    spVel[i * 3 + 1] -= 15 * dt;
    spPos[i * 3] += spVel[i * 3] * dt; spPos[i * 3 + 1] += spVel[i * 3 + 1] * dt; spPos[i * 3 + 2] += spVel[i * 3 + 2] * dt;
    const l = Math.max(0, spLife[i] * 2);
    spCol[i * 3] = l; spCol[i * 3 + 1] = sparkHot ? l * 0.45 : l * 0.9; spCol[i * 3 + 2] = sparkHot ? 0 : l;
  }
  spGeo.attributes.position.needsUpdate = true;
  spGeo.attributes.color.needsUpdate = true;
}

// ---------------------------------------------------------------
// 敵(熱カメラ色の人型)。最初に MAX_ENEMIES 体ぶん作って使い回す
// ---------------------------------------------------------------
const enemyGeo = {
  legs: new THREE.BoxGeometry(0.5, 0.8, 0.28).translate(0, 0.4, 0),
  body: new THREE.BoxGeometry(0.7, 0.75, 0.38).translate(0, 1.18, 0),
  head: new THREE.SphereGeometry(0.2, 10, 8).translate(0, 1.73, 0),
};
// 熱カメラ風: 頭(高温)が白黄、胴が橙、脚が赤紫
const enemyMat = {
  legs: new THREE.MeshBasicMaterial({ color: 0xb0124a }),
  body: new THREE.MeshBasicMaterial({ color: 0xff6a10 }),
  head: new THREE.MeshBasicMaterial({ color: 0xfff2a0 }),
  hot: new THREE.MeshBasicMaterial({ color: 0xffffff }), // 被弾・発砲の瞬間
  ghost: new THREE.MeshBasicMaterial({ color: 0xffc030, wireframe: true, transparent: true, opacity: 0.7, depthTest: false, depthWrite: false }),
};
const enemies = [];
for (let i = 0; i < MAX_ENEMIES; i++) {
  const group = new THREE.Group();
  const parts = ['legs', 'body', 'head'].map((k) => new THREE.Mesh(enemyGeo[k], enemyMat[k]));
  group.add(...parts);
  // スキャンで見えたときの建物越しマーカー
  const ghost = new THREE.Group();
  for (const k of ['legs', 'body', 'head']) {
    const m = new THREE.Mesh(enemyGeo[k], enemyMat.ghost);
    m.renderOrder = 900;
    ghost.add(m);
  }
  group.add(ghost);
  group.visible = false;
  scene.add(group);
  enemies.push({ active: false, x: 0, z: 0, hp: 0, speed: 0, fireT: 0, reveal: 0, flashT: 0, stuck: 0, sideT: 0, side: 1, best: 0, noProg: 0, group, parts, ghost });
}

// ---------------------------------------------------------------
// ゲーム状態
// ---------------------------------------------------------------
const player = { x: 0, y: 0, z: 0, vy: 0, yaw: 0, pitch: 0, hp: 100, ammo: MAG, reloadT: 0, fireT: 0, recoil: 0, recoilPitch: 0 };
const game = { state: 'title', wave: 0, score: 0, waveT: 0, scanCd: 0, scanR: -1, scanPrev: -1, scanX: 0, scanZ: 0, dmgT: 0, dmgX: 0, dmgZ: 0, hitT: 0, msgT: 0, intro: 0, shooting: false, overT: 0 };
const keys = {};

function resetGame() {
  player.x = SPAWN.x; player.z = SPAWN.z; player.y = 0; player.vy = 0;
  player.yaw = SPAWN.yaw;
  player.pitch = 0; player.hp = 100; player.ammo = MAG; player.reloadT = 0; player.fireT = 0; player.recoil = 0; player.recoilPitch = 0;
  game.wave = 0; game.score = 0; game.scanCd = 0; game.scanR = -1; game.dmgT = 0; game.hitT = 0;
  game.waveT = 1; // 起動演出が終わってから(updateEnemies が動き出してから)1秒後に第1波
  for (const e of enemies) { e.active = false; e.group.visible = false; }
  uniforms.uScanA.value = 0;
}

function showMsg(text) { $('msg').textContent = text; game.msgT = 2.5; }

// ウェーブ開始: 数と強さはウェーブとともに増える
function startWave() {
  game.wave++;
  const n = Math.min(MAX_ENEMIES, 2 + game.wave * 2);
  let made = 0;
  for (const e of enemies) {
    if (made >= n) break;
    if (spawnEnemy(e)) made++;
  }
  showMsg(`第${game.wave}波　熱源 ${made} 体 接近`);
}

// プレイヤーから 60〜200m の、建物の外で歩いて行ける地点に置く。los=true なら視線が通る地点だけ
function placeEnemy(e, los) {
  const ox = e.x, oz = e.z;
  for (let tries = 0; tries < 40; tries++) {
    const a = Math.random() * Math.PI * 2, r = 60 + Math.random() * 140;
    const x = player.x + Math.cos(a) * r, z = player.z + Math.sin(a) * r;
    if (city.blocked(x, z, 1) || !reachable(x, z)) continue;
    e.x = x; e.z = z;
    if (los && !lineOfSight(e)) continue;
    e.stuck = 0; e.sideT = 0; e.best = r; e.noProg = 0;
    e.group.position.set(x, 0, z);
    return true;
  }
  e.x = ox; e.z = oz; // 見つからなければ元の位置のまま
  return false;
}

function spawnEnemy(e) {
  if (!placeEnemy(e, false)) return false;
  e.active = true;
  e.hp = 60 + game.wave * 15;
  e.speed = Math.min(6.5, 2.6 + game.wave * 0.35);
  e.fireT = 1 + Math.random() * 2;
  e.reveal = 0; e.flashT = 0;
  e.group.visible = true;
  return true;
}

// ---------------------------------------------------------------
// 入力
// ---------------------------------------------------------------
const canvas = renderer.domElement;
// ロックが取れなかったら一時停止画面(クリックで再開)を出す
function showPause() {
  if (game.state !== 'playing') return;
  game.state = 'paused'; game.shooting = false;
  $('pause').classList.remove('hidden');
}
function lock() { canvas.requestPointerLock()?.catch?.(showPause); }
document.addEventListener('pointerlockerror', showPause);

// ウィンドウを離れたら押しっぱなし扱いを解く
addEventListener('blur', () => { for (const k in keys) keys[k] = false; game.shooting = false; });

addEventListener('keydown', (ev) => {
  keys[ev.code] = true;
  if (game.state !== 'playing') return;
  if (ev.code === 'KeyR') startReload();
  if (ev.code === 'KeyQ') startScan();
  if (ev.code === 'Space') ev.preventDefault();
});
addEventListener('keyup', (ev) => { keys[ev.code] = false; });
addEventListener('mousemove', (ev) => {
  if (game.state !== 'playing' || document.pointerLockElement !== canvas) return;
  player.yaw -= ev.movementX * 0.0022;
  player.pitch = Math.max(-1.5, Math.min(1.5, player.pitch - ev.movementY * 0.0022));
});
addEventListener('mousedown', (ev) => {
  if (ev.button !== 0 || game.state !== 'playing') return;
  if (document.pointerLockElement !== canvas) { lock(); return; } // ロックが外れていたら射撃より先に取り直す
  game.shooting = true;
});
addEventListener('mouseup', (ev) => { if (ev.button === 0) game.shooting = false; });

// ここに来た時点でデータ読込は済んでいる
$('titlehint').textContent = 'クリックで作戦開始';
$('title').addEventListener('click', () => {
  initAudio();
  game.intro = 0;
  resetGame();
  $('title').classList.add('hidden');
  gun.visible = true;
  game.state = 'playing';
  lock();
});
$('pause').addEventListener('click', () => { initAudio(); lock(); });
$('over').addEventListener('click', () => {
  if (performance.now() < game.overT) return; // 撃ち合いの連打で結果画面がすぐ消えないように
  resetGame();
  $('over').classList.add('hidden');
  game.state = 'playing';
  lock();
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (!locked && game.state === 'playing') { game.state = 'paused'; game.shooting = false; $('pause').classList.remove('hidden'); }
  if (locked && game.state === 'paused') { game.state = 'playing'; $('pause').classList.add('hidden'); }
});

// ---------------------------------------------------------------
// 行動
// ---------------------------------------------------------------
function startReload() {
  if (player.reloadT > 0 || player.ammo === MAG) return;
  player.reloadT = RELOAD;
  sfxReload();
}

function startScan() {
  if (game.scanCd > 0) return;
  game.scanCd = SCAN_CD;
  game.scanR = 0; game.scanPrev = 0;
  game.scanX = player.x; game.scanZ = player.z;
  uniforms.uScanO.value.set(player.x, 0, player.z);
  sfxScan();
}

// レイと球の交差距離(当たらなければ Infinity)
function raySphere(o, d, cx, cy, cz, r) {
  const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const h = b * b - c;
  if (h < 0) return Infinity;
  const t = -b - Math.sqrt(h);
  return t > 0 ? t : Infinity;
}

const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _m = new THREE.Vector3();

// 画面中央からヒットスキャン
function shoot() {
  player.ammo--;
  player.fireT = FIRE_INTERVAL;
  player.recoil = 1;
  player.recoilPitch += 0.012; // 反動は別に積み、時間で戻す
  player.yaw += (Math.random() - 0.5) * 0.006;
  flash.visible = true; flash.rotation.z = Math.random() * 6.28; flashT = 0.05;
  sfxShot();

  camera.getWorldPosition(_o);
  camera.getWorldDirection(_d);
  // 移動中・ジャンプ中は少しぶれる
  const spread = (keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD ? 0.012 : 0.003) + (player.y > 0 ? 0.03 : 0);
  _d.x += (Math.random() - 0.5) * spread; _d.y += (Math.random() - 0.5) * spread; _d.z += (Math.random() - 0.5) * spread;
  _d.normalize();

  // 建物(2D線分×ポリゴン+高さ)、地面、敵のうち一番近いもの
  let tHit = city.segBlock(_o.x, _o.y, _o.z, _o.x + _d.x * RANGE, _o.y + _d.y * RANGE, _o.z + _d.z * RANGE) * RANGE;
  if (_d.y < 0) tHit = Math.min(tHit, -_o.y / _d.y);
  let target = null, head = false;
  for (const e of enemies) {
    if (!e.active) continue;
    const tb = Math.min(raySphere(_o, _d, e.x, 0.55, e.z, 0.4), raySphere(_o, _d, e.x, 1.15, e.z, 0.45));
    const th = raySphere(_o, _d, e.x, 1.73, e.z, 0.24);
    const t = Math.min(tb, th);
    if (t < tHit) { tHit = t; target = e; head = th <= tb; }
  }

  camera.localToWorld(_m.set(0.2, -0.14, -0.78));
  const len = Math.min(tHit, RANGE);
  _p.copy(_o).addScaledVector(_d, len);
  addTracer(_m, _p, 0.4, 1, 1);
  if (tHit <= RANGE) impact(_p, !!target);

  if (target) {
    target.hp -= head ? DAMAGE * 2.2 : DAMAGE;
    target.flashT = 0.08;
    game.hitT = 0.15;
    if (target.hp <= 0) {
      target.active = false;
      target.group.visible = false;
      game.score += (head ? 150 : 100) * game.wave;
      sfxHit(true);
    } else sfxHit(false);
  }
}
let flashT = 0;

// 敵 → プレイヤーの視線が建物に遮られていないか
function lineOfSight(e) {
  return city.segBlock(e.x, 1.5, e.z, player.x, player.y + EYE - 0.1, player.z) > 1;
}

// ---------------------------------------------------------------
// 更新
// ---------------------------------------------------------------
const tmp = { x: 0, z: 0 };

function updatePlayer(dt) {
  // 移動
  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  let mx = -sin * f + cos * s, mz = -cos * f - sin * s;
  const ml = Math.hypot(mx, mz);
  if (ml > 0) {
    const sp = (keys.ShiftLeft || keys.ShiftRight ? DASH : WALK) * dt / ml;
    tmp.x = player.x + mx * sp; tmp.z = player.z + mz * sp;
    city.collide(tmp, RADIUS);
    player.x = tmp.x; player.z = tmp.z;
  }
  // ジャンプと重力(地面は y=0 だけ。屋上には乗らない)
  if (keys.Space && player.y <= 0) player.vy = JUMP;
  player.vy -= GRAVITY * dt;
  player.y = Math.max(0, player.y + player.vy * dt);
  if (player.y === 0) player.vy = Math.max(0, player.vy);

  // 射撃の前にカメラを今フレームの位置へ(レイはカメラ行列から作る)
  camera.position.set(player.x, player.y + EYE, player.z);
  camera.rotation.set(player.pitch + player.recoilPitch, player.yaw, 0);
  camera.updateMatrixWorld();

  // 射撃とリロード
  player.fireT -= dt;
  if (player.reloadT > 0) {
    player.reloadT -= dt;
    if (player.reloadT <= 0) player.ammo = MAG;
  } else if (game.shooting && player.fireT <= 0) {
    if (player.ammo > 0) shoot();
    else { sfxEmpty(); player.fireT = 0.3; startReload(); }
  }
  player.recoil = Math.max(0, player.recoil - dt * 12);
  player.recoilPitch -= player.recoilPitch * Math.min(1, dt * 6);

  camera.rotation.x = player.pitch + player.recoilPitch; // 反動を反映
  gun.position.z = -0.45 + player.recoil * 0.05;
  gun.rotation.x = player.recoil * 0.08 + (player.reloadT > 0 ? -0.6 * Math.sin((player.reloadT / RELOAD) * Math.PI) : 0);
  flashT -= dt;
  flash.visible = flashT > 0;
}

function updateEnemies(dt) {
  const fireInterval = Math.max(0.7, 2.0 - game.wave * 0.12);
  const dmg = 5 + game.wave;
  for (const e of enemies) {
    if (!e.active) continue;
    const dx = player.x - e.x, dz = player.z - e.z;
    const dist = Math.hypot(dx, dz);

    // プレイヤーへ寄る。建物に引っかかったら横へ逃げる
    if (dist > 10) {
      let ux = dx / dist, uz = dz / dist;
      if (e.sideT > 0) { e.sideT -= dt; const t = ux; ux = -uz * e.side; uz = t * e.side; }
      const step = e.speed * dt;
      tmp.x = e.x + ux * step; tmp.z = e.z + uz * step;
      city.collide(tmp, RADIUS);
      const moved = Math.hypot(tmp.x - e.x, tmp.z - e.z);
      e.x = tmp.x; e.z = tmp.z;
      if (moved < step * 0.35) e.stuck += dt; else e.stuck = Math.max(0, e.stuck - dt);
      if (e.stuck > 0.4) { e.stuck = 0; e.sideT = 1 + Math.random() * 2; e.side = Math.random() < 0.5 ? 1 : -1; }
      // 8秒たっても近づけていなければ、視線の通る別の地点へ出し直す
      // ponytail: 経路探索の代わりの出し直し。不自然に見えるなら粗いグリッドの BFS にする
      if (dist < e.best - 2) { e.best = dist; e.noProg = 0; } else e.noProg += dt;
      if (e.noProg > 8 && !placeEnemy(e, true)) e.noProg = 0;
    } else { e.best = dist; e.noProg = 0; }
    // 敵同士で重ならないように押し合う。押したあとも壁の外へ戻す
    for (const o of enemies) {
      if (o === e || !o.active) continue;
      const ox = e.x - o.x, oz = e.z - o.z, d2 = ox * ox + oz * oz;
      if (d2 > 0.0001 && d2 < 1.2) { const d = Math.sqrt(d2), k = (1.1 - d) * 0.5 / d; e.x += ox * k; e.z += oz * k; }
    }
    tmp.x = e.x; tmp.z = e.z;
    city.collide(tmp, RADIUS);
    e.x = tmp.x; e.z = tmp.z;
    e.group.position.set(e.x, 0, e.z);
    e.group.rotation.y = Math.atan2(dx, dz);

    // 視線が通るときだけ撃つ。命中率は距離で落ちる
    e.fireT -= dt;
    if (e.fireT <= 0) {
      e.fireT = fireInterval * (0.7 + Math.random() * 0.6);
      if (dist < 180 && lineOfSight(e)) {
        e.flashT = 0.06;
        sfxEnemyShot(dist);
        const hitP = Math.min(0.85, Math.max(0.06, Math.min(0.85, 0.9 - dist / 150)) * Math.min(1.3, 0.85 + game.wave * 0.05));
        const hit = Math.random() < hitP;
        _m.set(e.x, 1.45, e.z);
        _p.set(player.x + (hit ? 0 : (Math.random() - 0.5) * 4), player.y + EYE - 0.3 + (hit ? 0 : Math.random() * 2), player.z + (hit ? 0 : (Math.random() - 0.5) * 4));
        addTracer(_m, _p, 1, 0.35, 0.05);
        if (hit) damagePlayer(dmg, e);
      }
    }

    // 被弾・発砲の瞬間は白く光る
    e.flashT -= dt;
    const hot = e.flashT > 0;
    e.parts[0].material = hot ? enemyMat.hot : enemyMat.legs;
    e.parts[1].material = hot ? enemyMat.hot : enemyMat.body;
    e.parts[2].material = hot ? enemyMat.hot : enemyMat.head;

    // スキャンの帯が通過したら一定時間建物越しに見える(敵の胴の高さ1mで距離式を評価)
    if (game.scanR >= 0) {
      const sd = Math.hypot(e.x - game.scanX, e.z - game.scanZ) + 1.0 * 2.5;
      if (sd > game.scanPrev && sd <= game.scanR) e.reveal = REVEAL;
    }
    e.reveal -= dt;
    e.ghost.visible = e.reveal > 0;
  }

  // 全滅したら次の波
  let alive = 0;
  for (const e of enemies) if (e.active) alive++;
  if (alive === 0) {
    if (game.waveT <= 0) { game.waveT = 3; showMsg(`第${game.wave}波 制圧`); }
    game.waveT -= dt;
    if (game.waveT <= 0) startWave();
  }
}

function damagePlayer(dmg, e) {
  if (game.state !== 'playing') return; // 同じフレームで死んだあとの被弾は無視
  player.hp -= dmg;
  game.dmgT = 1.2; game.dmgX = e.x; game.dmgZ = e.z;
  sfxHurt();
  if (player.hp <= 0) {
    player.hp = 0;
    game.state = 'dead';
    game.shooting = false;
    $('overscore').textContent = game.score;
    $('overwave').textContent = game.wave;
    $('over').classList.remove('hidden');
    game.overT = performance.now() + 1000;
    document.exitPointerLock();
  }
}

function updateScan(dt) {
  game.scanCd = Math.max(0, game.scanCd - dt);
  if (game.scanR < 0) return;
  // SCAN_MAX で1フレーム止めてから終える(最後の区間も敵の判定を通すため)
  if (game.scanR >= SCAN_MAX) { game.scanR = -1; uniforms.uScanA.value = 0; return; }
  game.scanPrev = game.scanR;
  game.scanR = Math.min(SCAN_MAX, game.scanR + SCAN_SPEED * dt);
  uniforms.uScanR.value = game.scanR;
  uniforms.uScanA.value = 1 - THREE.MathUtils.smoothstep(game.scanR, SCAN_MAX * 0.6, SCAN_MAX);
}

// ---------------------------------------------------------------
// HUD とミニマップ
// ---------------------------------------------------------------
const MS = 0.5; // ミニマップ 1m あたりのピクセル
const mini = $('mini').getContext('2d');
const mapImg = document.createElement('canvas'); // 建物の上面図は最初に1回だけ描く
{
  const { box } = city;
  mapImg.width = (box.maxX - box.minX) * MS;
  mapImg.height = (box.maxZ - box.minZ) * MS;
  const c = mapImg.getContext('2d');
  c.fillStyle = '#00141a';
  c.fillRect(0, 0, mapImg.width, mapImg.height);
  c.fillStyle = '#04323c';
  c.strokeStyle = '#00c8ff';
  c.lineWidth = 0.6;
  for (const { p } of city.buildings) {
    c.beginPath();
    for (let k = 0; k < p.length; k += 2) c.lineTo((p[k] - box.minX) * MS, (p[k + 1] - box.minZ) * MS);
    c.closePath();
    c.fill();
    c.stroke();
  }
}

function drawMinimap() {
  const W = 220, H = 220, { box } = city;
  mini.fillStyle = '#00080c';
  mini.fillRect(0, 0, W, H);
  // 自分が中心、北が上
  mini.drawImage(mapImg, W / 2 - (player.x - box.minX) * MS, H / 2 - (player.z - box.minZ) * MS);
  const toX = (x) => W / 2 + (x - player.x) * MS, toY = (z) => H / 2 + (z - player.z) * MS;
  // スキャンの輪(地面での水平半径)
  if (game.scanR >= 0) {
    mini.strokeStyle = `rgba(255,190,60,${uniforms.uScanA.value})`;
    mini.lineWidth = 2;
    mini.beginPath();
    mini.arc(toX(game.scanX), toY(game.scanZ), game.scanR * MS, 0, Math.PI * 2);
    mini.stroke();
  }
  // スキャンで見えた敵
  mini.fillStyle = '#ff5020';
  for (const e of enemies) {
    if (!e.active || e.reveal <= 0) continue;
    mini.fillRect(toX(e.x) - 3, toY(e.z) - 3, 6, 6);
  }
  // 自分と向き
  mini.save();
  mini.translate(W / 2, H / 2);
  mini.rotate(-player.yaw);
  mini.fillStyle = '#ffffff';
  mini.beginPath();
  mini.moveTo(0, -8); mini.lineTo(5, 6); mini.lineTo(0, 3); mini.lineTo(-5, 6);
  mini.closePath();
  mini.fill();
  mini.restore();
}

const hud = {
  hp: $('hp'), hpbar: $('hpbar').firstElementChild, wave: $('wave'), score: $('score'), scan: $('scan'), scanbar: $('scanbar').firstElementChild,
  mag: $('mag'), ammostate: $('ammostate'), hitmark: $('hitmark'), dmgdir: $('dmgdir'), vignette: $('vignette'), msg: $('msg'),
};
let last = {}; // 変わったときだけ DOM を書き換える
function setText(el, key, v) { if (last[key] !== v) { last[key] = v; el.textContent = v; } }
function setStyle(el, prop, key, v) { if (last[key] !== v) { last[key] = v; el.style[prop] = v; } }

function updateHud(dt) {
  setText(hud.hp, 'hp', String(Math.ceil(player.hp)));
  setStyle(hud.hpbar, 'width', 'hpw', player.hp + '%');
  setText(hud.wave, 'wave', game.wave ? String(game.wave) : '待機');
  setText(hud.score, 'score', String(game.score));
  setText(hud.scan, 'scan', game.scanCd > 0 ? `再充填 ${game.scanCd.toFixed(1)}秒` : '準備完了');
  setStyle(hud.scanbar, 'width', 'scw', Math.round((1 - game.scanCd / SCAN_CD) * 100) + '%');
  setText(hud.mag, 'mag', String(player.ammo));
  setText(hud.ammostate, 'as', player.reloadT > 0 ? 'リロード中…' : player.ammo === 0 ? '弾切れ [R]' : '弾薬');

  game.hitT -= dt;
  setStyle(hud.hitmark, 'opacity', 'hit', game.hitT > 0 ? 1 : 0);
  // 被弾方向: 撃ってきた位置を自分の向きに対する角度で示す
  game.dmgT -= dt;
  if (game.dmgT > 0) {
    const dx = game.dmgX - player.x, dz = game.dmgZ - player.z;
    const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const fwd = -dx * sin - dz * cos, right = dx * cos - dz * sin;
    hud.dmgdir.style.transform = `rotate(${Math.atan2(right, fwd)}rad)`;
  }
  setStyle(hud.dmgdir, 'opacity', 'dd', Math.max(0, Math.min(1, game.dmgT)));
  setStyle(hud.vignette, 'opacity', 'vg', Math.max(0, Math.min(0.8, game.dmgT * 0.6)) + (player.hp < 30 ? 0.25 : 0));
  game.msgT -= dt;
  setStyle(hud.msg, 'opacity', 'msg', Math.max(0, Math.min(1, game.msgT)));
  drawMinimap();
}

// ---------------------------------------------------------------
// メインループ
// ---------------------------------------------------------------
let prev = performance.now();
let titleT = 0;
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - prev) / 1000);
  prev = now;

  if (game.state === 'title') {
    // 開始画面の背景: 街の上空をゆっくり回る
    titleT += dt;
    uniforms.uIntro.value = 20;
    camera.position.set(SPAWN.x + Math.cos(titleT * 0.05) * 600, 260, SPAWN.z + Math.sin(titleT * 0.05) * 600);
    camera.lookAt(SPAWN.x, 0, SPAWN.z);
  } else if (game.state === 'playing') {
    game.intro += dt;
    uniforms.uIntro.value = game.intro;
    updatePlayer(dt);
    if (game.intro > INTRO) updateEnemies(dt);
    updateScan(dt);
    updateFx(dt);
    updateHud(dt);
  }
  renderer.render(scene, camera);
});
