// 敵の頭脳: フローフィールド(道案内)・コンテキストステアリング(向きの選択)・攻撃トークン(順番待ち)
// 画面に依存しないので node で確かめられる → tools/check.mjs

// フローフィールド。プレイヤーから 1m 格子で道のりを広げ、敵はその坂を下る。
// 計算は step ごとに少しずつ進め、終わったら新しい地図に差し替える(1フレームに重さを集めない)
export function createFlow(box, blocked, clear, R = 210) {
  const W = Math.ceil(box.maxX - box.minX), H = Math.ceil(box.maxZ - box.minZ);
  const pass = new Uint8Array(W * H); // 0=未調査 1=通れる 2=通れない
  let cur = new Uint16Array(W * H), nxt = new Uint16Array(W * H); // 道のり+1。0=道なし
  const q = new Int32Array((2 * R + 1) ** 2);
  let qh = 0, qt = 0, x0 = 0, x1 = 0, z0 = 0, z1 = 0, running = false, loose = 5, from = -1, done = -1; // from=作りかけの地図の出発点 done=できあがった地図の出発点
  const ix = (x) => Math.min(W - 1, Math.max(0, Math.floor(x - box.minX)));
  const iz = (z) => Math.min(H - 1, Math.max(0, Math.floor(z - box.minZ)));
  const visit = (x, z, d) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return;
    const c = x + z * W;
    if (nxt[c]) return;
    if (!pass[c]) pass[c] = blocked(box.minX + x + 0.5, box.minZ + z + 0.5, clear) ? 2 : 1;
    // プレイヤーは壁に 0.4m まで寄れる。周り(loose)は壁の中でなければ通し、道が出発点で途切れないようにする
    if (pass[c] === 2 && (d > loose || blocked(box.minX + x + 0.5, box.minZ + z + 0.5, 0.1))) return;
    nxt[c] = d; q[qt++] = c;
  };
  // 周囲8マスで一番道のりの短いマス。角を斜めに横切る動きは除く
  const down = (c) => {
    const x = c % W, z = (c - x) / W, here = cur[c];
    let best = c, bd = here || 65535;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dz) || x + dx < 0 || x + dx >= W || z + dz < 0 || z + dz >= H) continue;
      const n = c + dx + dz * W;
      if (!cur[n] || cur[n] >= bd) continue;
      if (here && dx && dz && (!cur[c + dx] || !cur[c + dz * W])) continue;
      best = n; bd = cur[n];
    }
    return best;
  };
  // (x, z) からマス c まで、道のあるマスだけを通って行けるか
  const clearTo = (x, z, c) => {
    const cx = c % W, tx = box.minX + cx + 0.5, tz = box.minZ + (c - cx) / W + 0.5, n = Math.ceil(Math.hypot(tx - x, tz - z) * 4);
    for (let i = 1; i < n; i++) if (!cur[ix(x + (tx - x) * i / n) + iz(z + (tz - z) * i / n) * W]) return false;
    return true;
  };
  return {
    step(px, pz, n) {
      if (!running) {
        const x = ix(px), z = iz(pz);
        from = x + z * W;
        if (from === done) return; // 同じマスにいる間は、作り直しても同じ地図になる
        x0 = Math.max(0, x - R); x1 = Math.min(W - 1, x + R); z0 = Math.max(0, z - R); z1 = Math.min(H - 1, z + R);
        nxt.fill(0); qh = 0; qt = 0; running = true;
        nxt[from] = 1; q[qt++] = from;
      }
      while (n-- > 0 && qh < qt) {
        const c = q[qh++], x = c % W, z = (c - x) / W, d = nxt[c] + 1;
        visit(x + 1, z, d); visit(x - 1, z, d); visit(x, z + 1, d); visit(x, z - 1, d);
      }
      if (qh < qt) return;
      running = false;
      if (qt < 500 && loose < 40) { loose *= 3; return; } // 細い路地で途切れた。通す範囲を広げてやり直す
      loose = 5; done = from; [cur, nxt] = [nxt, cur];
    },
    // 道のり(m)。道がなければ 0
    dist: (x, z) => cur[ix(x) + iz(z) * W],
    // まっすぐ行ける範囲で4マス先までを目指す向き。道がなければ false
    dir(x, z, out) {
      let c = ix(x) + iz(z) * W;
      if (!cur[c] && (c = down(c), !cur[c])) return false;
      c = down(c);
      for (let i = 0; i < 3; i++) { const n = down(c); if (!clearTo(x, z, n)) break; c = n; }
      const cx = c % W, dx = box.minX + cx + 0.5 - x, dz = box.minZ + (c - cx) / W + 0.5 - z, l = Math.hypot(dx, dz);
      if (l < 1e-3) return false;
      out.x = dx / l; out.z = dz / l;
      return true;
    },
  };
}

// コンテキストステアリング。16方向それぞれに「行きたさ」と「危なさ」を付け、差が一番大きい向きを選ぶ
// wants=[x, z, 強さ, ...] 向きは長さ1   danger(x, z)=その向きの危なさ   out=前回の向き(ふらつき防止に少し優遇)
const DIRS = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
export function steer(wants, danger, out) {
  let best = 0.05, bx = 0, bz = 0;
  for (const [x, z] of DIRS) {
    let s = 0;
    for (let i = 0; i < wants.length; i += 3) s += wants[i + 2] * Math.max(0, wants[i] * x + wants[i + 1] * z);
    if (s <= 0) continue;
    s += 0.12 * (x * out.x + z * out.z) - danger(x, z);
    if (s > best) { best = s; bx = x; bz = z; }
  }
  out.x = bx; out.z = bz;
}

// 攻撃トークン。同じ種類の攻撃を同時にできる数を絞る。持ち主を毎回数えるので、倒れた敵の分は自然に戻る
export function takeToken(e, kind, max, time, enemies) {
  if (e.token === kind) return true;
  let n = 0;
  for (const o of enemies) if (o.active && o.token === kind) n++;
  if (n >= max) return false;
  e.token = kind; e.tokenT = time;
  return true;
}
