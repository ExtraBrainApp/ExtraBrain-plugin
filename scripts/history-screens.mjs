import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { meetings } from "../fixtures/history/meetings.mjs";

const output = process.argv[2];
if (!output)
  throw Error("Provide an output directory for the synthetic screenshots.");
mkdirSync(output, { recursive: true });
const font = readFileSync(new URL("../assets/brand/geist-latin.woff2", import.meta.url)).toString("base64");
const css = `
@font-face{font-family:Geist;font-weight:400 900;src:url(data:font/woff2;base64,${font}) format("woff2")}
*{box-sizing:border-box}body{margin:0;background:#f6f7f9;color:#0f1720;font:22px Geist,-apple-system,BlinkMacSystemFont,sans-serif}
main{height:810px;padding:40px 64px 30px;display:flex;flex-direction:column}
header,footer{display:flex;align-items:center;justify-content:space-between}
header{font-size:18px;color:#4a5563;padding-bottom:18px;border-bottom:1px solid #dce0e5}
header b{font-weight:650;color:#0f1720} .product{flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;gap:9px;padding:4px 0 12px}.product img{flex:1;min-height:0;max-width:100%;object-fit:contain;border-radius:9px}.product p{color:#4a5563;font-size:18px} footer{margin-top:auto;padding-top:15px;font-size:16px;color:#566170;border-top:1px solid #dce0e5}
h1,h2,h3,p{margin:0}.category{font-size:20px;margin-top:29px;color:#4f46c8}h1{font-size:67px;line-height:1.08;letter-spacing:-3px;font-weight:640;margin:8px 0 20px}
.plate{flex:1;min-height:0;margin-bottom:20px;display:flex;flex-direction:column;justify-content:center;background:#fff;border:1px solid #dce0e5;border-radius:22px;padding:28px 35px}
.agenda{display:grid;gap:12px;margin-top:24px}.agenda div{display:flex;gap:26px;align-items:center;padding-block:10px;border-top:1px solid #dce0e5}.agenda time{color:#4f46c8;font-variant-numeric:tabular-nums}.agenda strong{font-weight:560}
.cover p{font-size:28px;line-height:1.3;font-weight:540}
.chart{height:260px;display:flex;align-items:flex-end;border-bottom:1px solid #a8b3c0;background:repeating-linear-gradient(to top,transparent 0 63px,#eef1f5 64px 65px);gap:44px;padding:0 45px;margin-top:22px}
.bar{flex:1;background:#8077e8;border-radius:8px 8px 0 0;position:relative}.bar span{position:absolute;top:-42px;left:0;font-size:30px;font-weight:600}
.labels{display:flex;padding:12px 45px;gap:44px}.labels b{flex:1;font-size:18px}.note{font-size:21px;color:#4a5563}
.row{display:grid;grid-template-columns:100px 1fr 1.6fr;gap:22px;padding:24px 0;border-bottom:1px solid #dce0e5;align-items:center}
.row:last-child{border:0}.row b{font-size:31px}.row i,.route small{font-style:normal;color:#4f46c8}.row span{font-size:25px;line-height:1.4}
.route{display:flex;align-items:stretch;gap:14px}.stop{flex:1;background:#f6f7f9;padding:25px;border-radius:16px}.stop h3{margin:20px 0 12px;font-size:33px}.arrow{align-self:center;color:#566170}
.desks{display:grid;grid-template-columns:1fr 1fr;gap:22px}.desk{border:1px solid #dce0e5;padding:24px;border-radius:16px}.desk h3{font-size:35px;margin-bottom:18px}.seat{padding:9px 0;border-top:1px solid #dce0e5;color:#4a5563}
`;
const esc = (text) =>
  String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function plate(kind, data, meeting) {
  if (kind === "product") {
    return `<div class="plate cover"><p>${esc(data[1])}</p><p class="note">Fictional workshop exercise · extrabrain.app/help</p></div>`;
  }
  if (kind === "cover")
    return `<div class="plate cover"><p>${esc(data[0])}</p><div class="agenda">${meeting.screens.slice(1).map(([stamp,,title]) => `<div><time>${esc(stamp)}</time><strong>${esc(title)}</strong></div>`).join("")}</div></div>`;
  if (kind === "chart") {
    const values = data[1].split("|").map(Number),
      maximum = Math.max(...values);
    return `<div class="plate"><p class="note">${esc(data[2])}</p><div class="chart">${values.map((v) => `<div class="bar" style="height:${(v / maximum) * 80}%"><span>${v}</span></div>`).join("")}</div><div class="labels">${data[0]
      .split("|")
      .map((v) => `<b>${esc(v)}</b>`)
      .join("")}</div></div>`;
  }
  if (kind === "route") {
    const caption = data[1].split("|");
    return `<div class="plate"><div class="route">${data[0]
      .split("|")
      .map(
        (v, i) =>
          `<section class="stop"><small>0${i + 1}</small><h3>${esc(v)}</h3><p>${esc(caption[i])}</p></section>`,
      )
      .join('<b class="arrow">→</b>')}</div></div>`;
  }
  if (kind === "grid")
    return `<div class="plate"><div class="desks">${data[0]
      .split("|")
      .map(
        (v, i) =>
          `<section class="desk"><h3>${esc(v)}</h3>${["A", "B", "C", "D"].map((letter, n) => `<div class="seat">Seat ${i + 1}${letter} · ${["Intake", "Handoff", "Queue review", "Escalation"][n]}</div>`).join("")}</section>`,
      )
      .join(
        "",
      )}</div><p class="note" style="margin-top:20px">${esc(data[1])}</p></div>`;
  return `<div class="plate"><div class="rows">${data
    .map((v) => {
      const [key, title, value] = v.split("|");
      return `<div class="row"><i>${esc(key)}</i><b>${esc(title)}</b><span>${esc(value)}</span></div>`;
    })
    .join("")}</div></div>`;
}
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 810 },
  });
  for (const m of meetings) {
    for (const [i, [time, type, title, ...data]] of m.screens.entries()) {
      await page.setContent(
        `<style>${css}</style><main><header><b>ExtraBrain</b><span>${esc(m.theme)}</span></header><p class="category">${esc(m.title)}</p><h1>${esc(title)}</h1>${plate(type, data, m)}<footer><span>Workshop materials</span><span>${time} &nbsp; / &nbsp; Sheet ${i + 1}</span></footer></main>`,
      );
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: join(output, `${m.key}-${i + 1}.jpg`),
        type: "jpeg",
        quality: 88,
      });
    }
  }
} finally {
  await browser.close();
}
