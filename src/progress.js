// 成長と難易度の計算だけを置く(画面に依存しないので node で確かめられる → tools/check.mjs)
export const FINAL_WAVE = 100; // 1つの街の波の数。波は街をまたいで通算で数え、強さもそのまま上がり続ける
export const stageWave = (wave) => (wave < 1 ? 0 : ((wave - 1) % FINAL_WAVE) + 1); // 通算の波 → その街での波

// 波を制圧したときのポイント。10波ごとに1ずつ増える(1〜10波=1, 11〜20波=2 …)
export const wavePoints = (wave) => 1 + Math.floor((wave - 1) / 10);

// 効果の種類。fx(段階の合計) は画面に出す値
export const EFFECTS = {
  cool: { name: 'スキャン再充填', fx: (l) => `${8 - l}秒` },
  reveal: { name: '熱源の追跡', fx: (l) => `${5 + l}秒` },
  damage: { name: '火力', fx: (l) => `+${l * 20}%` },
  rate: { name: '連射速度', fx: (l) => `+${l * 10}%` },
  mag: { name: '装弾数', fx: (l) => `${30 + l * 10}発` },
  reload: { name: 'リロード', fx: (l) => `${(1.5 * (1 - l * 0.12)).toFixed(1)}秒` },
  armor: { name: '最大耐久', fx: (l) => `${100 + l * 20}` },
  repair: { name: '自己修復', fx: (l) => `毎秒${(l * 0.5).toFixed(1)}` },
  speed: { name: '移動速度', fx: (l) => `+${l * 6}%` },
};

// スキルツリー。need の節を1段階でも取ると開く(null は最初から開いている)
// cost は1段階あたり。col・row は画面での位置
const node = (id, part, stat, tier, max, cost, need, col, row) => ({ id, part, stat, name: EFFECTS[stat].name + tier, max, cost, need, col, row });
export const SKILLS = [
  node('cool1', 'head', 'cool', ' I', 3, 2, null, 0, 0),
  node('reveal1', 'head', 'reveal', ' I', 3, 3, 'cool1', 1, 0),
  node('cool2', 'head', 'cool', ' II', 2, 14, 'reveal1', 2, 0),
  node('reveal2', 'head', 'reveal', ' II', 2, 18, 'cool2', 3, 0),
  node('damage1', 'arm', 'damage', ' I', 4, 1, null, 0, 1.5),
  node('rate1', 'arm', 'rate', ' I', 3, 2, 'damage1', 1, 1),
  node('damage2', 'arm', 'damage', ' II', 3, 8, 'rate1', 2, 1),
  node('rate2', 'arm', 'rate', ' II', 2, 20, 'damage2', 3, 1),
  node('damage3', 'arm', 'damage', ' III', 3, 28, 'rate2', 4, 1),
  node('mag1', 'arm', 'mag', ' I', 3, 2, 'damage1', 1, 2),
  node('reload', 'arm', 'reload', '', 5, 5, 'mag1', 2, 2),
  node('mag2', 'arm', 'mag', ' II', 2, 14, 'reload', 3, 2),
  node('armor1', 'body', 'armor', ' I', 4, 1, null, 0, 3),
  node('repair1', 'body', 'repair', ' I', 3, 4, 'armor1', 1, 3),
  node('armor2', 'body', 'armor', ' II', 3, 8, 'repair1', 2, 3),
  node('repair2', 'body', 'repair', ' II', 3, 18, 'armor2', 3, 3),
  node('armor3', 'body', 'armor', ' III', 3, 28, 'repair2', 4, 3),
  node('speed1', 'legs', 'speed', ' I', 3, 2, null, 0, 4),
  node('speed2', 'legs', 'speed', ' II', 2, 15, 'speed1', 1, 4),
];

export const newLevels = () => Object.fromEntries(SKILLS.map((k) => [k.id, 0]));
export const unlocked = (k, levels) => !k.need || levels[k.need] > 0;
export const canBuy = (k, levels, points) => unlocked(k, levels) && levels[k.id] < k.max && points >= k.cost;
// 同じ効果の節を合計した段階
export const statLevel = (stat, levels) => SKILLS.reduce((n, k) => n + (k.stat === stat ? levels[k.id] : 0), 0);

export function playerStats(levels) {
  const l = {};
  for (const stat in EFFECTS) l[stat] = statLevel(stat, levels);
  return {
    scanCd: 8 - l.cool, reveal: 5 + l.reveal, speed: 1 + l.speed * 0.06,
    damage: 34 * (1 + l.damage * 0.2), fireInterval: 0.1 / (1 + l.rate * 0.1),
    mag: 30 + l.mag * 10, reload: 1.5 * (1 - l.reload * 0.12),
    maxHp: 100 + l.armor * 20, repair: l.repair * 0.5,
  };
}

// 第1波から手応えを出し、100波かけてゆるやかに上がる。エンドレスではそのまま上がり続ける
export function enemyStats(w) {
  const n = w - 1;
  return {
    count: Math.min(40, 6 + Math.floor(n * 0.2)),
    hp: 90 + n * 5.85,
    speed: Math.min(6.5, 3.8 + n * 0.027),
    damage: 9 + n * 0.05,
    fireInterval: Math.max(1.2, 1.5 - n * 0.002),
    aim: Math.min(1.3, 1.1 + n * 0.001),
    // 同時に攻撃できる数(攻撃トークン)。大型は数に入らない
    tokens: { shot: Math.min(8, 3 + Math.floor(n / 25)), melee: Math.min(5, 2 + Math.floor(n / 40)), rush: Math.min(5, 2 + Math.floor(n / 40)) },
  };
}

// 街のリアルさ 0(線画)..1(実景)。街ごとに線画から始まる
export const realism = (wave, endless) => (endless ? 1 : Math.max(0, (stageWave(wave) - 1) / (FINAL_WAVE - 1)));

// ---------------------------------------------------------------
// 地球外生命体「タナトス」の種類。hp・speed・damage・interval は enemyStats に掛ける倍率
//   from=初めて出る波  weight=出やすさ  stop=保つ距離  rad=当たり半径
//   hits=当たり球 [横, 高さ, 前, 半径, 弱点か]  eye=視線と発射の高さ
//   動き: orbit=横へ回り込む強さ  wait=攻撃の番を待つ距離  zig=左右に振れながら詰める  behind=背中側へ回る  press=下がらず押してくる
// ---------------------------------------------------------------
export const TYPES = {
  walker: { name: '徘徊種', note: '離れて撃ってくる', from: 1, weight: 5, hp: 1, speed: 1, damage: 1, interval: 1, stop: 10, orbit: 0.8, rad: 0.4, eye: 1.6, shot: { speed: 42, size: 0.3, color: [1, 0.22, 0.5] }, score: 100,
    hits: [[0, 1.45, 0, 0.36], [0, 0.8, 0, 0.34], [0, 2.0, 0.2, 0.25, 1]] },
  runner: { name: '疾走種', note: '素早く、爪で襲う', from: 6, weight: 3, hp: 0.5, speed: 1.9, damage: 1.2, interval: 0.6, melee: 2.2, stop: 1.4, wait: 9, orbit: 0.9, zig: 0.9, rad: 0.5, eye: 0.9, score: 80,
    hits: [[0, 0.9, 0, 0.45], [0, 0.85, -0.5, 0.36], [0, 0.85, 0.85, 0.27, 1]] },
  burster: { name: '炸裂種', note: '近づいて破裂する。離れて撃て', from: 12, weight: 2, hp: 0.7, speed: 1.35, damage: 4, blast: 6, stop: 1.5, wait: 14, orbit: 0.5, press: true, rad: 0.5, eye: 1.2, score: 120,
    hits: [[0, 1.25, 0, 0.66], [0, 1.15, 0.68, 0.22, 1]] },
  flyer: { name: '飛翔種', note: '頭上から撃ってくる', from: 18, weight: 2, hp: 0.6, speed: 1.2, damage: 0.7, interval: 0.9, stop: 18, orbit: 1, behind: true, rad: 0.6, fly: 6, eye: 0, shot: { speed: 36, size: 0.26, color: [1, 0.72, 0.1] }, score: 130,
    hits: [[0, 0, 0, 0.55], [0, -0.05, 0.5, 0.26, 1]] },
  brute: { name: '重殻種', note: '硬い殻。頭を狙え', from: 32, weight: 1, hp: 3.5, speed: 0.6, damage: 2, interval: 1.6, stop: 6, orbit: 0.3, press: true, rad: 0.9, eye: 2.0, shot: { speed: 28, size: 0.6, color: [1, 0.42, 0.1] }, score: 300,
    hits: [[0, 2.1, -0.1, 0.9], [0, 1.1, 0, 0.7], [0, 1.95, 0.95, 0.4, 1]] },
  reaper: { name: '刈取種', note: '群れを率いる大型個体。胸の核を撃て', boss: true, weight: 0, hp: 25, speed: 0.8, damage: 2, interval: 0.6, stop: 13, orbit: 0.6, rad: 1.4, eye: 4.6, shot: { speed: 50, size: 0.45, color: [1, 0.15, 0.4] }, score: 3000,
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
