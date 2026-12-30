// TOKYO SCAN OPS : ゲーム本体
import * as THREE from 'three';
import { createCollision, createCityMeshes, uniforms, LINES_GONE } from './city.js';
import { createBullets } from './bullets.js';
import { createQuadtree } from './quadtree.js';
import { createAlien } from './aliens.js';
import { STAGES, ENDLESS_STORY } from './stages.js';
import { createArm, MUZZLE } from './arm.js';
import { FINAL_WAVE, stageWave, EFFECTS, SKILLS, newLevels, wavePoints, unlocked, canBuy, statLevel, playerStats, enemyStats, realism, TYPES, roster } from './progress.js';
import { createFlow, steer, takeToken } from './ai.js';
import { initAudio, sfxShot, sfxEnemyShot, sfxHurt, sfxHit, sfxScan, sfxReload, sfxEmpty, sfxCry, sfxBlast, sfxRadio, sfxTrain } from './audio.js';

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
const FLOW_RATE = 120000; // 道案内の地図を1秒に調べるマス数(1枚あたり)。1周に1秒弱かかる

const RIDE = 9; // 地下鉄に乗っている長さ(秒)
const MS = 0.5; // ミニマップ 1m あたりのピクセル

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
// 街ごとに作り直すもの
let stageNo = -1, city, cityParts, SPAWN, mapImg;
let reach, RW, RH; // 歩いて行ける場所
let tree; // 敵の位置。弾の近くにいる敵だけを取り出す
let flow, flowBig; // 道案内は体の太さで2枚
const cityData = []; // 読み込んだ街データ。もう一度その街へ行くときに使う
async function fetchCity(i) {
  if (cityData[i]) return;
  const res = await fetch(`${import.meta.env.BASE_URL}${STAGES[i].id}.json`);
  if (!res.ok) throw new Error(`街データ ${res.status}`);
  cityData[i] = await res.json();
}

// 街を組み立てて、前の街と入れ替える(先に fetchCity を済ませておくこと)
function buildCity(i) {
  if (i === stageNo) return;
  stageNo = i;
  for (const o of cityParts ? Object.values(cityParts) : []) { scene.remove(o); o.traverse((m) => { m.geometry?.dispose(); m.material?.dispose(); }); }
  city = createCollision(cityData[i]);
  cityParts = createCityMeshes(city, STAGES[i]);
  scene.add(...Object.values(cityParts));
  SPAWN = findSpawn(STAGES[i].spawn);
  uniforms.uOrigin.value.set(SPAWN.x, 0, SPAWN.z);
  markReachable();
  tree = createQuadtree(city.box);
  flow = createFlow(city.box, city.blocked, 0.6); flowBig = createFlow(city.box, city.blocked, 1.5);
  mapImg = drawMap();
  $('place').textContent = `${STAGES[i].name}監視網 / SECTOR ${STAGES[i].code}-ST`;
}

// (sx, sz) の近くで、どの建物の中でもなく壁から2m以上離れた地点を探し、一番見通しのよい方向を向く
function findSpawn([sx, sz]) {
  const at = clearSpot(sx, sz);
  for (let k = 0, best = -1; k < 16; k++) {
    const yaw = (k * Math.PI) / 8;
    const t = city.segBlock(at.x, EYE, at.z, at.x - Math.sin(yaw) * 400, EYE, at.z - Math.cos(yaw) * 400);
    if (t > best) { best = t; at.yaw = yaw; }
  }
  return at;
}
function clearSpot(sx, sz) {
  for (let r = 0; r < 200; r += 2)
    for (let a = 0; a < Math.PI * 2; a += 0.3) {
      const x = sx + Math.cos(a) * r, z = sz + Math.sin(a) * r;
      if (!city.blocked(x, z, 2)) return { x, z };
    }
  return { x: sx, z: sz };
}

// スポーン地点から歩いて行ける場所(1m格子の塗りつぶし)。囲まれた中庭などに敵を出さないため
// 0=未調査 1=行ける 2=行けない
const RG = 1;
function markReachable() {
  RW = Math.ceil((city.box.maxX - city.box.minX) / RG); RH = Math.ceil((city.box.maxZ - city.box.minZ) / RG);
  reach = new Uint8Array(RW * RH);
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
// 弾と火花。決まった数の枠を使い回す
// ---------------------------------------------------------------
const bullets = createBullets(scene);
const near = [];
const REACH = Math.max(...Object.values(TYPES).flatMap((t) => t.hits.map((h) => Math.hypot(h[0], h[2]) + h[3]))); // 敵の中心から当たり球の端まで
const MY_SHOT = { mine: true, speed: 240, size: 0.13, trail: 7, color: [0.1, 0.95, 0.85] };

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
  enemies.push({ active: false, dying: 0, type: 'walker', t: TYPES.walker, x: 0, y: 0, z: 0, rot: 0, hp: 0, maxHp: 1, speed: 0, fireT: 0, reveal: 0, flashT: 0, turnT: 0, side: 1, ax: 0, az: 0, hold: false, noProg: 0, vx: 0, vz: 0, dir: { x: 0, z: 0 }, thinkT: 0, los: false, token: null, tokenT: 0, seed: Math.random() * 9, view, group: view.group, ghost: view.ghost });
}

// ---------------------------------------------------------------
// ゲーム状態
// ---------------------------------------------------------------
const player = { vx: 0, vz: 0, x: 0, y: 0, z: 0, vy: 0, yaw: 0, pitch: 0, hp: 100, ammo: 30, reloadT: 0, fireT: 0, recoil: 0, recoilPitch: 0 };
const game = { state: 'title', wave: 0, score: 0, waveT: 0, scanCd: 0, scanR: -1, scanPrev: -1, scanX: 0, scanZ: 0, dmgT: 0, dmgX: 0, dmgZ: 0, hitT: 0, msgT: 0, intro: 0, shooting: false, overT: 0, storyT: 0, endless: false, points: 0 };
const keys = {};
let levels = newLevels(), st = playerStats(levels); // スキルの段階と、それを反映した今の性能

// 第100波クリアの記録(エンドレス解放)。保存できない環境では、開いている間だけ有効
let cleared = false;
try { cleared = localStorage.getItem('tso.cleared') === '1'; } catch { /* 保存不可 */ }

function resetGame() {
  levels = newLevels(); st = playerStats(levels); game.points = 0;
  game.wave = 0; game.score = 0; seen.clear();
  deploy();
}

// 今の街の開始地点に立つ。波・スコア・スキルはそのまま
function deploy() {
  game.intro = 0;
  player.x = SPAWN.x; player.z = SPAWN.z; player.y = 0; player.vy = 0;
  player.yaw = SPAWN.yaw;
  player.pitch = 0; player.hp = st.maxHp; player.ammo = st.mag; player.reloadT = 0; player.fireT = 0; player.recoil = 0; player.recoilPitch = 0;
  game.scanCd = 0; game.scanR = -1; game.dmgT = 0; game.hitT = 0;
  game.waveT = 1; // 起動演出が終わってから(updateEnemies が動き出してから)1秒後に第1波
  for (const e of enemies) { e.active = false; e.dying = 0; e.group.visible = false; }
  bullets.clear(); clearNumbers();
  story.length = 0; game.storyT = 0; boss = null;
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
  const here = game.endless ? game.wave : stageWave(game.wave);
  showMsg(`${!game.endless && here === FINAL_WAVE ? '最終波' : `第${here}波`}　${game.wave < 10 && !game.endless ? '熱源' : 'タナトス'} ${made} 体 接近`);
  const line = (game.endless ? ENDLESS_STORY : STAGES[stageNo].story)[here];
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
    if (tries < 30 && !flow.dist(x, z)) continue; // 道案内の届く場所を優先する
    e.x = x; e.z = z;
    if (los && !lineOfSight(e)) continue;
    e.vx = e.vz = 0; e.dir.x = e.dir.z = 0; e.thinkT = 0; e.token = null; e.ax = x; e.az = z; e.noProg = 0;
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
  if (!endless) buildCity(0); // 倒れたら最初の街から。エンドレスは選んだ街で続ける
  resetGame();
  real = realism(1, endless);
  goOut();
}
function goOut() {
  document.body.classList.remove('attitle');
  for (const id of ['title', 'over', 'clear', 'ride', 'places']) $(id).classList.add('hidden');
  game.state = 'playing';
  lock();
}

// エンドレスの場所選び。タイトルとクリア画面の上に重ねて出す
function openPlaces() {
  $('placehint').textContent = '出撃する街を選べ';
  $('places').classList.remove('hidden');
  $('placelist').children[stageNo].focus();
}
STAGES.forEach((s, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = s.name;
  b.addEventListener('click', () => endlessAt(i));
  $('placelist').append(b);
});
$('placeback').addEventListener('click', () => $('places').classList.add('hidden'));
async function endlessAt(i) {
  const buttons = $('places').querySelectorAll('button');
  for (const b of buttons) b.disabled = true; // 読み込み中の二重押しを防ぐ
  $('placehint').textContent = `${STAGES[i].name}を読込中…`;
  try {
    await Promise.all([fetchCity(i), wait(0.05)]); // 組み立てで止まる前に文字を出す
    buildCity(i);
    start(true);
  } catch {
    $('placehint').textContent = `${STAGES[i].name}を読み込めませんでした。もう一度選んでください`;
  } finally {
    for (const b of buttons) b.disabled = false;
  }
}

// ---------------------------------------------------------------
// 地下鉄での移動。乗っている間に次の街を読み込んで組み立てる
// ---------------------------------------------------------------
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
async function ride() {
  const next = stageNo + 1, { route } = STAGES[next];
  game.state = 'ride';
  $('clear').classList.add('hidden');
  $('ride').classList.remove('hidden', 'arrived');
  $('ride').style.setProperty('--line', route.lines[0].color);
  $('ridenext').textContent = `次は ${route.to}`;
  $('rideline').textContent = route.lines.map((l) => (l.at ? `${l.at}で${l.name}に乗り換え` : l.name)).join(' → ');
  // 路線図: 出発駅 → (乗り換え) → 到着駅
  const stops = [route.from, ...route.lines.flatMap((l) => l.at ?? []), route.to];
  $('ridemap').innerHTML = stops.map((name, i) => `${i ? `<i style="background:${route.lines[i - 1].color}"></i>` : ''}<b>${name}</b>`).join('');
  $('rideout').classList.add('hidden');
  sfxTrain(RIDE);
  try {
    await Promise.all([wait(0.5).then(() => fetchCity(next)).then(() => buildCity(next)), wait(RIDE)]);
  } catch {
    $('ridenext').textContent = '次の街を読み込めませんでした';
    $('rideout').textContent = 'もう一度読み込む';
    $('rideout').onclick = ride;
    $('rideout').classList.remove('hidden');
    return;
  }
  $('ride').style.setProperty('--line', route.lines.at(-1).color);
  $('ride').classList.add('arrived');
  $('ridenext').textContent = route.to;
  $('rideout').textContent = '地上へ出る';
  $('rideout').onclick = () => { deploy(); real = 0; goOut(); };
  $('rideout').classList.remove('hidden');
  $('rideout').focus();
}
function toTitle() {
  buildCity(0);
  resetGame();
  for (const id of ['over', 'clear']) $(id).classList.add('hidden');
  $('endless').disabled = !cleared;
  $('endless').textContent = cleared ? 'エンドレス' : `エンドレス(第${FINAL_WAVE}波クリアで解放)`;
  $('title').classList.remove('hidden');
  document.body.classList.add('attitle');
  game.state = 'title';
}
$('normal').addEventListener('click', () => start(false));
$('endless').addEventListener('click', openPlaces);
$('pause').addEventListener('click', () => { initAudio(); lock(); });
// 撃ち合いの連打で結果画面がすぐ消えないように、出てから1秒は受け付けない
const guarded = (fn) => () => { if (performance.now() >= game.overT) fn(); };
$('retry').addEventListener('click', guarded(() => start(game.endless)));
$('overtitle').addEventListener('click', guarded(toTitle));
$('gonext').addEventListener('click', guarded(ride));
$('goendless').addEventListener('click', guarded(openPlaces));
$('cleartitle').addEventListener('click', guarded(toTitle));

// ---------------------------------------------------------------
// スキルパネル(E)。開いている間はゲームが止まる
// ---------------------------------------------------------------
const NODE = { w: 158, h: 78, x: 236, dx: 186, dy: 98 }; // 節の大きさと並べる間隔(px)
const ROOT = { cool1: [112, 62], damage1: [47, 238], armor1: [125, 160], speed1: [128, 330] }; // 枝が生える体の位置
const skillEls = {}, edgeEls = {};
for (const k of SKILLS) {
  const x = NODE.x + k.col * NODE.dx, y = k.row * NODE.dy;
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.part = k.part;
  b.style.cssText = `left:${x}px;top:${y}px;width:${NODE.w}px;height:${NODE.h}px`;
  b.innerHTML = `<span class="nm">${k.name}</span><span class="fx"></span><span class="pips">${'<i></i>'.repeat(k.max)}</span><span class="cost"></span>`;
  b.addEventListener('click', () => upgrade(k));
  skillEls[k.id] = b;
  $('tree').append(b);
  // 手前の節(または体)からの枝
  const p = SKILLS.find((v) => v.id === k.need);
  const [ax, ay] = p ? [NODE.x + p.col * NODE.dx + NODE.w, p.row * NODE.dy + NODE.h / 2] : ROOT[k.id];
  const by = y + NODE.h / 2, mx = p ? (ax + x) / 2 : x - 22;
  const e = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  e.setAttribute('d', `M${ax} ${ay}${p ? '' : `L${mx - 14} ${by}`}H${mx}V${by}H${x}`);
  edgeEls[k.id] = e;
  $('edges').append(e);
}
function upgrade(k) {
  if (!canBuy(k, levels, game.points)) return;
  game.points -= k.cost;
  levels[k.id]++;
  const before = st.maxHp;
  st = playerStats(levels);
  player.hp += st.maxHp - before; // 増えた耐久はそのまま使える
  sfxReload();
  drawSkills();
}
function drawSkills() {
  $('skpoints').textContent = game.points;
  $('sknext').textContent = wavePoints(Math.max(1, game.wave));
  for (const k of SKILLS) {
    const lv = levels[k.id], b = skillEls[k.id], full = lv >= k.max, open = unlocked(k, levels), now = statLevel(k.stat, levels), fx = EFFECTS[k.stat].fx;
    b.querySelector('.fx').textContent = full ? fx(now) : `${fx(now)} → ${fx(now + 1)}`;
    b.querySelector('.cost').textContent = full ? '最大' : open ? `${k.cost} pt` : `未開放 ${k.cost} pt`;
    b.querySelectorAll('.pips i').forEach((p, i) => p.classList.toggle('on', i < lv));
    b.classList.toggle('full', full);
    b.classList.toggle('locked', !open);
    b.classList.toggle('buy', canBuy(k, levels, game.points));
    edgeEls[k.id].classList.toggle('on', lv > 0);
    edgeEls[k.id].classList.toggle('open', open);
    // disabled にするとフォーカスが外れるので aria で示す
    b.setAttribute('aria-disabled', !canBuy(k, levels, game.points));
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
  if (c < 0) return 0; // 球の中から撃った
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

  camera.localToWorld(_m.copy(MUZZLE));
  const b = bullets.fire(_o, _d, MY_SHOT, _m);
  b.dmg = st.damage;
  b.max = flightRange(_o, _d, RANGE);
}

// 壁か地面に当たるまでの距離。街は動かないので撃った瞬間に1回だけ調べればよい
function flightRange(o, d, range) {
  let t = city.segBlock(o.x, o.y, o.z, o.x + d.x * range, o.y + d.y * range, o.z + d.z * range) * range;
  if (d.y < 0) t = Math.min(t, -o.y / d.y);
  return t;
}

function enemyShoot(e, dist, dmg, aim) {
  const s = e.t.shot;
  _m.set(e.x, e.y + e.t.eye, e.z);
  // 狙いは今いる場所から、動く先までのどこか。遠いほどばらける
  const lead = Math.random() * dist / s.speed, err = (0.15 + dist * 0.022) / aim;
  _d.set(
    player.x + player.vx * lead + (Math.random() - 0.5) * 2 * err - _m.x,
    player.y + 1.2 + (Math.random() - 0.5) * err - _m.y,
    player.z + player.vz * lead + (Math.random() - 0.5) * 2 * err - _m.z,
  ).normalize();
  const b = bullets.fire(_m, _d, s);
  b.mine = false; b.trail = s.size * 5; b.dmg = dmg; b.from = e;
  b.max = flightRange(_m, _d, 220);
}

function updateBullets(dt) {
  tree.clear();
  for (const e of enemies) if (e.active) tree.insert(e);
  for (const b of bullets.list) {
    if (!b.on) continue;
    const step = Math.min(b.speed * dt, b.max - b.dist);
    if (b.mine) {
      const ex = b.x + b.dx * step, ez = b.z + b.dz * step;
      tree.query(Math.min(b.x, ex) - REACH, Math.min(b.z, ez) - REACH, Math.max(b.x, ex) + REACH, Math.max(b.z, ez) + REACH, near);
      _d.set(b.dx, b.dy, b.dz);
      let tHit = step, target = null, weak = false;
      for (const e of near) {
        if (!e.active) continue; // 同じフレームで先に倒れた
        const sin = Math.sin(e.rot), cos = Math.cos(e.rot);
        for (const [hx, hy, hz, hr, w] of e.t.hits) {
          const t = raySphere(b, _d, e.x + hx * cos + hz * sin, e.y + hy, e.z - hx * sin + hz * cos, hr);
          if (t <= tHit) { tHit = t; target = e; weak = !!w; }
        }
      }
      if (target) {
        b.on = false;
        _p.set(b.x, b.y, b.z).addScaledVector(_d, tHit);
        impact(_p, true);
        game.hitT = 0.15;
        hurtEnemy(target, weak ? b.dmg * 2.2 : b.dmg, weak, _p);
        continue;
      }
    } else {
      // プレイヤー(縦長の円柱)に一番近づく点で判定
      const h2 = b.dx * b.dx + b.dz * b.dz || 1e-6;
      const t = Math.max(0, Math.min(step, ((player.x - b.x) * b.dx + (player.z - b.z) * b.dz) / h2));
      const y = b.y + b.dy * t, r = RADIUS + b.size * 0.3;
      if (Math.hypot(b.x + b.dx * t - player.x, b.z + b.dz * t - player.z) < r && y > player.y && y < player.y + 1.85) {
        b.on = false;
        damagePlayer(b.dmg, b.from);
        if (game.state !== 'playing') return;
        continue;
      }
    }
    b.x += b.dx * step; b.y += b.dy * step; b.z += b.dz * step; b.dist += step;
    if (b.dist >= b.max - 1e-6) {
      b.on = false;
      if (b.max < 220) impact(_p.set(b.x, b.y, b.z), false);
    }
  }
}

// ---------------------------------------------------------------
// ダメージの数字。当たった場所から浮き上がって消える
// ---------------------------------------------------------------
const numbers = Array.from({ length: 40 }, () => {
  const el = document.createElement('b');
  $('dmgnums').append(el);
  return { el, t: 0, x: 0, y: 0, z: 0, sx: 0 };
});
let numNext = 0;
const _n = new THREE.Vector3();
function showNumber(p, dmg, weak) {
  const n = numbers[numNext]; numNext = (numNext + 1) % numbers.length;
  n.t = 0.8; n.x = p.x; n.y = p.y; n.z = p.z; n.sx = (Math.random() - 0.5) * 46;
  n.el.textContent = Math.round(dmg);
  n.el.className = weak ? 'weak' : '';
}
function updateNumbers(dt) {
  for (const n of numbers) {
    if (n.t <= 0) continue;
    n.t -= dt;
    _n.set(n.x, n.y, n.z).project(camera);
    if (n.t <= 0 || _n.z > 1) { n.el.style.opacity = 0; continue; }
    const k = 1 - n.t / 0.8;
    n.el.style.opacity = Math.min(1, n.t * 4);
    n.el.style.transform = `translate(${(_n.x + 1) / 2 * innerWidth + n.sx}px,${(1 - _n.y) / 2 * innerHeight - 14 - k * 46}px) translate(-50%,-50%) scale(${1 + Math.max(0, 0.15 - k) * 4})`;
  }
}
function clearNumbers() { for (const n of numbers) { n.t = 0; n.el.style.opacity = 0; } }

function hurtEnemy(e, dmg, weak, at) {
  showNumber(at ?? _n.set(e.x, e.y + e.t.hits[0][1], e.z), dmg, weak);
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
  const ml = Math.hypot(mx, mz), px = player.x, pz = player.z;
  if (ml > 0) {
    const sp = (keys.ShiftLeft || keys.ShiftRight ? DASH : WALK) * st.speed * dt / ml;
    tmp.x = player.x + mx * sp; tmp.z = player.z + mz * sp;
    city.collide(tmp, RADIUS);
    player.x = tmp.x; player.z = tmp.z;
  }
  player.vx = dt > 0 ? (player.x - px) / dt : 0; player.vz = dt > 0 ? (player.z - pz) / dt : 0; // 敵の先読み用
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

const flowFor = (e) => (e.t.rad >= 0.9 ? flowBig : flow);

// プレイヤーまでまっすぐ歩けるか(視線は通っても、体が通らない隙間がある)
function walkable(e, ux, uz, dist) {
  for (let s = 1; s < dist - 1; s++) if (city.blocked(e.x + ux * s, e.z + uz * s, e.t.rad * 0.9)) return false;
  return true;
}

// 進む向きを決める(1体につき毎秒8回ほど)。行きたい向きは種類ごとの数値(progress.js の TYPES)で変わる
const wants = [], route = { x: 0, z: 0 };
function think(e, ux, uz, dist, tokens) {
  const t = e.t;
  e.los = lineOfSight(e);
  // 飛びかかる・突っ込む種類は、番が来るまで wait の距離で様子を見る
  if (t.wait && !e.token && e.los && e.fireT <= 0 && dist < t.wait + 8) takeToken(e, t.melee ? 'melee' : 'rush', t.melee ? tokens.melee : tokens.rush, 6, enemies);
  const range = t.wait && !e.token ? t.wait : t.stop;
  route.x = ux; route.z = uz;
  const direct = e.los && walkable(e, ux, uz, dist);
  if (!direct) flowFor(e).dir(e.x, e.z, route) || flow.dir(e.x, e.z, route);
  e.hold = e.los && dist < range + 4; // 間合いに入っている(その場に留まってよい)
  const k = e.los ? Math.max(-1, Math.min(1, (dist - range) / 3)) : 1;
  wants.length = 0;
  if (k > 0) wants.push(route.x, route.z, k);
  else if (!t.press) wants.push(-ux, -uz, -k);
  let sx = 0, sz = 0;
  if (e.los && dist < range + 12) {
    if (t.behind) { // プレイヤーの背中側へ回る
      const c = Math.sin(player.yaw) * uz - Math.cos(player.yaw) * ux;
      if (Math.abs(c) > 0.2) e.side = c > 0 ? -1 : 1;
    } else if ((e.turnT -= 0.125) <= 0) { e.turnT = 1 + Math.random() * 2; e.side = -e.side; }
    sx = -uz * e.side; sz = ux * e.side;
    wants.push(sx, sz, t.orbit * (e.token && t.wait ? 0 : 1));
  }
  if (t.zig && direct && k > 0) { // 左右に振れながら詰める
    const w = Math.sin(game.intro * 5 + e.seed) * t.zig;
    wants.push(-uz * Math.sign(w), ux * Math.sign(w), Math.abs(w));
  }
  steer(wants, (x, z) => {
    let d = city.blocked(e.x + x * 1.2, e.z + z * 1.2, t.rad * 0.8) ? 1 : e.los && city.blocked(e.x + x * 3, e.z + z * 3, t.rad) ? 0.35 : 0;
    let crowd = 0;
    if (!t.press) for (const o of enemies) { // 仲間のいる方を避けて散らばる
      if (o === e || !o.active) continue;
      const ox = o.x - e.x, oz = o.z - e.z, l = Math.hypot(ox, oz);
      if (l < 5 && l > 0.01) crowd += Math.max(0, (ox * x + oz * z) / l) * (1 - l / 5) * 0.7;
    }
    return d + Math.min(0.6, crowd); // 何体いても、進みたい強さ(1)は超えない
  }, e.dir);
  if (sx * e.dir.x + sz * e.dir.z < -0.3) { e.side = -e.side; e.turnT = 1.5; } // 壁で折り返したら、そのまま逆回り
}

function updateEnemies(dt) {
  const { fireInterval, damage: dmg, aim, tokens } = enemyStats(Math.max(1, game.wave));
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
    const dist = Math.hypot(dx, dz) || 1e-6;

    if (e.token && (e.tokenT -= dt) <= 0) e.token = null;
    if ((e.thinkT -= dt) <= 0) { e.thinkT = 0.1 + Math.random() * 0.05; think(e, dx / dist, dz / dist, dist, tokens); }
    const turn = Math.min(1, dt * 7);
    e.vx += (e.dir.x * e.speed - e.vx) * turn; e.vz += (e.dir.z * e.speed - e.vz) * turn;
    tmp.x = e.x + e.vx * dt; tmp.z = e.z + e.vz * dt;
    city.collide(tmp, e.t.rad);
    own.uPhase.value += Math.hypot(tmp.x - e.x, tmp.z - e.z) * (3.4 / Math.sqrt(e.t.hits[0][1] + 0.6)); // 歩幅に合わせて脚を動かす
    e.x = tmp.x; e.z = tmp.z;
    // 近づきたいのに12秒間 3m も動けなければ、視線の通る別の地点へ出し直す(道が通じていない場所に入ったとき用)
    if (Math.hypot(e.x - e.ax, e.z - e.az) > 3) { e.ax = e.x; e.az = e.z; e.noProg = 0; } else if (!e.hold) e.noProg += dt;
    if (e.noProg > 12 && !placeEnemy(e, true)) e.noProg = 0;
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
    // 見えていればプレイヤーを、見えていなければ進む先を向く
    const face = e.los || Math.hypot(e.vx, e.vz) < 0.3 ? Math.atan2(dx, dz) : Math.atan2(e.vx, e.vz);
    e.rot += Math.atan2(Math.sin(face - e.rot), Math.cos(face - e.rot)) * Math.min(1, dt * 10);
    e.group.rotation.y = e.rot;

    e.fireT -= dt;
    if (e.t.blast) { // 炸裂種: 触れる距離で破裂
      if (dist < 2.6) { killEnemy(e); continue; }
    } else if (e.t.melee) { // 疾走種: 爪
      if (e.token && e.fireT <= 0 && dist < e.t.melee && player.y < 1.2 && lineOfSight(e)) {
        e.fireT = fireInterval * e.t.interval;
        e.flashT = 0.06; e.token = null; // 一撃を入れたら離れ、次の番を待つ
        sfxCry(0.7, dist);
        damagePlayer(dmg * e.t.damage, e);
      }
    } else if (e.fireT <= 0) { // 視線が通るときだけ撃つ
      if (dist > 180 || !lineOfSight(e)) e.fireT = 0.3;
      else if (!e.t.boss && !takeToken(e, 'shot', tokens.shot, 0.6, enemies)) e.fireT = 0.1 + Math.random() * 0.3; // 順番待ち。大型は待たない
      else {
        e.fireT = fireInterval * e.t.interval * (0.7 + Math.random() * 0.6);
        e.flashT = 0.06;
        sfxEnemyShot(dist);
        enemyShoot(e, dist, dmg * e.t.damage, aim);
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
      const got = wavePoints(game.wave);
      game.points += got;
      if (!game.endless && game.wave % FINAL_WAVE === 0) { clearCity(); return; }
      game.waveT = 3;
      player.hp = Math.min(st.maxHp, player.hp + st.maxHp * WAVE_HEAL);
      showMsg(`第${game.endless ? game.wave : stageWave(game.wave)}波 制圧　スキルポイント +${got} [E]`);
    }
    game.waveT -= dt;
    if (game.waveT <= 0) startWave();
  }
}

function clearCity() {
  const { name, clear } = STAGES[stageNo], next = STAGES[stageNo + 1];
  $('clearname').textContent = `${next ? name : '東京'}は人の街に戻った`;
  $('cleartext').textContent = clear;
  $('gonext').textContent = next ? `地下鉄で${next.name}へ` : '';
  $('gonext').classList.toggle('hidden', !next);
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
    $('overwave').textContent = game.endless ? `エンドレス 第${game.wave}波` : `${STAGES[stageNo].name} 第${stageWave(game.wave)}波 / ${FINAL_WAVE}`;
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
const mini = $('mini').getContext('2d');
// 建物の上面図。街ごとに1回だけ描く
function drawMap() {
  const mapImg = document.createElement('canvas');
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
  return mapImg;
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
  // 飛んでいる弾
  for (const b of bullets.list) {
    if (!b.on) continue;
    mini.fillStyle = b.mine ? '#19f2d8' : '#ff3a80';
    mini.fillRect(toX(b.x) - 1, toY(b.z) - 1, 2, 2);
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
  setText(hud.wave, 'wave', game.wave ? (game.endless ? `∞ ${game.wave}` : `${stageWave(game.wave)} / ${FINAL_WAVE}`) : '待機');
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
await fetchCity(0);
toTitle();
$('titlehint').classList.add('hidden');
$('modes').classList.remove('hidden');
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
    if (game.intro > INTRO + 1.1) real += (realism(game.wave, game.endless) - real) * Math.min(1, dt * 0.8); // 着いた直後はまだ前の街の波なので待つ
    uniforms.uIntro.value = game.intro;
    updatePlayer(dt);
    const cells = Math.ceil(dt * FLOW_RATE);
    flow.step(player.x, player.z, cells);
    flowBig.step(player.x, player.z, cells);
    if (game.intro > INTRO) updateEnemies(dt);
    if (game.state === 'playing') updateBullets(dt);
    updateScan(dt);
    updateFx(dt);
    updateNumbers(dt);
    updateHud(dt);
  }
  if (game.state === 'ride') return; // 街は電車の画面に隠れている
  bullets.draw(renderer.domElement.height);
  uniforms.uReal.value = real;
  cityParts.lines.visible = real < LINES_GONE;
  renderer.clear();
  renderer.render(scene, camera);
  if (game.state !== 'title') {
    renderer.clearDepth();
    renderer.render(arm.scene, arm.camera);
  }
});

// 自動テスト用の入口。vite build --mode test のときだけ残る
if (import.meta.env.MODE === 'test') window.__g = { renderer, scene, camera, arm, uniforms, city: () => city, cityParts: () => cityParts, stage: () => stageNo, fetchCity, buildCity, deploy, clearCity, ride, game, player, enemies, lv: () => levels, startWave, start, bullets, enemyShoot, spawnEnemy, killEnemy, hurtEnemy, TYPES, toggleSkills, startScan, setReal: (v) => { real = v; }, getReal: () => real };
