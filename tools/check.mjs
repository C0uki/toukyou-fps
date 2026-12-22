// 成長と難易度の自己検査: npm test
import assert from 'node:assert';
import { createQuadtree } from '../src/quadtree.js';
import { SKILLS, FINAL_WAVE, wavePoints, canBuy, unlocked, newLevels, playerStats, enemyStats, realism, roster, TYPES, BOSS_EVERY } from '../src/progress.js';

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
assert.equal(enemyStats(1).count, 4); assert.equal(enemyStats(1).hp, 75); assert.equal(enemyStats(1).damage, 6);
for (let w = 1; w < 300; w++) {
  const a = enemyStats(w), b = enemyStats(w + 1);
  assert(b.hp > a.hp && b.damage > a.damage && b.count >= a.count && b.count <= 40, `第${w}波から弱くならない`);
}
const f = enemyStats(FINAL_WAVE);
assert(max.maxHp / f.damage > 15, '第100波でも15発は耐える');
assert(realism(1) === 0 && realism(100) === 1 && realism(1, true) === 1);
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
for (const [k, t] of Object.entries(TYPES)) assert(t.shot || t.melee || t.blast, `${k} に攻撃手段がある`);
console.log('OK', { スキル合計: total, 獲得合計: earned, 第1波: enemyStats(1), 第100波: f, 撃破弾数: [75 / base.damage, f.hp / max.damage].map(Math.ceil) });
