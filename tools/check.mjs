// 成長と難易度の自己検査: npm test
import assert from 'node:assert';
import { SKILLS, FINAL_WAVE, cost, newLevels, playerStats, enemyStats, realism, roster, TYPES, BOSS_EVERY } from '../src/progress.js';

const total = SKILLS.reduce((s, k) => { for (let l = 0; l < k.max; l++) s += cost(l); return s; }, 0);
assert(total <= FINAL_WAVE - 1, `最終波までに全スキルを取り切れる: ${total}`);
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
console.log('OK', { スキル合計: total, 第1波: enemyStats(1), 第100波: f, 撃破弾数: [75 / base.damage, f.hp / max.damage].map(Math.ceil) });
