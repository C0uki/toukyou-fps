// PLATEAU CityGML (bldg) → 建物の足元ポリゴンと高さだけの軽い JSON
// 使い方: node tools/extract.mjs <街>  渋谷なら shibuya を付ける (data/raw/<街>/*_bldg.gml を読み、public/<街>.json を書く)
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';

import { STAGES } from '../src/stages.js';

const { id, lat, lon, brick } = STAGES.find((s) => s.id === process.argv[2]);
const ORIGIN = { lat, lon };
const BOX = { minX: -1000, maxX: 600, minZ: -650, maxZ: 550 }; // 西=-x, 北=-z (m)
const M_LAT = 111320, M_LON = 111320 * Math.cos(ORIGIN.lat * Math.PI / 180);

const toXZ = (lat, lon) => [(lon - ORIGIN.lon) * M_LON, -(lat - ORIGIN.lat) * M_LAT];
const r1 = v => Math.round(v * 10) / 10;

function firstRing(chunk, tag) {
  const i = chunk.indexOf(tag);
  if (i < 0) return null;
  const m = chunk.slice(i).match(/<gml:posList>([^<]+)<\/gml:posList>/);
  return m ? m[1].trim().split(/\s+/).map(Number) : null;
}

const buildings = [];
for (const f of readdirSync(`data/raw/${id}`).filter(f => f.endsWith('_bldg.gml'))) {
  const parts = readFileSync(`data/raw/${id}/${f}`, 'utf8').split('<bldg:Building gml:id=').slice(1);
  for (const c of parts) {
    const hm = c.match(/<bldg:measuredHeight[^>]*>([\d.]+)</);
    let pos = firstRing(c, '<bldg:lod0RoofEdge') || firstRing(c, '<bldg:lod0FootPrint') || firstRing(c, '<bldg:lod1Solid');
    if (!pos) continue;
    let h = hm ? +hm[1] : 0;
    if (!h || h < 2) h = 6; // ponytail: 高さ不明は 6m 扱い
    const pts = [];
    for (let i = 0; i + 2 < pos.length; i += 3) pts.push(toXZ(pos[i], pos[i + 1]));
    if (pts.length > 1) pts.pop(); // 閉じ点を除く
    if (pts.length < 3) continue;
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    if (cx < BOX.minX || cx > BOX.maxX || cz < BOX.minZ || cz > BOX.maxZ) continue;
    if (brick && Math.hypot(cx - brick[0], cz - brick[1]) < brick[2]) h = brick[3];
    buildings.push({ h: r1(h), p: pts.flat().map(r1) });
  }
}
mkdirSync('public', { recursive: true });
writeFileSync(`public/${id}.json`, JSON.stringify({ origin: ORIGIN, box: BOX, source: '国土交通省 Project PLATEAU', buildings }));
console.log(id, 'buildings:', buildings.length, 'max h:', Math.max(...buildings.map(b => b.h)));
