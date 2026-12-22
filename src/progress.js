// 成長と難易度の計算だけを置く(画面に依存しないので node で確かめられる → tools/check.mjs)
export const FINAL_WAVE = 100;

export const PARTS = { head: '頭部センサー', arm: '右腕 銃ユニット', body: '胴体フレーム', legs: '脚部アクチュエータ' };

// fx(lv) は画面に出す「今の値」
export const SKILLS = [
  { id: 'cool', part: 'head', name: 'スキャン再充填', max: 5, fx: (l) => `${(8 - l).toFixed(0)}秒` },
  { id: 'reveal', part: 'head', name: '熱源の追跡時間', max: 5, fx: (l) => `${5 + l}秒` },
  { id: 'speed', part: 'legs', name: '移動速度', max: 5, fx: (l) => `+${l * 6}%` },
  { id: 'damage', part: 'arm', name: '火力', max: 10, fx: (l) => `+${l * 20}%` },
  { id: 'rate', part: 'arm', name: '連射速度', max: 5, fx: (l) => `+${l * 10}%` },
  { id: 'mag', part: 'arm', name: '装弾数', max: 5, fx: (l) => `${30 + l * 10}発` },
  { id: 'reload', part: 'arm', name: 'リロード時間', max: 5, fx: (l) => `${(1.5 * (1 - l * 0.12)).toFixed(1)}秒` },
  { id: 'armor', part: 'body', name: '最大耐久', max: 10, fx: (l) => `${100 + l * 20}` },
  { id: 'repair', part: 'body', name: '自己修復', max: 6, fx: (l) => `毎秒${(l * 0.5).toFixed(1)}` },
];

export const newLevels = () => Object.fromEntries(SKILLS.map((s) => [s.id, 0]));
// レベル lv から次へ上げるのに必要なポイント(1,1,1,2,2,2,3,3,3,4)
export const cost = (lv) => 1 + Math.floor(lv / 3);

export const playerStats = (l) => ({
  scanCd: 8 - l.cool, reveal: 5 + l.reveal, speed: 1 + l.speed * 0.06,
  damage: 34 * (1 + l.damage * 0.2), fireInterval: 0.1 / (1 + l.rate * 0.1),
  mag: 30 + l.mag * 10, reload: 1.5 * (1 - l.reload * 0.12),
  maxHp: 100 + l.armor * 20, repair: l.repair * 0.5,
});

// 第1波は従来と同じ強さ。そこから100波かけてゆるやかに上がり、エンドレスではそのまま上がり続ける
export function enemyStats(w) {
  const n = w - 1;
  return {
    count: Math.min(40, 4 + Math.floor(n * 0.22)),
    hp: 75 + n * 6,
    speed: Math.min(6.5, 2.95 + n * 0.036),
    damage: 6 + n * 0.08,
    fireInterval: Math.max(1.2, 1.9 - n * 0.006),
    aim: Math.min(1.3, 0.9 + n * 0.003),
  };
}

// 街のリアルさ 0(線画)..1(実景)
export const realism = (wave, endless) => (endless ? 1 : Math.min(1, Math.max(0, (wave - 1) / (FINAL_WAVE - 1))));

// ---------------------------------------------------------------
// 地球外生命体「タナトス」の種類。hp・speed・damage・interval は enemyStats に掛ける倍率
//   from=初めて出る波  weight=出やすさ  stop=近づくのをやめる距離  rad=当たり半径
//   hits=当たり球 [横, 高さ, 前, 半径, 弱点か]  eye=視線と発射の高さ
// ---------------------------------------------------------------
export const TYPES = {
  walker: { name: '徘徊種', note: '離れて撃ってくる', from: 1, weight: 5, hp: 1, speed: 1, damage: 1, interval: 1, stop: 10, rad: 0.4, eye: 1.6, score: 100,
    hits: [[0, 1.45, 0, 0.36], [0, 0.8, 0, 0.34], [0, 2.0, 0.2, 0.25, 1]] },
  runner: { name: '疾走種', note: '素早く、爪で襲う', from: 6, weight: 3, hp: 0.5, speed: 1.9, damage: 1.2, interval: 0.6, melee: 2.2, stop: 1.4, rad: 0.5, eye: 0.9, score: 80,
    hits: [[0, 0.9, 0, 0.45], [0, 0.85, -0.5, 0.36], [0, 0.85, 0.85, 0.27, 1]] },
  burster: { name: '炸裂種', note: '近づいて破裂する。離れて撃て', from: 12, weight: 2, hp: 0.7, speed: 1.35, damage: 4, blast: 6, stop: 1.5, rad: 0.5, eye: 1.2, score: 120,
    hits: [[0, 1.25, 0, 0.66], [0, 1.15, 0.68, 0.22, 1]] },
  flyer: { name: '飛翔種', note: '頭上から撃ってくる', from: 18, weight: 2, hp: 0.6, speed: 1.2, damage: 0.7, interval: 0.9, stop: 20, rad: 0.6, fly: 6, eye: 0, score: 130,
    hits: [[0, 0, 0, 0.55], [0, -0.05, 0.5, 0.26, 1]] },
  brute: { name: '重殻種', note: '硬い殻。頭を狙え', from: 32, weight: 1, hp: 3.5, speed: 0.6, damage: 2, interval: 1.6, stop: 14, rad: 0.9, eye: 2.0, score: 300,
    hits: [[0, 2.1, -0.1, 0.9], [0, 1.1, 0, 0.7], [0, 1.95, 0.95, 0.4, 1]] },
  reaper: { name: '刈取種', note: '群れを率いる大型個体。胸の核を撃て', boss: true, weight: 0, hp: 25, speed: 0.8, damage: 2, interval: 0.6, stop: 13, rad: 1.4, eye: 4.6, score: 3000,
    hits: [[0, 4.2, 0, 0.95], [0, 2.7, 0, 0.8], [0, 1.2, 0, 0.9], [0, 5.75, 0.25, 0.55, 1], [0, 4.2, 0.75, 0.5, 1]] },
};
export const BOSS_EVERY = 25;

// その波に出す種類の並び。大型の波は先頭が刈取種、新種が初めて出る波は必ず1体入れる
export function roster(wave, rnd = Math.random) {
  const list = [];
  if (wave % BOSS_EVERY === 0) list.push('reaper');
  const open = Object.keys(TYPES).filter((k) => TYPES[k].weight > 0 && TYPES[k].from <= wave);
  for (const k of open) if (TYPES[k].from === wave) list.push(k);
  const sum = open.reduce((s, k) => s + TYPES[k].weight, 0);
  while (list.length < enemyStats(wave).count) {
    let r = rnd() * sum;
    list.push(open.find((k) => (r -= TYPES[k].weight) < 0) ?? open[0]);
  }
  return list;
}
