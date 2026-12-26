// The invented web app that Browser opens in the demo: node scripts/demo/site.js <port>. One page, this Mac only, no network.
import { createServer } from "node:http";

const KEYS = [["Mobile app", 82, 100], ["Checkout", 64, 100], ["Partner feed", 100, 100], ["Back office", 17, 100]];
const HOURS = [22, 30, 26, 41, 38, 55, 49, 67, 72, 60, 84, 78];

const bar = (n, i) => `<i style="height:${n}%"${i === 10 ? ' class="top"' : ""}></i>`;
const row = ([name, used, limit]) => `<li><b>${name}</b><span>${used} / ${limit}</span><meter max="${limit}" value="${used}"${used === limit ? ' class="full"' : ""}></meter></li>`;
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Acme dashboard</title><link rel="icon" href="data:,"><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font: 15px/1.45 -apple-system, "SF Pro Text", sans-serif; color: #1d1f24; background: #f5f6f8; }
  header { display: flex; align-items: center; gap: 10px; padding: 16px 22px; background: #fff; border-bottom: 1px solid #e3e5ea; font-weight: 600; }
  header s { width: 18px; height: 18px; border-radius: 5px; background: #3f6df6; } header em { margin-left: auto; font-style: normal; font-weight: 400; color: #6b7180; }
  main { padding: 22px; display: grid; gap: 16px; } h1 { font-size: 23px; letter-spacing: -.01em; } p { color: #6b7180; }
  section { background: #fff; border: 1px solid #e3e5ea; border-radius: 12px; padding: 18px; } h2 { font-size: 15px; margin-bottom: 14px; }
  .chart { display: flex; align-items: flex-end; gap: 7px; height: 150px; } .chart i { flex: 1; border-radius: 4px 4px 0 0; background: #c5d3fc; } .chart i.top { background: #3f6df6; }
  ul { list-style: none; display: grid; gap: 14px; } li { display: grid; grid-template-columns: 1fr auto; gap: 5px 12px; } li b { font-weight: 500; } li span { color: #6b7180; }
  meter { grid-column: 1 / -1; width: 100%; height: 8px; appearance: none; background: none; } meter::-webkit-meter-bar { height: 8px; border: 0; border-radius: 4px; background: #e9ebf0; }
  meter::-webkit-meter-optimum-value { border-radius: 4px; background: #3f6df6; } meter.full::-webkit-meter-optimum-value { background: #e0563b; }
</style></head><body><header><s></s>Acme<em>Production</em></header><main>
  <div><h1>API quota</h1><p>100 requests a minute for each key.</p></div>
  <section><h2>Requests in the last hour</h2><div class="chart">${HOURS.map(bar).join("")}</div></section>
  <section><h2>Keys</h2><ul>${KEYS.map(row).join("")}</ul></section>
</main></body></html>`;

createServer((_req, res) => { res.setHeader("content-type", "text/html; charset=utf-8"); res.end(PAGE); }).listen(Number(process.argv[2]), "localhost");
