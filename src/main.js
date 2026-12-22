// TOKYO SCAN OPS — 新宿 : ゲーム本体
import * as THREE from 'three';
import { createCollision, createCityMeshes, uniforms } from './city.js';
import { createAlien } from './aliens.js';
import { STORY, ENDLESS_STORY } from './story.js';
import { createArm, MUZZLE } from './arm.js';
import { FINAL_WAVE, PARTS, SKILLS, newLevels, cost, playerStats, enemyStats, realism, TYPES, roster } from './progress.js';
import { initAudio, sfxShot, sfxEnemyShot, sfxHurt, sfxHit, sfxScan, sfxReload, sfxEmpty, sfxCry, sfxBlast, sfxRadio } from './audio.js';

// ---------------------------------------------------------------
// 定数
// ---------------------------------------------------------------
const EYE = 1.7; // 目線の高さ
const RADIUS = 0.4; // プレイヤー・敵の当たり半径
const WALK = 6, DASH = 10.5, JUMP = 6.5, GRAVITY = 20;
const RANGE = 400;
const SCAN_SPEED = 150, SCAN_MAX = 480;
const WAVE_HEAL = 0.25; // 波を制圧したときの回復量(最大耐久に対する割合)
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
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 3000);
camera.rotation.order = 'YXZ';
const arm = createArm(camera.aspect);
renderer.autoClear = false; // 街 → 腕の順に2回描く
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  arm.camera.aspect = camera.aspect;
  arm.camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------
// 街データの読み込み
// ---------------------------------------------------------------
const data = await (await fetch(import.meta.env.BASE_URL + 'shinjuku.json')).json();
const city = createCollision(data);
const { mesh: cityMesh, lines: cityLines, ground, sky } = createCityMeshes(city);
scene.add(sky, ground, cityMesh, cityLines);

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
// 敵(地球外生命体タナトス)。最初に MAX_ENEMIES 体ぶん作り、種類を切り替えて使い回す
// ---------------------------------------------------------------
const enemies = [];
for (let i = 0; i < MAX_ENEMIES; i++) {
  const view = createAlien();
  scene.add(view.group);
  enemies.push({ active: false, dying: 0, type: 'walker', t: TYPES.walker, x: 0, y: 0, z: 0, rot: 0, hp: 0, maxHp: 1, speed: 0, fireT: 0, reveal: 0, flashT: 0, stuck: 0, sideT: 0, side: 1, best: 0, noProg: 0, view, group: view.group, ghost: view.ghost });
}

// ---------------------------------------------------------------
// ゲーム状態
// ---------------------------------------------------------------
const player = { x: 0, y: 0, z: 0, vy: 0, yaw: 0, pitch: 0, hp: 100, ammo: 30, reloadT: 0, fireT: 0, recoil: 0, recoilPitch: 0 };
const game = { state: 'title', wave: 0, score: 0, waveT: 0, scanCd: 0, scanR: -1, scanPrev: -1, scanX: 0, scanZ: 0, dmgT: 0, dmgX: 0, dmgZ: 0, hitT: 0, msgT: 0, intro: 0, shooting: false, overT: 0, storyT: 0, endless: false, points: 0 };
const keys = {};
let levels = newLevels(), st = playerStats(levels); // スキルの段階と、それを反映した今の性能

// 第100波クリアの記録(エンドレス解放)。保存できない環境では、開いている間だけ有効
let cleared = false;
try { cleared = localStorage.getItem('tso.cleared') === '1'; } catch { /* 保存不可 */ }

function resetGame() {
  levels = newLevels(); st = playerStats(levels); game.points = 0;
  player.x = SPAWN.x; player.z = SPAWN.z; player.y = 0; player.vy = 0;
  player.yaw = SPAWN.yaw;
  player.pitch = 0; player.hp = st.maxHp; player.ammo = st.mag; player.reloadT = 0; player.fireT = 0; player.recoil = 0; player.recoilPitch = 0;
  game.wave = 0; game.score = 0; game.scanCd = 0; game.scanR = -1; game.dmgT = 0; game.hitT = 0;
  game.waveT = 1; // 起動演出が終わってから(updateEnemies が動き出してから)1秒後に第1波
  for (const e of enemies) { e.active = false; e.dying = 0; e.group.visible = false; }
  story.length = 0; game.storyT = 0; seen.clear(); boss = null;
  uniforms.uScanA.value = 0;
}

// 通信(物語)は字幕として順番に流す
const story = [];
const seen = new Set(); // もう紹介した敵の種類
let boss = null;
function say(text) { story.push(text); }
function updateStory(dt) {
  game.storyT -= dt;
  if (game.storyT > 0 || !story.length) return;
  const t = story.shift();
  $('story').textContent = t;
  game.storyT = 3.5 + t.length * 0.09;
  sfxRadio();
}

function showMsg(text) { $('msg').textContent = text; game.msgT = 2.5; }

// ウェーブ開始: 数と強さはウェーブとともに増える
function startWave() {
  game.wave++;
  let made = 0;
  const list = roster(game.wave);
  boss = null;
  for (const e of enemies) {
    if (made >= list.length) break;
    if (e.active || !spawnEnemy(e, list[made])) continue;
    if (e.t.boss) boss = e;
    made++;
  }
  showMsg(`${!game.endless && game.wave === FINAL_WAVE ? '最終波' : `第${game.wave}波`}　${game.wave < 10 && !game.endless ? '熱源' : 'タナトス'} ${made} 体 接近`);
  const line = (game.endless ? ENDLESS_STORY : STORY)[game.wave];
  if (line) say(line);
  for (const k of new Set(list)) {
    if (seen.has(k)) continue;
    seen.add(k);
    if (game.wave > 1) say(`解析: 新種「${TYPES[k].name}」— ${TYPES[k].note}`);
  }
}

// プレイヤーから 60〜200m の、建物の外で歩いて行ける地点に置く。los=true なら視線が通る地点だけ
function placeEnemy(e, los) {
  const ox = e.x, oz = e.z;
  for (let tries = 0; tries < 40; tries++) {
    const a = Math.random() * Math.PI * 2, r = 60 + Math.random() * 140;
    const x = player.x + Math.cos(a) * r, z = player.z + Math.sin(a) * r;
    if (city.blocked(x, z, e.t.rad + 0.6) || !reachable(x, z)) continue;
    e.x = x; e.z = z;
    if (los && !lineOfSight(e)) continue;
    e.stuck = 0; e.sideT = 0; e.best = r; e.noProg = 0;
    e.group.position.set(x, e.y, z);
    return true;
  }
  e.x = ox; e.z = oz; // 見つからなければ元の位置のまま
  return false;
}

function spawnEnemy(e, type) {
  e.type = type; e.t = TYPES[type]; e.y = e.t.fly ?? 0;
  if (!placeEnemy(e, false)) return false;
  const es = enemyStats(game.wave);
  e.active = true; e.dying = 0;
  e.hp = e.maxHp = es.hp * e.t.hp;
  e.speed = Math.min(9.5, es.speed * e.t.speed); // プレイヤーのダッシュ(10.5)では必ず振り切れる
  e.fireT = 1 + Math.random() * 2;
  e.reveal = 0; e.flashT = 0;
  e.view.set(type);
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
  if (ev.code === 'KeyE' && !ev.repeat && (game.state === 'playing' || game.state === 'skill')) { toggleSkills(); return; }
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

function start(endless) {
  initAudio();
  game.endless = endless;
  game.intro = 0;
  resetGame();
  real = realism(1, endless);
  document.body.classList.remove('attitle');
  for (const id of ['title', 'over', 'clear']) $(id).classList.add('hidden');
  game.state = 'playing';
  lock();
}
function toTitle() {
  resetGame();
  for (const id of ['over', 'clear']) $(id).classList.add('hidden');
  $('endless').disabled = !cleared;
  $('endless').textContent = cleared ? 'エンドレス' : `エンドレス(第${FINAL_WAVE}波クリアで解放)`;
  $('title').classList.remove('hidden');
  document.body.classList.add('attitle');
  game.state = 'title';
}
// ここに来た時点でデータ読込は済んでいる
$('titlehint').classList.add('hidden');
$('modes').classList.remove('hidden');
$('normal').addEventListener('click', () => start(false));
$('endless').addEventListener('click', () => start(true));
$('pause').addEventListener('click', () => { initAudio(); lock(); });
// 撃ち合いの連打で結果画面がすぐ消えないように、出てから1秒は受け付けない
const guarded = (fn) => () => { if (performance.now() >= game.overT) fn(); };
$('retry').addEventListener('click', guarded(() => start(game.endless)));
$('overtitle').addEventListener('click', guarded(toTitle));
$('goendless').addEventListener('click', guarded(() => start(true)));
$('cleartitle').addEventListener('click', guarded(toTitle));

// ---------------------------------------------------------------
// スキルパネル(E)。開いている間はゲームが止まる
// ---------------------------------------------------------------
const skillEls = {};
for (const part in PARTS) {
  const box = document.createElement('section');
  box.dataset.part = part;
  box.innerHTML = `<h3>${PARTS[part]}</h3>`;
  for (const k of SKILLS.filter((v) => v.part === part)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<span class="nm">${k.name}</span><span class="fx"></span><span class="pips">${'<i></i>'.repeat(k.max)}</span><span class="cost"></span>`;
    b.addEventListener('click', () => upgrade(k));
    skillEls[k.id] = b;
    box.append(b);
  }
  $(part === 'head' || part === 'arm' ? 'skl' : 'skr').append(box);
}
function upgrade(k) {
  const lv = levels[k.id];
  if (lv >= k.max || game.points < cost(lv)) return;
  game.points -= cost(lv);
  levels[k.id]++;
  const before = st.maxHp;
  st = playerStats(levels);
  player.hp += st.maxHp - before; // 増えた耐久はそのまま使える
  sfxReload();
  drawSkills();
}
function drawSkills() {
  $('skpoints').textContent = game.points;
  for (const k of SKILLS) {
    const lv = levels[k.id], b = skillEls[k.id], full = lv >= k.max;
    b.querySelector('.fx').textContent = full ? k.fx(lv) : `${k.fx(lv)} → ${k.fx(lv + 1)}`;
    b.querySelector('.cost').textContent = full ? '最大' : `${cost(lv)} pt`;
    b.querySelectorAll('.pips i').forEach((p, i) => p.classList.toggle('on', i < lv));
    b.classList.toggle('full', full);
    // disabled にするとフォーカスが外れるので aria で示す
    b.setAttribute('aria-disabled', full || game.points < cost(lv));
  }
  for (const g of document.querySelectorAll('#droid [data-part]'))
    g.classList.toggle('on', SKILLS.some((k) => k.part === g.dataset.part && levels[k.id] > 0));
}
function toggleSkills() {
  if (game.state === 'playing') {
    game.state = 'skill'; game.shooting = false;
    for (const k in keys) keys[k] = false;
    drawSkills();
    $('skills').classList.remove('hidden');
    document.exitPointerLock();
  } else {
    $('skills').classList.add('hidden');
    game.state = 'playing';
    lock();
  }
}
$('skclose').addEventListener('click', toggleSkills);

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (!locked && game.state === 'playing') { game.state = 'paused'; game.shooting = false; $('pause').classList.remove('hidden'); }
  if (locked && game.state === 'paused') { game.state = 'playing'; $('pause').classList.add('hidden'); }
});

// ---------------------------------------------------------------
// 行動
// ---------------------------------------------------------------
function startReload() {
  if (player.reloadT > 0 || player.ammo >= st.mag) return;
  player.reloadT = st.reload;
  sfxReload();
}

function startScan() {
  if (game.scanCd > 0) return;
  game.scanCd = st.scanCd;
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
  player.fireT = st.fireInterval;
  player.recoil = 1;
  player.recoilPitch += 0.012; // 反動は別に積み、時間で戻す
  player.yaw += (Math.random() - 0.5) * 0.006;
  arm.flash.visible = true; arm.flash.rotation.z = Math.random() * 6.28; flashT = 0.05;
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
    const sin = Math.sin(e.rot), cos = Math.cos(e.rot);
    for (const [hx, hy, hz, hr, weak] of e.t.hits) {
      const t = raySphere(_o, _d, e.x + hx * cos + hz * sin, e.y + hy, e.z - hx * sin + hz * cos, hr);
      if (t < tHit) { tHit = t; target = e; head = !!weak; }
    }
  }

  camera.localToWorld(_m.copy(MUZZLE));
  const len = Math.min(tHit, RANGE);
  _p.copy(_o).addScaledVector(_d, len);
  addTracer(_m, _p, 0.4, 1, 1);
  if (tHit <= RANGE) impact(_p, !!target);

  if (target) {
    game.hitT = 0.15;
    hurtEnemy(target, head ? st.damage * 2.2 : st.damage, head);
  }
}

function hurtEnemy(e, dmg, weak) {
  e.hp -= dmg;
  e.flashT = 0.07;
  if (e.hp > 0) { sfxHit(false); return; }
  game.score += Math.round(e.t.score * (weak ? 1.5 : 1)) * game.wave;
  sfxHit(true);
  killEnemy(e);
}

// 倒す。炸裂種は破裂して、近くのプレイヤーにも仲間にも被害を出す
function killEnemy(e) {
  if (!e.active) return;
  e.active = false; // 先に外しておく(連鎖で自分に戻ってこないように)
  e.dying = e.t.boss ? 2.2 : 0.7;
  e.ghost.visible = false;
  const dist = Math.hypot(e.x - player.x, e.z - player.z);
  sfxCry(e.t.boss ? 4 : e.t.hp > 2 ? 2 : 1, dist);
  _m.set(e.x, e.y + e.t.hits[0][1], e.z);
  impact(_m, true);
  if (!e.t.blast) return;
  sfxBlast(dist);
  for (let k = 0; k < 5; k++) impact(_m, true);
  const es = enemyStats(game.wave), R = e.t.blast;
  if (dist < R && lineOfSight(e)) damagePlayer(es.damage * e.t.damage * (1 - dist / R * 0.7), e);
  for (const o of enemies) {
    if (o.active && Math.hypot(o.x - e.x, o.z - e.z) < R) hurtEnemy(o, es.hp * 0.8, false);
  }
}
let flashT = 0;

// 敵 → プレイヤーの視線が建物に遮られていないか
function lineOfSight(e) {
  return city.segBlock(e.x, e.y + e.t.eye, e.z, player.x, player.y + EYE - 0.1, player.z) > 1;
}

// ---------------------------------------------------------------
// 更新
// ---------------------------------------------------------------
const tmp = { x: 0, z: 0 };
const armState = {};
let real = 0; // 街のリアルさ(波が変わるとゆっくり追いつく)

function updatePlayer(dt) {
  // 移動
  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  let mx = -sin * f + cos * s, mz = -cos * f - sin * s;
  const ml = Math.hypot(mx, mz);
  if (ml > 0) {
    const sp = (keys.ShiftLeft || keys.ShiftRight ? DASH : WALK) * st.speed * dt / ml;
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
    if (player.reloadT <= 0) player.ammo = st.mag;
  } else if (game.shooting && player.fireT <= 0) {
    if (player.ammo > 0) shoot();
    else { sfxEmpty(); player.fireT = 0.3; startReload(); }
  }
  player.recoil = Math.max(0, player.recoil - dt * 12);
  player.recoilPitch -= player.recoilPitch * Math.min(1, dt * 6);

  camera.rotation.x = player.pitch + player.recoilPitch; // 反動を反映
  flashT -= dt;
  arm.flash.visible = flashT > 0;
  player.hp = Math.min(st.maxHp, player.hp + st.repair * dt); // 自己修復
  armState.recoil = player.recoil; armState.reload = Math.max(0, player.reloadT) / st.reload; armState.ammo = player.ammo / st.mag;
  armState.move = ml > 0 && player.y === 0; armState.firing = game.shooting && player.reloadT <= 0 && player.ammo > 0;
  armState.day = Math.max(0, real * 2 - 1);
  arm.update(dt, armState);
}

function updateEnemies(dt) {
  const { fireInterval, damage: dmg, aim } = enemyStats(Math.max(1, game.wave));
  for (const e of enemies) {
    const own = e.view.own;
    if (e.dying > 0) { // 溶けて消える
      const span = e.t.boss ? 2.2 : 0.7;
      e.dying -= dt;
      own.uDie.value = 1 - Math.max(0, e.dying) / span;
      own.uFlash.value = 0;
      if (e.t.fly) e.group.position.y = Math.max(0.3, e.group.position.y - dt * 9);
      if (e.dying <= 0) e.group.visible = false;
      continue;
    }
    if (!e.active) continue;
    const dx = player.x - e.x, dz = player.z - e.z;
    const dist = Math.hypot(dx, dz);

    // プレイヤーへ寄る。建物に引っかかったら横へ逃げる
    if (dist > e.t.stop) {
      let ux = dx / dist, uz = dz / dist;
      if (e.sideT > 0) { e.sideT -= dt; const t = ux; ux = -uz * e.side; uz = t * e.side; }
      const step = e.speed * dt;
      tmp.x = e.x + ux * step; tmp.z = e.z + uz * step;
      city.collide(tmp, e.t.rad);
      const moved = Math.hypot(tmp.x - e.x, tmp.z - e.z);
      e.x = tmp.x; e.z = tmp.z;
      own.uPhase.value += moved * (3.4 / Math.sqrt(e.t.hits[0][1] + 0.6)); // 歩幅に合わせて脚を動かす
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
      const ox = e.x - o.x, oz = e.z - o.z, d2 = ox * ox + oz * oz, gap = e.t.rad + o.t.rad + 0.3;
      if (d2 > 0.0001 && d2 < gap * gap) { const d = Math.sqrt(d2), k = (gap - d) * 0.5 / d; e.x += ox * k; e.z += oz * k; }
    }
    tmp.x = e.x; tmp.z = e.z;
    city.collide(tmp, e.t.rad);
    e.x = tmp.x; e.z = tmp.z;
    own.uBreath.value += dt * 2.5;
    if (e.t.fly) { e.y = e.t.fly + Math.sin(own.uBreath.value * 0.5) * 0.8; own.uPhase.value += dt * 7; }
    e.group.position.set(e.x, e.y, e.z);
    e.rot = Math.atan2(dx, dz);
    e.group.rotation.y = e.rot;

    e.fireT -= dt;
    if (e.t.blast) { // 炸裂種: 触れる距離で破裂
      if (dist < 2.6) { killEnemy(e); continue; }
    } else if (e.t.melee) { // 疾走種: 爪
      if (e.fireT <= 0 && dist < e.t.melee && player.y < 1.2) {
        e.fireT = fireInterval * e.t.interval;
        e.flashT = 0.06;
        sfxCry(0.7, dist);
        damagePlayer(dmg * e.t.damage, e);
      }
    } else if (e.fireT <= 0) { // 視線が通るときだけ撃つ。命中率は距離で落ちる
      e.fireT = fireInterval * e.t.interval * (0.7 + Math.random() * 0.6);
      if (dist < 180 && lineOfSight(e)) {
        e.flashT = 0.06;
        sfxEnemyShot(dist);
        const hitP = Math.min(0.85, Math.max(0.06, Math.min(0.85, 0.9 - dist / 150)) * aim);
        const hit = Math.random() < hitP;
        _m.set(e.x, e.y + e.t.eye, e.z);
        _p.set(player.x + (hit ? 0 : (Math.random() - 0.5) * 4), player.y + EYE - 0.3 + (hit ? 0 : Math.random() * 2), player.z + (hit ? 0 : (Math.random() - 0.5) * 4));
        addTracer(_m, _p, 0.75, 0.2, 1);
        if (hit) damagePlayer(dmg * e.t.damage, e);
      }
    }

    // 被弾・発射の瞬間は白く光る
    e.flashT -= dt;
    own.uFlash.value = e.flashT > 0 ? 0.6 : 0;

    // スキャンの帯が通過したら一定時間建物越しに見える(敵の胴の高さ1mで距離式を評価)
    if (game.scanR >= 0) {
      const sd = Math.hypot(e.x - game.scanX, e.z - game.scanZ) + 1.0 * 2.5;
      if (sd > game.scanPrev && sd <= game.scanR) e.reveal = st.reveal;
    }
    e.reveal -= dt;
    e.ghost.visible = e.reveal > 0;
  }

  // 全滅したら次の波
  let alive = 0;
  for (const e of enemies) if (e.active) alive++;
  if (alive === 0) {
    if (game.waveT <= 0) { // 制圧した瞬間に1回だけ通る
      if (enemies.some((e) => e.dying > 0 && e.t.boss)) return; // 大型が崩れ落ちるのを見届ける
      if (!game.endless && game.wave >= FINAL_WAVE) { clearGame(); return; }
      game.waveT = 3; game.points++;
      player.hp = Math.min(st.maxHp, player.hp + st.maxHp * WAVE_HEAL);
      showMsg(`第${game.wave}波 制圧　スキルポイント +1 [E]`);
    }
    game.waveT -= dt;
    if (game.waveT <= 0) startWave();
  }
}

function clearGame() {
  cleared = true;
  try { localStorage.setItem('tso.cleared', '1'); } catch { /* 保存不可 */ }
  game.state = 'clear'; game.shooting = false;
  $('clearscore').textContent = game.score;
  $('clear').classList.remove('hidden');
  game.overT = performance.now() + 1000;
  document.exitPointerLock();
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
    $('overwave').textContent = game.endless ? `エンドレス 第${game.wave}波` : `第${game.wave}波 / ${FINAL_WAVE}`;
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
    const r = e.t.boss ? 6 : 3;
    mini.fillRect(toX(e.x) - r, toY(e.z) - r, r * 2, r * 2);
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
  points: $('points'), real: $('real'), magmax: $('magmax'), mag: $('mag'), ammostate: $('ammostate'), hitmark: $('hitmark'), dmgdir: $('dmgdir'), vignette: $('vignette'), msg: $('msg'),
};
let last = {}; // 変わったときだけ DOM を書き換える
function setText(el, key, v) { if (last[key] !== v) { last[key] = v; el.textContent = v; } }
function setStyle(el, prop, key, v) { if (last[key] !== v) { last[key] = v; el.style[prop] = v; } }

function updateHud(dt) {
  setText(hud.hp, 'hp', String(Math.ceil(player.hp)));
  setStyle(hud.hpbar, 'width', 'hpw', Math.round(player.hp / st.maxHp * 100) + '%');
  setText(hud.wave, 'wave', game.wave ? (game.endless ? `∞ ${game.wave}` : `${game.wave} / ${FINAL_WAVE}`) : '待機');
  setText(hud.points, 'pts', String(game.points));
  setText(hud.real, 'real', String(Math.round(real * 100)));
  setText(hud.magmax, 'mm', String(st.mag));
  setText(hud.score, 'score', String(game.score));
  setText(hud.scan, 'scan', game.scanCd > 0 ? `再充填 ${game.scanCd.toFixed(1)}秒` : '準備完了');
  setStyle(hud.scanbar, 'width', 'scw', Math.round((1 - game.scanCd / st.scanCd) * 100) + '%');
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
  setStyle(hud.vignette, 'opacity', 'vg', Math.max(0, Math.min(0.8, game.dmgT * 0.6)) + (player.hp < st.maxHp * 0.3 ? 0.25 : 0));
  setStyle($('boss'), 'display', 'bd', boss?.active ? 'block' : 'none');
  if (boss?.active) setStyle($('bossbar'), 'width', 'bw', Math.round(boss.hp / boss.maxHp * 100) + '%');
  updateStory(dt);
  setStyle($('story'), 'opacity', 'so', Math.max(0, Math.min(1, game.storyT * 2)));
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
    real = cleared ? 1 : 0;
    uniforms.uIntro.value = 20;
    camera.position.set(SPAWN.x + Math.cos(titleT * 0.05) * 600, 260, SPAWN.z + Math.sin(titleT * 0.05) * 600);
    camera.lookAt(SPAWN.x, 0, SPAWN.z);
  } else if (game.state === 'playing') {
    game.intro += dt;
    real += (realism(game.wave, game.endless) - real) * Math.min(1, dt * 0.8);
    uniforms.uIntro.value = game.intro;
    updatePlayer(dt);
    if (game.intro > INTRO) updateEnemies(dt);
    updateScan(dt);
    updateFx(dt);
    updateHud(dt);
  }
  uniforms.uReal.value = real;
  renderer.clear();
  renderer.render(scene, camera);
  if (game.state !== 'title') {
    renderer.clearDepth();
    renderer.render(arm.scene, arm.camera);
  }
});

toTitle();
// 自動テスト用の入口。vite build --mode test のときだけ残る
if (import.meta.env.MODE === 'test') window.__g = { game, player, enemies, lv: () => levels, startWave, start, spawnEnemy, killEnemy, hurtEnemy, TYPES, toggleSkills, startScan, setReal: (v) => { real = v; }, getReal: () => real };
