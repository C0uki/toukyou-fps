// 四分木: 混んだ場所ほど細かく区切り、弾の近くにいる敵だけを調べるための入れ物。
// 毎フレーム clear → insert し直す。マスは使い回して確保を避ける
export function createQuadtree({ minX, minZ, maxX, maxZ }, cap = 4, maxDepth = 8) {
  const nodes = [];
  let used = 0;
  function make(x0, z0, x1, z1, depth) {
    const n = nodes[used] ?? (nodes[used] = { items: [] });
    n.x0 = x0; n.z0 = z0; n.x1 = x1; n.z1 = z1; n.depth = depth; n.kids = 0; n.items.length = 0; // kids: 子4つの先頭番号(0=なし)
    return used++;
  }
  function put(i, o) {
    let n = nodes[i];
    while (n.kids) n = nodes[n.kids + (o.x >= (n.x0 + n.x1) / 2 ? 1 : 0) + (o.z >= (n.z0 + n.z1) / 2 ? 2 : 0)];
    n.items.push(o);
    if (n.items.length <= cap || n.depth >= maxDepth) return;
    const mx = (n.x0 + n.x1) / 2, mz = (n.z0 + n.z1) / 2, d = n.depth + 1;
    const k = make(n.x0, n.z0, mx, mz, d);
    make(mx, n.z0, n.x1, mz, d); make(n.x0, mz, mx, n.z1, d); make(mx, mz, n.x1, n.z1, d);
    n.kids = k;
    for (const it of n.items) put(k + (it.x >= mx ? 1 : 0) + (it.z >= mz ? 2 : 0), it);
    n.items.length = 0;
  }
  function find(i, x0, z0, x1, z1, out) {
    const n = nodes[i];
    if (x1 < n.x0 || x0 > n.x1 || z1 < n.z0 || z0 > n.z1) return;
    if (n.kids) { for (let k = 0; k < 4; k++) find(n.kids + k, x0, z0, x1, z1, out); return; }
    for (const o of n.items) if (o.x >= x0 && o.x <= x1 && o.z >= z0 && o.z <= z1) out.push(o);
  }
  const api = {
    clear() { used = 0; make(minX, minZ, maxX, maxZ, 0); },
    insert(o) { put(0, o); },
    // 矩形の中の物を out に入れて返す(out は先に空にする)
    query(x0, z0, x1, z1, out) { out.length = 0; find(0, x0, z0, x1, z1, out); return out; },
  };
  api.clear();
  return api;
}
