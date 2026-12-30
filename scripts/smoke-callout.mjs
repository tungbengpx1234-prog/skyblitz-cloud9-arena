// Headless Chromium smoke of the built CALLOUT pages (vite preview on localhost:4187).
// Usage: node scripts/smoke-callout.mjs <outDir> [baseUrl]
import { chromium } from "playwright-core";
import fs from "node:fs";
const out = process.argv[2] ?? "smoke-shots";
const base = process.argv[3] ?? "http://localhost:4187";
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const shooter = await ctx.newPage();
const caller = await ctx.newPage();
const logs = [];
const requests = [];
shooter.on("pageerror", (e) => logs.push(`shooter pageerror ${e.message}`));
caller.on("pageerror", (e) => logs.push(`caller pageerror ${e.message}`));
shooter.on("request", (r) => requests.push(r.url()));
const shooterTraffic = [];
// Capture BroadcastChannel payloads delivered to the Shooter page.
await shooter.addInitScript(() => {
  window.__bc = [];
  const Orig = window.BroadcastChannel;
  window.BroadcastChannel = class extends Orig {
    constructor(name) {
      super(name);
      this.addEventListener("message", (ev) => window.__bc.push(JSON.stringify(ev.data)));
    }
  };
});
await shooter.goto(`${base}/callout-shooter.html`);
await caller.goto(`${base}/callout-caller.html`);
await caller.waitForTimeout(1500);
const tStart = Date.now();
await caller.click("#start-match-btn");
await caller.waitForTimeout(500);
await caller.screenshot({ path: `${out}/01-caller-role-line.png` });
await shooter.screenshot({ path: `${out}/02-shooter-role-line.png` });
console.log("ROLE caller:", (await caller.textContent("#caller-role-line"))?.trim());
console.log("ROLE shooter:", (await shooter.textContent("#shooter-role-line"))?.trim());
console.log("skip hint shooter:", (await shooter.textContent("#shooter-practice .practice-skip"))?.replace(/\s+/g, " ").trim());
await caller.click("#practice-continue-btn");
await caller.waitForTimeout(300);
const targetPos = () =>
  caller.evaluate(() =>
    Array.from(document.querySelectorAll("#caller-lanes .lane-block")).findIndex((c) =>
      c.classList.contains("caller-target-1")
    )
  );
for (let i = 1; i <= 2; i++) {
  let pos = -1;
  for (let k = 0; k < 30 && pos < 0; k++) {
    pos = await targetPos();
    if (pos < 0) await caller.waitForTimeout(100);
  }
  await caller.screenshot({ path: `${out}/03-practice-round-${i}-caller.png` });
  await shooter.screenshot({ path: `${out}/03-practice-round-${i}-shooter.png` });
  await shooter.keyboard.press(String(pos + 1));
  await caller.waitForTimeout(750);
  console.log(`practice round ${i}: pressed key ${pos + 1}, caller says`, (await caller.textContent("#caller-stage"))?.trim());
}
await caller.waitForTimeout(400);
console.log("practice + roles elapsed from Start (scripted, ms):", Date.now() - tStart);
console.log("stage after practice:", (await caller.textContent("#caller-stage"))?.trim());

const seen = { hold: false, changeBefore: false, changeAfter: false, hidden: false, callshot: false };
const deadline = Date.now() + 75000;
let lastShotRound = "";
while (Date.now() < deadline) {
  const c = await caller.evaluate(() => ({
    stage: document.getElementById("caller-stage")?.textContent ?? "",
    cue: (document.getElementById("caller-callout-cue")?.textContent ?? "").trim(),
    finished: !document.getElementById("caller-result")?.hidden,
    pos: Array.from(document.querySelectorAll("#caller-lanes .lane-block")).findIndex((x) =>
      x.classList.contains("caller-target-1")
    ),
  }));
  if (c.finished) break;
  const s = await shooter.evaluate(() => ({
    hidden: document.querySelectorAll("#shooter-lanes .shape-hidden").length,
    callshot: document.getElementById("shooter-callshot")?.textContent ?? "",
  }));
  if (!seen.callshot && /Call-to-shot: \d+ ms/.test(s.callshot)) {
    seen.callshot = true;
    console.log("call-to-shot shown on shooter:", s.callshot.trim());
  }
  if (s.hidden > 0 && !seen.hidden) {
    seen.hidden = true;
    await shooter.screenshot({ path: `${out}/11-hidden-shape-shooter.png` });
    console.log("hidden shape on shooter, hidden count:", s.hidden, "stage:", c.stage);
  }
  if (/NO TARGET|HOLD!$|^HOLD$/.test(c.cue) && /HOLD/.test(c.cue)) {
    if (!seen.hold) {
      seen.hold = true;
      await caller.screenshot({ path: `${out}/04-hold-round-caller.png` });
      await shooter.screenshot({ path: `${out}/05-hold-round-shooter.png` });
      console.log("HOLD round:", c.stage, "|", c.cue);
    }
    await caller.waitForTimeout(50);
    continue;
  }
  if (/CHANGED!/.test(c.cue)) {
    if (!seen.changeAfter) {
      seen.changeAfter = true;
      await caller.screenshot({ path: `${out}/07-change-of-mind-after-caller.png` });
      await shooter.screenshot({ path: `${out}/08-change-of-mind-shooter.png` });
      console.log("change-of-mind after switch:", c.stage, "|", c.cue);
    }
    if (c.pos >= 0) await shooter.keyboard.press(String(c.pos + 1));
    await caller.waitForTimeout(150);
    continue;
  }
  if (c.pos >= 0 && /CALL/.test(c.cue)) {
    // change-of-mind rounds show the decoy first: wait past 0.5 s and re-read.
    const before = c.cue;
    await caller.waitForTimeout(560);
    const c2 = await caller.evaluate(() => ({
      cue: (document.getElementById("caller-callout-cue")?.textContent ?? "").trim(),
      pos: Array.from(document.querySelectorAll("#caller-lanes .lane-block")).findIndex((x) =>
        x.classList.contains("caller-target-1")
      ),
      stage: document.getElementById("caller-stage")?.textContent ?? "",
    }));
    if (/CHANGED!/.test(c2.cue)) {
      if (!seen.changeBefore) {
        seen.changeBefore = true;
        console.log("change-of-mind before switch:", c.stage, "|", before);
      }
      continue;
    }
    if (c2.pos >= 0 && c2.stage === c.stage) {
      const key = c2.stage + "|" + c2.cue;
      if (key !== lastShotRound || /#2/.test(c2.cue)) {
        lastShotRound = key;
        await shooter.keyboard.press(String(c2.pos + 1));
      }
    }
  }
  await caller.waitForTimeout(40);
}
await caller.waitForTimeout(600);
await caller.screenshot({ path: `${out}/09-end-tier-caller.png` });
await shooter.screenshot({ path: `${out}/10-end-tier-shooter.png` });
console.log("caller result:", ((await caller.textContent("#caller-result")) ?? "").replace(/\s+/g, " ").trim());
console.log("shooter summary:", ((await shooter.textContent("#shooter-summary-grid")) ?? "").replace(/\s+/g, " ").trim());
console.log("leaderboard:", ((await caller.textContent("#pair-leaderboard-container")) ?? "").replace(/\s+/g, " ").trim().slice(0, 300));
const leak = await shooter.evaluate(() => {
  const ls = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    ls[k] = localStorage.getItem(k);
  }
  return { ls, bc: window.__bc ?? [], dom: document.documentElement.outerHTML };
});
const bcTypes = {};
const suspicious = [];
for (const raw of leak.bc) {
  const m = JSON.parse(raw);
  bcTypes[m.type] = (bcTypes[m.type] ?? 0) + 1;
  if (m.type === "SHOOTER_STATE" && m.state?.status === "playing" && m.state?.roundActive) {
    const txt = JSON.stringify(m.state);
    if (/roundKind|holdActive|expectedLane|decoy|"seed"|targetSequence/.test(txt)) suspicious.push(txt.slice(0, 200));
  }
}
console.log("shooter BroadcastChannel message types:", JSON.stringify(bcTypes));
console.log("suspicious in-play shooter states:", suspicious.length);
console.log("shooter localStorage:", JSON.stringify(leak.ls).slice(0, 600));
console.log("shooter DOM mentions answer fields:", /roundKind|expectedLane|targetSequence/.test(leak.dom));
console.log("shooter requests:", JSON.stringify(requests));
console.log("page errors:", JSON.stringify(logs));
console.log("captured:", JSON.stringify(seen));
await browser.close();
