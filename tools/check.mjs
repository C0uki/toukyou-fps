// 成長と難易度の自己検査: npm test
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createCollision, cityTiles } from '../src/city.js';
import { createFlow, steer, takeToken } from '../src/ai.js';
import { createQuadtree } from '../src/quadtree.js';
import { STAGES } from '../src/stages.js';
import { SKILLS, FINAL_WAVE, stageWave, wavePoints, canBuy, unlocked, newLevels, playerStats, enemyStats, realism, roster, TYPES, BOSS_EVERY } from '../src/progress.js';

const total = SKILLS.reduce((s, k) => s + k.max * k.cost, 0);
let earned = 0;
for (let w = 1; w < FINAL_WAVE; w++) { earned += wavePoints(w); assert(wavePoints(w + 1) >= wavePoints(w)); }
assert(total <= earned, `最終波までに全スキルを取り切れる: ${total} / ${earned}`);
assert(wavePoints(1) === 1 && wavePoints(11) === 2 && wavePoints(99) === 10);
// ツリー: 手前を取るまで買えない。どの節も根からたどれる
const lv = newLevels(), dmg2 = SKILLS.find((k) => k.id === 'damage2');
assert(!canBuy(dmg2, lv, 999)); lv.rate1 = 1; assert(canBuy(dmg2, lv, 8)); assert(!canBuy(dmg2, lv, 7)); lv.damage2 = 3; assert(!canBuy(dmg2, lv, 999));
{
  const got = newLevels();
  for (let i = 0; i < SKILLS.length; i++) for (const k of SKILLS) if (unlocked(k, got)) got[k.id] = 1;
  assert(Object.values(got).every((v) => v === 1), '行き止まりの節がある');
}
const max = playerStats(Object.fromEntries(SKILLS.map((s) => [s.id, s.max])));
const base = playerStats(newLevels());
for (const v of Object.values(max)) assert(v > 0);
assert.equal(enemyStats(1).count, 6); assert.equal(enemyStats(1).hp, 90); assert.equal(enemyStats(1).damage, 9);
for (let w = 1; w < FINAL_WAVE * STAGES.length; w++) {
  const a = enemyStats(w), b = enemyStats(w + 1);
  assert(b.hp > a.hp && b.damage > a.damage && b.count >= a.count && b.count <= 40, `第${w}波から弱くならない`);
}
const f = enemyStats(FINAL_WAVE);
assert(max.maxHp / f.damage > 15, '第100波でも15発は耐える');
assert(realism(1) === 0 && realism(100) === 1 && realism(1, true) === 1);
// 街は100波ごとに替わり、線画に戻る。強さは戻らない(上の「弱くならない」が街の境目も通る)
assert(stageWave(0) === 0 && stageWave(100) === 100 && stageWave(101) === 1 && stageWave(400) === 100 && realism(101) === 0 && realism(200) === 1);
for (const [i, s] of STAGES.entries()) {
  assert(s.signs.length === 16 && s.walls.length === 5 && s.story[1] && s.story[FINAL_WAVE] && s.clear, `${s.name} の設定が足りない`);
  assert(!i || s.route.lines.length === 1 + s.route.lines.filter((l) => l.at).length, `${s.name} の路線図`);
  for (const w in s.story) assert(+w >= 1 && +w <= FINAL_WAVE);
  const c = createCollision(JSON.parse(readFileSync(new URL(`../public/${s.id}.json`, import.meta.url))));
  assert(c.buildings.length > 500, `${s.name} の街データが少ない`);
  assert(!s.brick || c.buildings.some(({ p }) => { let x = 0, z = 0; for (let k = 0; k < p.length; k += 2) { x += p[k]; z += p[k + 1]; } return Math.hypot(x * 2 / p.length - s.brick[0], z * 2 / p.length - s.brick[1]) < s.brick[2]; }), `${s.name} の赤れんがの建物がない`);
}
for (let w = 1; w <= 200; w++) {
  const r = roster(w);
  assert.equal(r.length, enemyStats(w).count);
  assert.equal(r.filter((t) => t === 'reaper').length, w % BOSS_EVERY === 0 ? 1 : 0);
  for (const t of r) assert(TYPES[t].boss || TYPES[t].from <= w, `${t} は第${w}波にはまだ出ない`);
}
for (const [k, t] of Object.entries(TYPES)) {
  if (!t.boss) assert(roster(t.from).includes(k), `${k} は初登場の波に必ず出る`);
  assert(t.hits.some((h) => h[4]), `${k} に弱点がある`);
}
// 四分木は総当たりと同じ答えを返す(密集・同じ座標・範囲外も含む)
const qt = createQuadtree({ minX: -100, minZ: -100, maxX: 100, maxZ: 100 });
for (let k = 0; k < 200; k++) {
  const pts = Array.from({ length: k * 2 }, (_, i) => ({ x: i % 3 ? (Math.random() - 0.5) * 200 : 5, z: i % 3 ? (Math.random() - 0.5) * 200 : 5 }));
  qt.clear(); pts.forEach((p) => qt.insert(p));
  const x = (Math.random() - 0.5) * 220, z = (Math.random() - 0.5) * 220, r = Math.random() * 60, x1 = x + r, z1 = z + r;
  const want = pts.filter((p) => p.x >= x && p.x <= x1 && p.z >= z && p.z <= z1);
  const got = qt.query(x, z, x1, z1, []);
  assert(got.length === want.length && want.every((p) => got.includes(p)), '四分木の取りこぼし');
}
// フローフィールド: コの字の壁の奥からでも、坂を下ればプレイヤーに着く。囲まれた場所には道がない
{
  const walls = [[-10, 5, 10, 7], [-10, -10, -8, 7], [8, -10, 10, 7], [20, 20, 30, 21], [20, 29, 30, 30], [20, 20, 21, 30], [29, 20, 30, 30]];
  const hit = (x, z, r) => walls.some(([a, b, c, d]) => x > a - r && x < c + r && z > b - r && z < d + r);
  const f = createFlow({ minX: -40, minZ: -40, maxX: 40, maxZ: 40 }, hit, 0.5, 60);
  for (let i = 0; i < 100; i++) f.step(0, 20, 100);
  const p = { x: 0, z: 0 }, o = {};
  let n = 0;
  while (Math.hypot(p.x, p.z - 20) > 1.5 && n++ < 400) { assert(f.dir(p.x, p.z, o)); p.x += o.x * 0.25; p.z += o.z * 0.25; assert(!hit(p.x, p.z, 0), '壁に入った'); }
  assert(n < 400, 'プレイヤーに着かない');
  assert(!f.dir(25, 25, o) && f.dist(25, 25) === 0, '囲まれた場所に道がある');
  // 壁に張り付いても(隣のマスがすべて余裕不足でも)道が途切れない
  const g = createFlow({ minX: -40, minZ: -40, maxX: 40, maxZ: 40 }, hit, 1.5, 60);
  for (let i = 0; i < 4; i++) g.step(0, 7.4, 1e9); assert(g.dist(0, 30) > 0, '壁際で地図が空になる');
  const d0 = f.dist(0, 24); for (let i = 0; i < 3; i++) f.step(0, 30, 1e9); assert(f.dist(0, 24) !== d0 && f.dist(0, 30) === 1, '動いたのに道案内が古いまま');
  const slot = createFlow({ minX: -40, minZ: -40, maxX: 40, maxZ: 40 }, (x, z, r) => Math.abs(z) < 9 && Math.abs(x - 0.5) > 1 - r, 0.6, 60);
  for (let i = 0; i < 4; i++) slot.step(0.5, 0.5, 1e9); assert(slot.dist(0, 20) > 0, '細い路地で地図が空になる');
}
// 街の区画分け: 建物が1棟も欠けない。1区画だけに偏らない
for (const { id } of STAGES) {
  const { buildings } = JSON.parse(readFileSync(new URL(`../public/${id}.json`, import.meta.url)));
  const tiles = cityTiles(buildings), edges = buildings.reduce((n, b) => n + b.p.length / 2, 0);
  assert.equal(tiles.reduce((n, t) => n + t.lpos.length / 3, 0), edges * 6, `${id} の輪郭線が欠けている`);
  assert.equal(new Set(tiles.flatMap((t) => { const o = []; for (let i = 0; i < t.info.length; i += 3) o.push(`${t.info[i]},${t.info[i + 1]}`); return o; })).size, new Set(buildings.map(({ p }) => { let x = 0, z = 0; for (let k = 0; k < p.length; k += 2) { x += p[k]; z += p[k + 1]; } return `${x / (p.length / 2)},${z / (p.length / 2)}`; })).size, `${id} の建物が欠けている`);
  for (const t of tiles) assert(t.pos.length === t.info.length && t.pos.length === t.wall.length && t.pos.length < edges * 9, `${id} の区画が大きすぎる`);
}
// ステアリング: 行きたい向きがふさがれたら、近い別の向きへそれる。行きたくなければ止まる
{
  const o = { x: 0, z: 0 };
  steer([1, 0, 1], () => 0, o); assert(o.x > 0.99);
  steer([1, 0, 1], (x) => (x > 0.9 ? 1 : 0), o); assert(o.x > 0.3 && o.x < 0.9);
  steer([], () => 0, o); assert(o.x === 0 && o.z === 0);
}
// トークン: 上限まで。倒れた敵の分は次の敵が使える
{
  const es = Array.from({ length: 5 }, () => ({ active: true, token: null }));
  assert.equal(es.filter((e) => takeToken(e, 'shot', 3, 1, es)).length, 3);
  assert(takeToken(es[4], 'melee', 1, 1, es), '別の攻撃とは数を分ける');
  es[0].active = false; assert(takeToken(es[3], 'shot', 3, 1, es));
}
for (const [k, t] of Object.entries(TYPES)) assert(t.shot || t.melee || t.blast, `${k} に攻撃手段がある`);
console.log('OK', { スキル合計: total, 獲得合計: earned, 第1波: enemyStats(1), 第100波: f, 撃破弾数: [75 / base.damage, f.hp / max.damage].map(Math.ceil) });
