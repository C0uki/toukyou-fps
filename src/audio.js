// WebAudio で合成する効果音とドローンBGM(音声ファイルは使わない)
let ctx = null;
let out = null;
let noise = null;

// 最初のクリックで呼ぶ(ブラウザは操作なしに音を鳴らせない)
export function initAudio() {
  if (ctx) { ctx.resume(); return; }
  ctx = new AudioContext();
  const comp = ctx.createDynamicsCompressor();
  comp.connect(ctx.destination);
  out = ctx.createGain();
  out.gain.value = 0.8;
  out.connect(comp);
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  startDrone();
}

function lfo(freq, depth, target) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.value = depth;
  o.connect(g).connect(target);
  o.start();
}

// 物寂しくて少し怖い低いドローン
function startDrone() {
  const bus = ctx.createGain();
  bus.gain.value = 0;
  bus.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 6);
  bus.connect(out);

  // 低音: わずかにずらした鋸波2本 + 5度上の正弦波を、ゆっくり揺れるローパスに通す
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 160;
  lp.Q.value = 7;
  lp.connect(bus);
  lfo(0.04, 90, lp.frequency);
  for (const [f, type, v] of [[41.2, 'sawtooth', 0.35], [41.45, 'sawtooth', 0.35], [61.8, 'sine', 0.3], [30.9, 'sine', 0.4]]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.value = v;
    o.connect(g).connect(lp);
    o.start();
  }

  // 高いところで短2度がうなる(不安感)。ゆっくり出たり消えたりする
  const hi = ctx.createGain();
  hi.gain.value = 0.012;
  hi.connect(bus);
  lfo(0.03, 0.012, hi.gain);
  for (const f of [622.3, 659.3]) {
    const o = ctx.createOscillator();
    o.frequency.value = f;
    o.connect(hi);
    o.start();
  }

  // 風のようなノイズ
  const n = ctx.createBufferSource();
  n.buffer = noise;
  n.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 380;
  bp.Q.value = 0.8;
  lfo(0.07, 200, bp.frequency);
  const ng = ctx.createGain();
  ng.gain.value = 0.06;
  lfo(0.11, 0.04, ng.gain);
  n.connect(bp).connect(ng).connect(bus);
  n.start();
}

// ノイズを一瞬鳴らす共通処理
function burst(freq, q, vol, dur, type = 'bandpass') {
  const t = ctx.currentTime;
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur);
}

function tone(type, f0, f1, vol, dur, delay = 0) {
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function sfxShot() {
  if (!ctx) return;
  burst(1400, 0.7, 0.5, 0.12);
  burst(300, 0.5, 0.4, 0.2, 'lowpass');
  tone('sine', 140, 40, 0.5, 0.15);
}

// 遠くの敵の銃声。距離で小さくこもる
export function sfxEnemyShot(dist) {
  if (!ctx) return;
  const v = Math.max(0.04, 0.35 - dist / 600);
  burst(Math.max(300, 1600 - dist * 6), 0.6, v, 0.18);
}

export function sfxHurt() {
  if (!ctx) return;
  tone('square', 180, 60, 0.25, 0.22);
  burst(800, 1.5, 0.3, 0.1);
}

export function sfxHit(kill) {
  if (!ctx) return;
  tone('sine', kill ? 880 : 1400, kill ? 220 : 1200, 0.12, kill ? 0.35 : 0.05);
}

export function sfxScan() {
  if (!ctx) return;
  tone('sine', 200, 1600, 0.25, 0.6);
  // 反響するピン
  for (let i = 0; i < 4; i++) tone('sine', 1320, 1300, 0.18 / (i + 1), 0.5, 0.15 + i * 0.35);
}

export function sfxReload() {
  if (!ctx) return;
  burst(2500, 4, 0.2, 0.04);
  setTimeout(() => burst(1800, 4, 0.25, 0.05), 1200);
}

export function sfxEmpty() {
  if (!ctx) return;
  burst(3000, 6, 0.15, 0.03);
}

// タナトスの鳴き声。size が大きいほど低く長い
export function sfxCry(size, dist) {
  if (!ctx) return;
  const v = Math.max(0.03, 0.3 - dist / 500), f = 420 / size;
  tone('sawtooth', f, f * 0.35, v * 0.5, 0.35 * size);
  tone('sawtooth', f * 1.06, f * 0.3, v * 0.4, 0.4 * size);
  burst(f * 3, 3, v, 0.3 * size);
}

export function sfxBlast(dist) {
  if (!ctx) return;
  const v = Math.max(0.05, 0.8 - dist / 120);
  burst(260, 0.4, v, 0.6, 'lowpass');
  tone('sine', 90, 28, v * 0.7, 0.5);
}

export function sfxRadio() {
  if (!ctx) return;
  burst(2200, 2, 0.08, 0.12);
  tone('sine', 1100, 1090, 0.05, 0.08, 0.12);
}

// 地下鉄: こもった走行音とレールの継ぎ目。最後は遅くなって止まる
export function sfxTrain(sec) {
  if (!ctx) return;
  const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise; s.loop = true;
  f.type = 'lowpass';
  f.frequency.setValueAtTime(120, t);
  f.frequency.linearRampToValueAtTime(420, t + sec * 0.3);
  f.frequency.setValueAtTime(420, t + sec * 0.7);
  f.frequency.linearRampToValueAtTime(90, t + sec);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.45, t + sec * 0.25);
  g.gain.setValueAtTime(0.45, t + sec * 0.75);
  g.gain.linearRampToValueAtTime(0.0001, t + sec);
  s.connect(f).connect(g).connect(out);
  s.start(t); s.stop(t + sec);
  for (let k = 0.6, gap = 1.1; k < sec - 0.5; k += gap) {
    gap = k < sec * 0.3 ? Math.max(0.55, gap * 0.85) : k > sec * 0.7 ? gap * 1.25 : gap;
    for (const d of [0, 0.13]) tone('triangle', 110, 55, 0.22, 0.09, k + d);
  }
  tone('sine', 880, 878, 0.08, 0.5, sec); tone('sine', 660, 658, 0.08, 0.8, sec + 0.35); // 到着の合図
}
