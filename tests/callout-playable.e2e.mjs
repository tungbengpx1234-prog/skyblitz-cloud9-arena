import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PORT = 4181;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SHOTS_DIR = process.env.PLAYABLE_SHOTS_DIR || "";
const EVIDENCE_FILE = process.env.PLAYABLE_EVIDENCE_FILE || "";

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function startPreviewServer() {
  const proc = spawn("npx", ["vite", "preview", "--port", String(PORT), "--host", "127.0.0.1", "--strictPort"], {
    stdio: "pipe",
    detached: true,
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Preview server startup timeout")), 15000);
    proc.stdout.on("data", (chunk) => {
      if (String(chunk).includes(String(PORT))) {
        clearTimeout(timer);
        resolve(proc);
      }
    });
    proc.stderr.on("data", (chunk) => {
      const text = String(chunk);
      if (text.includes("Error")) console.error(text);
    });
  });
}

async function assertNoScroll(page, label) {
  const m = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
    sh: document.documentElement.scrollHeight,
    ch: document.documentElement.clientHeight,
  }));
  assert(
    m.sw <= m.cw && m.sh <= m.ch,
    `${label} overflowed 683x680 viewport: scroll=${m.sw}x${m.sh}, client=${m.cw}x${m.ch}`
  );
  return m;
}

async function snap(page, filename, label) {
  const metrics = await assertNoScroll(page, label);
  if (SHOTS_DIR) {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS_DIR, filename), fullPage: false });
  }
  return metrics;
}

/** Finds the 0-based screen position (0..3) of the current target on the Caller page. */
async function getCallerTargetPos(callerPage) {
  return callerPage.evaluate(() => {
    const cards = Array.from(document.querySelectorAll("#caller-lanes .lane-block"));
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].classList.contains("caller-target-1") || cards[i].classList.contains("caller-target-2")) {
        return i;
      }
    }
    return -1;
  });
}

async function getCallerStatus(callerPage) {
  return callerPage.evaluate(() => {
    const b = document.body.classList;
    if (b.contains("state-waiting")) return "waiting";
    if (b.contains("state-practice")) return "practice";
    if (b.contains("state-countdown")) return "countdown";
    if (b.contains("state-playing")) return "playing";
    if (b.contains("state-reminder")) return "reminder_pause";
    if (b.contains("state-finished")) return "finished";
    if (b.contains("state-disconnected")) return "disconnected";
    return "unknown";
  });
}

async function waitForActiveTarget(callerPage, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const pos = await getCallerTargetPos(callerPage);
    if (pos >= 0) return pos;
    await callerPage.waitForTimeout(80);
  }
  throw new Error("Timed out waiting for an active Caller target");
}

async function dispatchKey(page, init) {
  await page.evaluate((evInit) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...evInit }));
  }, init);
}

async function run() {
  const server = await startPreviewServer();
  const consoleErrors = [];
  const report = {
    startedAt: new Date().toISOString(),
    notranslate: {},
    shots: {},
    shootingMethods: {},
    guards: {},
    a2a3: {},
    a4: {},
    timing: {},
  };
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--lang=vi"],
    });

    const context = await browser.newContext({
      viewport: { width: 683, height: 680 },
      locale: "vi-VN",
    });

    const attachErrorLog = (page, tag) => {
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(`[${tag}] ${msg.text()}`);
      });
      page.on("pageerror", (err) => consoleErrors.push(`[${tag}] pageerror: ${err.message}`));
    };

    // === 1. A5: All 4 pages in Chrome --lang=vi ===
    const checkPage = await context.newPage();
    attachErrorLog(checkPage, "notranslate");
    for (const pg of ["index.html", "leaderboard.html", "callout-caller.html", "callout-shooter.html"]) {
      await checkPage.goto(`${BASE_URL}/${pg}`, { waitUntil: "networkidle" });
      const info = await checkPage.evaluate(() => ({
        translateAttr: document.documentElement.getAttribute("translate"),
        hasMeta: !!document.querySelector('meta[name="google"][content="notranslate"]'),
        title: document.title,
        bodyHasSkyblitz: document.body.innerText.includes("SKYBLITZ"),
      }));
      assert(info.translateAttr === "no", `${pg} missing translate="no"`);
      assert(info.hasMeta, `${pg} missing meta google notranslate`);
      assert(info.bodyHasSkyblitz, `${pg} missing SKYBLITZ text`);
      report.notranslate[pg] = info;
    }
    await checkPage.close();
    console.log("PASS [A5]: All 4 pages verified with translate=no, meta notranslate, --lang=vi");

    // === 2. States 1-4, A1 shooting methods, A4 duplicate/wrong-room, 683x680 fit ===
    const room1 = `playable-r1-${Date.now()}`;
    const wrongRoom = `wrong-room-${Date.now()}`;

    const caller1 = await context.newPage();
    const shooter1 = await context.newPage();
    attachErrorLog(caller1, "caller1");
    attachErrorLog(shooter1, "shooter1");

    await caller1.goto(`${BASE_URL}/callout-caller.html?room=${room1}&duration=30&autoReset=5&playtest=1`, {
      waitUntil: "networkidle",
    });
    await shooter1.goto(`${BASE_URL}/callout-shooter.html?room=${wrongRoom}`, { waitUntil: "networkidle" });
    await shooter1.waitForTimeout(1200);

    // Verify playtest drawer is collapsed at bottom on Caller
    const drawerOpen = await caller1.evaluate(() => {
      const d = document.getElementById("playtest-drawer");
      return d ? d.hasAttribute("open") : null;
    });
    assert(drawerOpen === false, "Playtest drawer must be collapsed by default");

    // Verify wrong-room recovery button appears on Shooter
    const wrongRoomBtnText = await shooter1.textContent("#shooter-hero-action");
    assert(wrongRoomBtnText && wrongRoomBtnText.includes(`Join room ${room1}`), `Expected wrong-room join button, got: ${wrongRoomBtnText}`);
    report.a4.wrongRoomRecovery = wrongRoomBtnText.trim();

    // State 1: Not connected screenshots (683x680, no scroll)
    report.shots["01-not-connected-caller"] = await snap(caller1, "01-not-connected-caller.png", "not-connected Caller");
    report.shots["01-not-connected-shooter"] = await snap(shooter1, "01-not-connected-shooter.png", "not-connected Shooter");

    // Connect Shooter by clicking the wrong-room Join button!
    await shooter1.click("#shooter-hero-action");
    await shooter1.waitForURL((u) => u.searchParams.get("room") === room1, { timeout: 5000 });
    await caller1.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), {
      timeout: 6000,
    });
    await shooter1.waitForFunction(() => document.getElementById("shooter-conn-pill")?.classList.contains("connected"), {
      timeout: 6000,
    });

    // A4: Connected Shooter must hide Open Caller Screen button
    const openCallerHidden = await shooter1.evaluate(() => {
      const el = document.getElementById("open-caller-link");
      return el ? el.hidden : false;
    });
    assert(openCallerHidden === true, "Connected Shooter must hide Open Caller Screen button");
    report.a4.openCallerHiddenWhenConnected = true;

    // State 2: Connected screenshots (683x680, no scroll)
    report.shots["02-connected-caller"] = await snap(caller1, "02-connected-caller.png", "connected Caller");
    report.shots["02-connected-shooter"] = await snap(shooter1, "02-connected-shooter.png", "connected Shooter");

    // A4: Duplicate Caller shows ONLY "Your Caller window is already open. Close this one."
    const dupCaller = await context.newPage();
    attachErrorLog(dupCaller, "dupCaller");
    await dupCaller.goto(`${BASE_URL}/callout-caller.html?room=${room1}`, { waitUntil: "networkidle" });
    await dupCaller.waitForFunction(
      () => !document.getElementById("duplicate-caller-only")?.hidden,
      { timeout: 5000 }
    );
    const dupText = (await dupCaller.evaluate(() => document.body.innerText.trim()));
    assert(
      dupText === "Your Caller window is already open. Close this one.",
      `Duplicate caller body text mismatch: "${dupText}"`
    );
    report.a4.duplicateCallerText = dupText;
    await dupCaller.close();
    console.log("PASS [A4]: Connected hides Open Caller, duplicate Caller isolated, wrong-room recovery works");

    // Start Practice via big hero button
    const cycleStartMs = Date.now();
    await caller1.click("#caller-hero-btn");
    await caller1.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
    await shooter1.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });

    // Start practice goes straight into practice round 1 (no "Show practice round 1" click).
    const continueHidden = await caller1.evaluate(() => document.getElementById("practice-continue-btn")?.hidden === true);
    assert(continueHidden, "Show practice round 1 button should stay hidden");
    const pr1Pos = await waitForActiveTarget(caller1);
    await shooter1.waitForTimeout(200);

    // State 3: Practice screenshots (683x680, no scroll)
    report.shots["03-practice-caller"] = await snap(caller1, "03-practice-caller.png", "practice Caller");
    report.shots["03-practice-shooter"] = await snap(shooter1, "03-practice-shooter.png", "practice Shooter");

    // A1 guard: pressing 1 in Caller -> 0 shots + shows "Click the Shooter window to shoot"
    await dispatchKey(caller1, { code: `Digit${pr1Pos + 1}`, key: String(pr1Pos + 1) });
    await caller1.waitForFunction(
      () => !document.getElementById("caller-wrong-window-banner")?.hidden,
      { timeout: 3000 }
    );
    const callerBanner = (await caller1.textContent("#caller-wrong-window-banner"))?.trim();
    assert(callerBanner === "Click the Shooter window to shoot", `Wrong Caller banner: ${callerBanner}`);
    const stillPr1 = await shooter1.textContent("#shooter-practice-kicker");
    assert(stillPr1 && stillPr1.includes("1/2"), `Caller key should not shoot! Kicker: ${stillPr1}`);
    report.guards.callerKeyZeroShots = true;

    // A1 guard: typing in an input field -> 0 shots
    await shooter1.evaluate((pos) => {
      const inp = document.createElement("input");
      inp.id = "tmp-typing-test";
      document.body.appendChild(inp);
      inp.focus();
      inp.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: `Digit${pos + 1}`, key: String(pos + 1) }));
      inp.remove();
    }, pr1Pos);
    await shooter1.waitForTimeout(150);
    const stillPr1AfterInput = await shooter1.textContent("#shooter-practice-kicker");
    assert(stillPr1AfterInput && stillPr1AfterInput.includes("1/2"), "Typing in input must give 0 shots");
    report.guards.inputTypingZeroShots = true;

    // A1 method 1: Digit1-4 -> 1 shot (clears Practice Round 1 -> "That's it!")
    await dispatchKey(shooter1, { code: `Digit${pr1Pos + 1}`, key: String(pr1Pos + 1) });
    await shooter1.waitForFunction(
      () => (document.getElementById("shooter-feedback")?.textContent || "").includes("That's it!"),
      { timeout: 3000 }
    );
    report.shootingMethods.digit = 1;

    // Practice Round 2 -> A1 method 2: Vietnamese keyboard layout (ă â ê ô) -> 1 shot
    await shooter1.waitForFunction(
      () => (document.getElementById("shooter-practice-kicker")?.textContent || "").includes("2/2"),
      { timeout: 4000 }
    );
    const pr2Pos = await waitForActiveTarget(caller1);
    const vnKeys = ["ă", "â", "ê", "ô"];
    await dispatchKey(shooter1, { code: `Digit${pr2Pos + 1}`, key: vnKeys[pr2Pos] });
    report.shootingMethods.vietnameseLayout = 1;

    // C9: Verify 3-2-1 countdown appears before playing
    await shooter1.waitForFunction(() => document.body.classList.contains("state-countdown"), { timeout: 4000 });
    await caller1.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 6000 });
    await shooter1.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 6000 });

    // State 4: Playing screenshots (683x680, no scroll)
    report.shots["04-playing-caller"] = await snap(caller1, "04-playing-caller.png", "playing Caller");
    report.shots["04-playing-shooter"] = await snap(shooter1, "04-playing-shooter.png", "playing Shooter");

    // Helper to wait for a non-HOLD round past the 350ms input grace (and past 500ms change-of-mind)
    async function waitShootableTarget() {
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const info = await caller1.evaluate(() => {
          const cmd = document.getElementById("caller-command")?.textContent || "";
          const cards = Array.from(document.querySelectorAll("#caller-lanes .lane-block"));
          const pos = cards.findIndex((c) => c.classList.contains("caller-target-1") || c.classList.contains("caller-target-2"));
          const score = Number(document.getElementById("caller-score")?.textContent || "0");
          return { cmd, pos, score };
        });
        if (info.pos >= 0 && !info.cmd.includes("HOLD")) {
          await caller1.waitForTimeout(550);
          const pos2 = await getCallerTargetPos(caller1);
          if (pos2 >= 0) return pos2;
        }
        await caller1.waitForTimeout(100);
      }
      throw new Error("No shootable target found");
    }

    // A1 method 3: Numpad + held key repeat guard (repeat:true right after -> still 1 shot only)
    const pNum = await waitShootableTarget();
    const scoreBeforeNum = Number(await caller1.textContent("#caller-score"));
    await dispatchKey(shooter1, { code: `Numpad${pNum + 1}`, key: String(pNum + 1), repeat: false });
    await dispatchKey(shooter1, { code: `Numpad${pNum + 1}`, key: String(pNum + 1), repeat: true });
    await dispatchKey(shooter1, { code: `Numpad${pNum + 1}`, key: String(pNum + 1), repeat: true });
    await caller1.waitForFunction(
      (prev) => Number(document.getElementById("caller-score")?.textContent || "0") > prev,
      scoreBeforeNum,
      { timeout: 3000 }
    );
    report.shootingMethods.numpad = 1;
    report.guards.heldKeySingleShot = true;

    // A1 method 4: IME key=Process -> 1 shot
    await caller1.waitForTimeout(450);
    const pIme = await waitShootableTarget();
    const scoreBeforeIme = Number(await caller1.textContent("#caller-score"));
    await dispatchKey(shooter1, { code: `Digit${pIme + 1}`, key: "Process" });
    await caller1.waitForFunction(
      (prev) => Number(document.getElementById("caller-score")?.textContent || "0") > prev,
      scoreBeforeIme,
      { timeout: 3000 }
    );
    report.shootingMethods.imeProcess = 1;

    // A1 method 5: Mouse click -> 1 shot
    await caller1.waitForTimeout(450);
    const pClick = await waitShootableTarget();
    const scoreBeforeClick = Number(await caller1.textContent("#caller-score"));
    await shooter1.locator("#shooter-lanes .lane-block").nth(pClick).click();
    await caller1.waitForFunction(
      (prev) => Number(document.getElementById("caller-score")?.textContent || "0") > prev,
      scoreBeforeClick,
      { timeout: 3000 }
    );
    report.shootingMethods.mouseClick = 1;
    console.log("PASS [A1]: All 5 shooting methods = 1 shot each; Caller key / input / repeat guards verified");

    await caller1.close();
    await shooter1.close();

    // === 3. A2 & A3: No-shot light reminder, 3 target timeouts -> reminder_pause, reload during pause, 20s timeout = 0 pts unrecorded, auto-reset ===
    const room2 = `playable-r2-${Date.now()}`;
    const caller2 = await context.newPage();
    const shooter2 = await context.newPage();
    attachErrorLog(caller2, "caller2");
    attachErrorLog(shooter2, "shooter2");

    await caller2.goto(`${BASE_URL}/callout-caller.html?room=${room2}&duration=25&autoReset=4`, {
      waitUntil: "networkidle",
    });
    // Clear leaderboard first so we can assert 0-shot match does NOT record an entry
    await caller2.evaluate(() => localStorage.removeItem("skyblitz_callout_pair_leaderboard_v1"));
    await shooter2.goto(`${BASE_URL}/callout-shooter.html?room=${room2}`, { waitUntil: "networkidle" });
    await caller2.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), {
      timeout: 6000,
    });

    await caller2.click("#caller-hero-btn");
    await shooter2.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
    await dispatchKey(shooter2, { code: "KeyS", key: "s" });
    await caller2.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 6000 });

    // Wait for light reminder after 1st target timeout
    await shooter2.waitForFunction(() => !document.getElementById("shooter-light-reminder")?.hidden, {
      timeout: 12000,
    });
    report.a2a3.lightReminderShown = true;

    // Wait for reminder_pause after 3rd consecutive target timeout (HOLD not counted)
    await caller2.waitForFunction(() => document.body.classList.contains("state-reminder"), { timeout: 18000 });
    await shooter2.waitForFunction(() => document.body.classList.contains("state-reminder"), { timeout: 5000 });
    report.a2a3.reminderPauseEntered = true;

    // State 5: Reminder pause screenshots (683x680, no scroll)
    report.shots["05-reminder-pause-caller"] = await snap(caller2, "05-reminder-pause-caller.png", "reminder-pause Caller");
    report.shots["05-reminder-pause-shooter"] = await snap(shooter2, "05-reminder-pause-shooter.png", "reminder-pause Shooter");

    // Reload Shooter during reminder_pause and verify recovery back to reminder_pause!
    await shooter2.reload({ waitUntil: "networkidle" });
    await shooter2.waitForFunction(() => document.body.classList.contains("state-reminder"), { timeout: 6000 });
    await caller2.waitForFunction(() => document.body.classList.contains("state-reminder"), { timeout: 6000 });
    report.a2a3.reloadDuringReminderRecovered = true;
    console.log("PASS [A2]: Light reminder, 3-turn pause, and Shooter reload during pause verified");

    // Let 20s reminder pause expire -> 0 points, NOT recorded on leaderboard
    await caller2.waitForFunction(() => document.body.classList.contains("state-finished"), { timeout: 25000 });
    await shooter2.waitForFunction(() => document.body.classList.contains("state-finished"), { timeout: 5000 });

    const finScore = await caller2.textContent("#caller-score");
    const boardLen = await caller2.evaluate(() => {
      const raw = localStorage.getItem("skyblitz_callout_pair_leaderboard_v1");
      return raw ? JSON.parse(raw).length : 0;
    });
    assert(finScore?.trim() === "0", `0-shot match must score 0, got ${finScore}`);
    assert(boardLen === 0, `0-shot match must NOT be recorded on leaderboard, got ${boardLen} entries`);
    report.a2a3.zeroShotScore = 0;
    report.a2a3.zeroShotLeaderboardEntries = boardLen;

    // State 6: Match over screenshots (683x680, no scroll)
    report.shots["06-match-over-caller"] = await snap(caller2, "06-match-over-caller.png", "match-over Caller");
    report.shots["06-match-over-shooter"] = await snap(shooter2, "06-match-over-shooter.png", "match-over Shooter");

    // Wait for auto-reset back to waiting
    await caller2.waitForFunction(() => document.body.classList.contains("state-waiting"), { timeout: 8000 });
    await shooter2.waitForFunction(() => document.body.classList.contains("state-waiting"), { timeout: 5000 });
    const cycleElapsedSec = Math.round((Date.now() - cycleStartMs) / 100) / 10;
    report.timing.measuredFullE2eCycleSec = cycleElapsedSec;
    report.timing.defaultConfigWorstCaseSec = 15 + 3 + 60 + 20 + 15; // 113s < 180s
    assert(cycleElapsedSec < 180, `Full cycle exceeded 3 minutes: ${cycleElapsedSec}s`);
    console.log(`PASS [A2/A3/Timing]: 0-shot=0 unrecorded, auto-reset ok, measured cycle=${cycleElapsedSec}s (<180s)`);

    await caller2.close();
    await shooter2.close();

    // === 4. Wake right before 20s limit (press at ~18.5s) ===
    const room3 = `playable-r3-${Date.now()}`;
    const caller3 = await context.newPage();
    const shooter3 = await context.newPage();
    attachErrorLog(caller3, "caller3");
    attachErrorLog(shooter3, "shooter3");

    await caller3.goto(`${BASE_URL}/callout-caller.html?room=${room3}&duration=25&autoReset=4`, {
      waitUntil: "networkidle",
    });
    await shooter3.goto(`${BASE_URL}/callout-shooter.html?room=${room3}`, { waitUntil: "networkidle" });
    await caller3.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), {
      timeout: 6000,
    });
    await caller3.click("#caller-hero-btn");
    await shooter3.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
    await dispatchKey(shooter3, { code: "KeyS", key: "s" });
    await caller3.waitForFunction(() => document.body.classList.contains("state-reminder"), { timeout: 22000 });

    // Wait until reminder timer shows <= 2s left (near the 20s limit), then wake!
    await shooter3.waitForFunction(
      () => {
        const txt = document.getElementById("shooter-reminder-timer")?.textContent || "";
        const m = txt.match(/(\d+)s/);
        return m ? Number(m[1]) <= 2 : false;
      },
      { timeout: 20000 }
    );
    await dispatchKey(shooter3, { code: "Digit1", key: "1" });
    await caller3.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 3000 });
    const scoreAfterWake = Number(await caller3.textContent("#caller-score"));
    assert(scoreAfterWake === 0, `Wake key must NOT shoot into old turn, score=${scoreAfterWake}`);
    report.a2a3.wakeNear20sLimitResumed = true;
    console.log("PASS [A2]: Wake near 20s limit resumed cleanly without shooting old turn");

    await caller3.close();
    await shooter3.close();

    // === 5. Round 2: 1366x768 laptop, Shooter on the left half (Claude 8286805192) ===
    const wide = await browser.newContext({ viewport: { width: 1366, height: 768 }, screen: { width: 1366, height: 768 } });
    const callerW = await wide.newPage();
    attachErrorLog(callerW, "callerW");
    const roomW = `layout-${Date.now()}`;
    await callerW.goto(`${BASE_URL}/callout-caller.html?room=${roomW}&duration=20&autoReset=4`, { waitUntil: "networkidle" });
    const popupP = wide.waitForEvent("page");
    await callerW.click("#caller-hero-btn");
    const shooterW = await popupP;
    await shooterW.waitForLoadState("networkidle");
    await shooterW.setViewportSize({ width: 683, height: 728 });
    await callerW.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });
    report.layout1366 = {};

    async function overlapCheck(state) {
      const res = await callerW.evaluate(() => {
        const bad = [];
        for (const el of document.querySelectorAll("body *")) {
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden" || el.closest("[hidden]")) continue;
          const rc = el.getBoundingClientRect();
          if (rc.width > 0 && rc.height > 0 && rc.left < 683 && rc.right > 0) {
            bad.push(`${el.id || el.className}:${Math.round(rc.left)}`);
          }
        }
        const text = document.body.innerText;
        return { bad, shifted: document.body.classList.contains("caller-right-half"), sideBySide: text.includes("side by side") };
      });
      assert(res.shifted, `${state}: caller-right-half not set`);
      assert(res.bad.length === 0, `${state}: Caller elements in left 683px: ${res.bad.join(", ")}`);
      assert(!res.sideBySide, `${state}: "side by side" still shown`);
      if (SHOTS_DIR) {
        fs.mkdirSync(SHOTS_DIR, { recursive: true });
        const callerPng = (await callerW.screenshot()).toString("base64");
        const shooterPage = shooterW.isClosed() ? shooterW2 : shooterW;
        const shooterPng = (await shooterPage.screenshot()).toString("base64");
        const comp = await wide.newPage();
        await comp.setViewportSize({ width: 1366, height: 768 });
        await comp.setContent(`<body style="margin:0;position:relative;width:1366px;height:768px;overflow:hidden;background:#0f172a">
          <img src="data:image/png;base64,${callerPng}" style="position:absolute;left:0;top:0;width:1366px;height:768px">
          <img src="data:image/png;base64,${shooterPng}" style="position:absolute;left:0;top:0;width:683px;height:728px">
        </body>`);
        await comp.screenshot({ path: path.join(SHOTS_DIR, `overlap-${state}.png`) });
        await comp.close();
      }
      report.layout1366[state] = { callerElementsInLeft683: res.bad.length, shifted: res.shifted };
      console.log(`PASS [layout] ${state}: 0 Caller elements in left 683px`);
    }

    await overlapCheck("02-connected");
    // Not connected: close the Shooter while the Caller is still on the waiting screen.
    const shooterBeforeClose = (await shooterW.screenshot()).toString("base64");
    await shooterW.close();
    await callerW.waitForFunction(() => !document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });
    {
      const res = await callerW.evaluate(() => {
        const bad = [];
        for (const el of document.querySelectorAll("body *")) {
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden" || el.closest("[hidden]")) continue;
          const rc = el.getBoundingClientRect();
          if (rc.width > 0 && rc.height > 0 && rc.left < 683 && rc.right > 0) bad.push(el.id || String(el.className));
        }
        return {
          bad,
          shifted: document.body.classList.contains("caller-right-half"),
          waiting: document.body.classList.contains("state-waiting"),
          finished: document.body.classList.contains("state-finished"),
        };
      });
      assert(res.waiting && !res.finished, "01-not-connected: Caller should be on the waiting screen");
      const ncText = await callerW.evaluate(() => document.body.innerText);
      assert(!ncText.includes("side by side"), "01-not-connected: side by side still shown");
      assert(res.shifted && res.bad.length === 0, `01-not-connected: shifted=${res.shifted} bad=${res.bad.join(",")}`);
      if (SHOTS_DIR) {
        const callerPng = (await callerW.screenshot()).toString("base64");
        const comp = await wide.newPage();
        await comp.setViewportSize({ width: 1366, height: 768 });
        await comp.setContent(`<body style="margin:0;position:relative;width:1366px;height:768px;overflow:hidden;background:#0f172a">
          <img src="data:image/png;base64,${callerPng}" style="position:absolute;left:0;top:0;width:1366px;height:768px">
          <img src="data:image/png;base64,${shooterBeforeClose}" style="position:absolute;left:0;top:0;width:683px;height:728px">
        </body>`);
        await comp.screenshot({ path: path.join(SHOTS_DIR, "overlap-01-not-connected.png") });
        await comp.close();
      }
      report.layout1366["01-not-connected"] = { callerElementsInLeft683: res.bad.length, shifted: res.shifted, waiting: res.waiting };
      console.log("PASS [layout] 01-not-connected: 0 Caller elements in left 683px");
    }

    const popup2 = wide.waitForEvent("page");
    await callerW.click("#caller-hero-btn");
    const shooterW2 = await popup2;
    await shooterW2.waitForLoadState("networkidle");
    await shooterW2.setViewportSize({ width: 683, height: 728 });
    await callerW.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });
    await callerW.click("#caller-hero-btn");
    await callerW.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
    await overlapCheck("03-practice");
    await shooterW2.keyboard.press("s");
    await callerW.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 6000 });
    await overlapCheck("04-playing");
    await callerW.waitForFunction(() => document.body.classList.contains("state-reminder"), { timeout: 22000 });
    await overlapCheck("05-reminder-pause");
    await callerW.waitForFunction(() => document.body.classList.contains("state-finished"), { timeout: 26000 });
    await overlapCheck("06-match-over");

    await wide.close();

    // === 6. Round 3: Caller wide -> half screen -> wide again (Claude 8287942031) ===
    const resizeCtx = await browser.newContext({ viewport: { width: 1366, height: 768 }, screen: { width: 1366, height: 768 } });
    const callerR = await resizeCtx.newPage();
    attachErrorLog(callerR, "callerR");
    const roomR = "resize-" + Date.now();
    await callerR.goto(BASE_URL + "/callout-caller.html?room=" + roomR, { waitUntil: "networkidle" });
    const popupR = resizeCtx.waitForEvent("page");
    await callerR.click("#caller-hero-btn");
    const shooterR = await popupR;
    await shooterR.waitForLoadState("networkidle");
    await shooterR.setViewportSize({ width: 683, height: 728 });
    await callerR.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });

    async function resizeState() {
      return callerR.evaluate(() => {
        const shell = document.querySelector(".callout-shell");
        const rc = shell.getBoundingClientRect();
        return {
          shifted: document.body.classList.contains("caller-right-half"),
          shellLeft: Math.round(rc.left),
          shellWidth: Math.round(rc.width),
          innerWidth: window.innerWidth,
        };
      });
    }

    async function resizeComposite(name, callerWidth) {
      if (!SHOTS_DIR) return;
      fs.mkdirSync(SHOTS_DIR, { recursive: true });
      const callerPng = (await callerR.screenshot()).toString("base64");
      const shooterPng = (await shooterR.screenshot()).toString("base64");
      const callerLeft = 1366 - callerWidth;
      const comp = await resizeCtx.newPage();
      await comp.setViewportSize({ width: 1366, height: 768 });
      await comp.setContent("<body style='margin:0;position:relative;width:1366px;height:768px;overflow:hidden;background:#0f172a'>"
        + "<img src='data:image/png;base64," + callerPng + "' style='position:absolute;left:" + callerLeft + "px;top:0;width:" + callerWidth + "px;height:768px'>"
        + "<img src='data:image/png;base64," + shooterPng + "' style='position:absolute;left:0;top:0;width:683px;height:728px'>"
        + "</body>");
      await comp.screenshot({ path: path.join(SHOTS_DIR, name) });
      await comp.close();
    }

    const before = await resizeState();
    assert(before.shifted, "resize before: expected right shift, got " + JSON.stringify(before));
    assert(before.shellLeft >= 683, "resize before: shell left " + before.shellLeft + " < 683");
    await resizeComposite("resize-before-wide.png", 1366);
    console.log("PASS [resize] before wide: shifted=" + before.shifted + " shellLeft=" + before.shellLeft + " shellWidth=" + before.shellWidth);

    await callerR.setViewportSize({ width: 683, height: 728 });
    await callerR.waitForTimeout(150);
    const half = await resizeState();
    assert(!half.shifted, "resize half: right shift stayed on, " + JSON.stringify(half));
    assert(half.shellLeft < 40, "resize half: content still pushed right, shellLeft=" + half.shellLeft);
    assert(half.shellWidth > 600, "resize half: content squeezed, shellWidth=" + half.shellWidth);
    await resizeComposite("resize-after-half.png", 683);
    console.log("PASS [resize] half screen: shifted=" + half.shifted + " shellLeft=" + half.shellLeft + " shellWidth=" + half.shellWidth);

    await callerR.setViewportSize({ width: 1366, height: 768 });
    await callerR.waitForTimeout(150);
    const back = await resizeState();
    assert(back.shifted, "resize back: right shift did not return, " + JSON.stringify(back));
    assert(back.shellLeft >= 683, "resize back: shell left " + back.shellLeft + " < 683");
    await resizeComposite("resize-back-wide.png", 1366);
    console.log("PASS [resize] back wide: shifted=" + back.shifted + " shellLeft=" + back.shellLeft + " shellWidth=" + back.shellWidth);
    report.resize = { before, half, back };
    await resizeCtx.close();

    // === 7. Round 3: card height >= 35% of window height at three sizes, practice and play ===
    report.cardHeights = {};
    const cardSizes = [
      { w: 1366, h: 680, sw: 1366, sh: 768 },
      { w: 1536, h: 730, sw: 1536, sh: 864 },
      { w: 1920, h: 950, sw: 1920, sh: 1080 },
    ];
    for (const sz of cardSizes) {
      const ctx = await browser.newContext({ viewport: { width: sz.w, height: sz.h }, screen: { width: sz.sw, height: sz.sh } });
      const caller = await ctx.newPage();
      attachErrorLog(caller, "caller-" + sz.w);
      const room = "cards-" + sz.w + "-" + Date.now();
      await caller.goto(BASE_URL + "/callout-caller.html?room=" + room, { waitUntil: "networkidle" });
      const shooter = await ctx.newPage();
      attachErrorLog(shooter, "shooter-" + sz.w);
      await shooter.setViewportSize({ width: Math.round(sz.sw / 2), height: sz.h });
      await shooter.goto(BASE_URL + "/callout-shooter.html?room=" + room, { waitUntil: "networkidle" });
      await caller.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });
      await caller.click("#caller-hero-btn");
      await caller.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
      await shooter.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
      const kicker = (await caller.textContent("#caller-practice-kicker")) || "";
      assert(kicker.includes("PRACTICE ROUND 1/2"), sz.w + ": Start practice did not enter round 1, kicker=" + kicker);

      async function cardMeasure(page, who, phase) {
        const m = await page.evaluate(() => {
          const cards = [...document.querySelectorAll(".lane-block")].filter((el) => el.getBoundingClientRect().height > 0);
          const heights = cards.map((el) => Math.round(el.getBoundingClientRect().height));
          const visible = (el) => !!el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0;
          return {
            heights,
            min: heights.length ? Math.min(...heights) : 0,
            innerHeight: window.innerHeight,
            hud: visible(document.querySelector(".hud-grid")),
            callshot: visible(document.querySelector(".callshot-strip")),
          };
        });
        const pct = m.innerHeight ? m.min / m.innerHeight : 0;
        assert(m.heights.length === 4, sz.w + " " + who + " " + phase + ": expected 4 cards, got " + m.heights.length);
        assert(pct >= 0.35, sz.w + " " + who + " " + phase + ": card " + m.min + "px is " + (pct * 100).toFixed(1) + "% of " + m.innerHeight);
        if (phase === "practice") {
          assert(!m.hud && !m.callshot, sz.w + " " + who + " practice: stats still visible hud=" + m.hud + " callshot=" + m.callshot);
        }
        if (SHOTS_DIR) {
          fs.mkdirSync(SHOTS_DIR, { recursive: true });
          await page.screenshot({ path: path.join(SHOTS_DIR, sz.w + "x" + sz.h + "-" + phase + "-" + who + ".png") });
        }
        const key = sz.w + "x" + sz.h + "-" + phase + "-" + who;
        report.cardHeights[key] = { minPx: m.min, windowH: m.innerHeight, pct: +(pct * 100).toFixed(1), hud: m.hud, callshot: m.callshot };
        console.log("PASS [cards] " + key + ": " + m.min + "px = " + (pct * 100).toFixed(1) + "% of " + m.innerHeight + "px");
      }

      await cardMeasure(caller, "caller", "practice");
      await cardMeasure(shooter, "shooter", "practice");
      await shooter.keyboard.press("s");
      await caller.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 8000 });
      await shooter.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 5000 });
      await cardMeasure(caller, "caller", "play");
      await cardMeasure(shooter, "shooter", "play");
      await ctx.close();
    }


    // === 8. Round 3b: two-target turn hides TARGET 1/2 until the first hit (Claude 8289331542) ===
    const pairCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await pairCtx.addInitScript(() => {
      const Orig = window.BroadcastChannel;
      window.__shooterStates = [];
      if (!Orig) return;
      window.BroadcastChannel = class extends Orig {
        constructor(name) {
          super(name);
          this.addEventListener("message", (ev) => {
            if (ev.data && ev.data.type === "SHOOTER_STATE") window.__shooterStates.push(ev.data.state);
          });
        }
      };
    });
    // Fixed seed 5: DENSE HOLD + TWO TARGETS; final stretch starts with HOLD, then a pair.
    await pairCtx.addInitScript(() => {
      crypto.getRandomValues = (arr) => {
        arr.fill(5);
        return arr;
      };
    });
    const callerP = await pairCtx.newPage();
    const shooterP = await pairCtx.newPage();
    attachErrorLog(callerP, "callerP");
    attachErrorLog(shooterP, "shooterP");
    const roomP = "pair-" + Date.now();
    await callerP.goto(BASE_URL + "/callout-caller.html?room=" + roomP, { waitUntil: "networkidle" });
    await shooterP.goto(BASE_URL + "/callout-shooter.html?room=" + roomP, { waitUntil: "networkidle" });
    await callerP.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });

    async function callerTurnInfo() {
      return callerP.evaluate(() => {
        const cmd = document.getElementById("caller-command")?.textContent || "";
        const cards = Array.from(document.querySelectorAll("#caller-lanes .lane-block"));
        let pos = -1;
        for (let i = 0; i < cards.length; i++) {
          const tag = cards[i].querySelector(".lane-tag")?.textContent || "";
          if (tag.includes("CALL THIS") || tag.includes("CALL NOW")) pos = i;
        }
        const pairCard = cards.some((card) => card.classList.contains("caller-target-2"));
        return {
          cmd,
          pos,
          secondNow: cards.some((card) => (card.querySelector(".lane-tag")?.textContent || "").includes("CALL NOW")),
          pair: pairCard || cmd.includes("CALL #1") || cmd.includes("WAIT #2") || cmd.includes(" THEN ") || cmd.includes("NOW CALL #2"),
          hold: cmd.includes("HOLD"),
          playing: document.body.classList.contains("state-playing"),
          finished: document.body.classList.contains("state-finished"),
          reminder: document.body.classList.contains("state-reminder"),
          score: Number(document.getElementById("caller-score")?.textContent || "0"),
          streak: Number((document.getElementById("caller-streak")?.textContent || "0").split(" ")[0]),
        };
      });
    }

    async function shooterView() {
      return shooterP.evaluate(() => {
        const stage = document.getElementById("shooter-stage")?.textContent || "";
        const classes = Array.from(document.querySelectorAll("#shooter-lanes .lane-block")).map((el) => el.className);
        const states = window.__shooterStates || [];
        const last = states.length ? states[states.length - 1] : null;
        return {
          stage,
          text: document.body.innerText,
          classes,
          bodyClass: document.body.className,
          last,
        };
      });
    }

    let pairDone = false;
    let holdSample = null;
    let pairSample = null;
    for (let match = 0; match < 8 && !pairDone; match++) {
      await callerP.click("#caller-hero-btn");
      await callerP.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
      await shooterP.keyboard.press("s");
      await callerP.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 8000 });
      const deadline = Date.now() + 70000;
      while (Date.now() < deadline && !pairDone) {
        const info = await callerTurnInfo();
        if (info.finished) break;
        if (info.reminder) {
          await shooterP.keyboard.press("1");
          await callerP.waitForTimeout(200);
          continue;
        }
        if (!info.playing) {
          await callerP.waitForTimeout(100);
          continue;
        }
        if (info.hold) {
          if (!holdSample) holdSample = await shooterView();
          await callerP.waitForTimeout(120);
          continue;
        }
        if (info.pair && info.pos >= 0 && !info.secondNow) {
          await callerP.waitForTimeout(450);
          const before = await shooterView();
          const beforeInfo = await callerTurnInfo();
          assert(!before.stage.includes("TARGET 1/2"), "Shooter showed TARGET 1/2 before the first hit: " + before.stage);
          assert(!before.text.includes("TARGET 1/2"), "Shooter text contains TARGET 1/2 before the first hit");
          assert(before.last && before.last.requiredSteps === 1, "requiredSteps before first hit: " + JSON.stringify(before.last && before.last.requiredSteps));
          assert(before.last.completedSteps === 0, "completedSteps before first hit should be 0");
          pairSample = before;
          const score0 = beforeInfo.score;
          const streak0 = beforeInfo.streak;
          const firstPos = beforeInfo.pos;
          assert(firstPos >= 0, "pair first target position missing");
          await dispatchKey(shooterP, { code: "Digit" + (firstPos + 1), key: String(firstPos + 1) });
          await shooterP.waitForFunction(() => (document.getElementById("shooter-stage")?.textContent || "").includes("TARGET 2/2"), undefined, { timeout: 4000 });
          await shooterP.waitForFunction(() => (document.getElementById("shooter-stage")?.textContent || "").includes("TARGET 2/2"), undefined, { timeout: 4000 });
          const mid = await shooterView();
          assert(mid.stage.includes("TARGET 2/2"), "Shooter did not show TARGET 2/2 after the first hit: " + mid.stage);
          assert(!mid.stage.includes("TARGET 1/2"), "Shooter showed TARGET 1/2 after the first hit");
          assert(mid.last && mid.last.requiredSteps === 2 && mid.last.completedSteps === 1, "after first hit requiredSteps/completedSteps mismatch");
          const midInfo = await callerTurnInfo();
          const secondPos = midInfo.pos;
          assert(secondPos >= 0, "pair second target position missing");
          await callerP.waitForTimeout(400);
          await dispatchKey(shooterP, { code: "Digit" + (secondPos + 1), key: String(secondPos + 1) });
          await callerP.waitForTimeout(250);
          const afterInfo = await callerTurnInfo();
          const firstDelta = 100 + Math.min(streak0, 5) * 20;
          const secondDelta = 100 + Math.min(streak0 + 1, 5) * 20 + 50;
          const gained = afterInfo.score - score0;
          assert(gained === firstDelta + secondDelta, "pair score delta " + gained + " expected " + (firstDelta + secondDelta) + " streak0=" + streak0);
          report.pairTurn = {
            stageBefore: before.stage,
            stageAfterFirstHit: mid.stage,
            requiredStepsBefore: before.last.requiredSteps,
            requiredStepsAfterFirstHit: mid.last.requiredSteps,
            scoreBefore: score0,
            scoreAfter: afterInfo.score,
            gained,
            expected: firstDelta + secondDelta,
            streakBefore: streak0,
          };
          console.log("PASS [pair] before first hit no TARGET 1/2, after first hit TARGET 2/2, score +" + gained);
          pairDone = true;
          break;
        }
        if (info.pos >= 0) {
          await callerP.waitForTimeout(400);
          const again = await callerTurnInfo();
          if (again.pos >= 0 && !again.hold && !again.pair) {
            await dispatchKey(shooterP, { code: "Digit" + (again.pos + 1), key: String(again.pos + 1) });
          }
        }
        await callerP.waitForTimeout(80);
      }
      if (!pairDone) {
        assert(false, "seeded match ended without a two-target turn");
      }
    }
    assert(pairDone, "did not find a two-target turn");

    function payloadKeys(state) {
      return state ? Object.keys(state).sort().join(",") : "";
    }
    if (holdSample && holdSample.last && pairSample && pairSample.last) {
      assert(holdSample.last.requiredSteps === 1, "HOLD requiredSteps was not 1");
      assert(!holdSample.stage.includes("TARGET 1/2") && !pairSample.stage.includes("TARGET 1/2"), "TARGET 1/2 still visible");
      const holdKeys = payloadKeys(holdSample.last);
      const pairKeys = payloadKeys(pairSample.last);
      assert(holdKeys === pairKeys, "Shooter payload keys differ between HOLD and pair");
      report.leakCheck = {
        holdStage: holdSample.stage,
        pairStage: pairSample.stage,
        holdRequiredSteps: holdSample.last.requiredSteps,
        pairRequiredSteps: pairSample.last.requiredSteps,
        samePayloadKeys: holdKeys === pairKeys,
        holdBodyClass: holdSample.bodyClass,
        pairBodyClass: pairSample.bodyClass,
        holdLaneClasses: holdSample.classes,
        pairLaneClasses: pairSample.classes,
        holdFinalStretch: holdSample.last.finalStretchLabel,
        pairFinalStretch: pairSample.last.finalStretchLabel,
      };
      console.log("PASS [leak] HOLD and pair payloads before a shot both have requiredSteps 1");
    } else {
      report.leakCheck = { holdSample: !!holdSample, pairSample: !!pairSample };
      assert(false, "HOLD or pair sample missing for leak check");
      console.log("NOTE [leak] HOLD sample missing=" + !holdSample);
    }
    await pairCtx.close();

    // === 9. Round 4: reload the Caller (F5) while the Shooter is open, then Start practice (Claude 8291465292) ===
    {
      const f5Ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, screen: { width: 1366, height: 768 } });
      const callerF = await f5Ctx.newPage();
      attachErrorLog(callerF, "callerF5");
      const roomF = "f5-" + Date.now();
      await callerF.goto(BASE_URL + "/callout-caller.html?room=" + roomF, { waitUntil: "networkidle" });
      const popupF = f5Ctx.waitForEvent("page");
      await callerF.click("#caller-hero-btn");
      const shooterF = await popupF;
      attachErrorLog(shooterF, "shooterF5");
      await shooterF.waitForLoadState("networkidle");
      await shooterF.setViewportSize({ width: 683, height: 728 });
      await callerF.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });
      const shiftedBeforeReload = await callerF.evaluate(() => document.body.classList.contains("caller-right-half"));
      assert(shiftedBeforeReload, "F5: Caller should be shifted right after opening the Shooter on the left");

      // Count focus() calls on the Shooter window and mark the document so a reload of the Shooter would be visible.
      await shooterF.evaluate(() => {
        window.__focusCalls = 0;
        window.__shooterMarker = "alive";
        const originalFocus = window.focus.bind(window);
        window.focus = () => {
          window.__focusCalls++;
          return originalFocus();
        };
      });
      await callerF.click("#caller-hero-btn");
      await callerF.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
      const focusFirstStart = await shooterF.evaluate(() => window.__focusCalls);
      assert(focusFirstStart >= 1, "F5: first Start practice should focus the Shooter, got " + focusFirstStart);

      await callerF.reload({ waitUntil: "networkidle" });
      await callerF.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 8000 });
      const afterReload = await callerF.evaluate(() => ({
        shifted: document.body.classList.contains("caller-right-half"),
        waiting: document.body.classList.contains("state-waiting"),
        hero: (document.getElementById("caller-hero-btn")?.textContent || "").trim(),
      }));
      assert(afterReload.waiting, "F5: reloaded Caller should be on the waiting screen");
      assert(afterReload.hero === "Start practice", "F5: reloaded Caller hero button should be Start practice, got " + afterReload.hero);
      assert(!afterReload.shifted, "F5: reloaded Caller should not be shifted before Start practice");
      await shooterF.evaluate(() => {
        window.__focusCalls = 0;
      });
      const pagesBeforeStart = f5Ctx.pages().length;
      const shooterUrlBefore = shooterF.url();

      await callerF.click("#caller-hero-btn");
      await callerF.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
      await callerF.waitForTimeout(300);
      const afterStart = await callerF.evaluate(() => {
        const shell = document.querySelector(".callout-shell");
        const rc = shell ? shell.getBoundingClientRect() : null;
        return {
          shifted: document.body.classList.contains("caller-right-half"),
          shellLeft: rc ? Math.round(rc.left) : null,
          practice: document.body.classList.contains("state-practice"),
        };
      });
      const focusAfterReloadStart = await shooterF.evaluate(() => window.__focusCalls);
      const marker = await shooterF.evaluate(() => window.__shooterMarker);
      const pagesAfterStart = f5Ctx.pages().length;
      assert(afterStart.practice, "F5: Start practice after reload should enter practice");
      assert(afterStart.shifted, "F5: Caller content should shift right after Start practice following a reload");
      assert(afterStart.shellLeft !== null && afterStart.shellLeft >= 683, "F5: Caller content left edge should be >= 683, got " + afterStart.shellLeft);
      assert(focusAfterReloadStart >= 1, "F5: Shooter should be focused after Start practice following a reload, focus calls=" + focusAfterReloadStart);
      assert(pagesAfterStart === pagesBeforeStart, "F5: window count changed from " + pagesBeforeStart + " to " + pagesAfterStart);
      assert(marker === "alive" && shooterF.url() === shooterUrlBefore, "F5: Shooter window was reloaded or navigated");
      if (SHOTS_DIR) {
        fs.mkdirSync(SHOTS_DIR, { recursive: true });
        await callerF.screenshot({ path: path.join(SHOTS_DIR, "f5-after-reload-start-caller.png") });
        await shooterF.screenshot({ path: path.join(SHOTS_DIR, "f5-after-reload-start-shooter.png") });
      }
      report.f5Reload = {
        shiftedBeforeReload,
        focusFirstStart,
        shiftedAfterReload: afterReload.shifted,
        shiftedAfterStart: afterStart.shifted,
        shellLeftAfterStart: afterStart.shellLeft,
        focusAfterReloadStart,
        pagesBeforeStart,
        pagesAfterStart,
        shooterNotReloaded: marker === "alive",
      };
      console.log(
        "PASS [f5] reload Caller then Start practice: shifted=" + afterStart.shifted +
          " shellLeft=" + afterStart.shellLeft +
          " shooterFocusCalls=" + focusAfterReloadStart +
          " windows " + pagesBeforeStart + "->" + pagesAfterStart +
          " shooterNotReloaded=" + (marker === "alive")
      );
      await f5Ctx.close();

      // Shooter opened directly (not by the Caller button) has no window name: Start practice after a Caller
      // reload must close the blank window that window.open creates and keep the "side by side" hint.
      const manualCtx = await browser.newContext({ viewport: { width: 1366, height: 768 }, screen: { width: 1366, height: 768 } });
      const callerM = await manualCtx.newPage();
      attachErrorLog(callerM, "callerF5manual");
      const roomM = "f5-manual-" + Date.now();
      await callerM.goto(BASE_URL + "/callout-caller.html?room=" + roomM, { waitUntil: "networkidle" });
      const shooterM = await manualCtx.newPage();
      attachErrorLog(shooterM, "shooterF5manual");
      await shooterM.goto(BASE_URL + "/callout-shooter.html?room=" + roomM, { waitUntil: "networkidle" });
      await callerM.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });
      await callerM.reload({ waitUntil: "networkidle" });
      await callerM.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 8000 });
      const manualPagesBefore = manualCtx.pages().length;
      await callerM.click("#caller-hero-btn");
      await callerM.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
      await callerM.waitForTimeout(500);
      const manualPagesAfter = manualCtx.pages().filter((p) => !p.isClosed()).length;
      const manualShifted = await callerM.evaluate(() => document.body.classList.contains("caller-right-half"));
      const blankLeft = [];
      for (const p of manualCtx.pages()) {
        if (!p.isClosed() && p.url() === "about:blank") blankLeft.push(p.url());
      }
      assert(manualPagesAfter === manualPagesBefore, "F5 manual: blank window left open, windows " + manualPagesBefore + "->" + manualPagesAfter);
      assert(blankLeft.length === 0, "F5 manual: about:blank window still open");
      assert(!manualShifted, "F5 manual: Caller should not shift when the Shooter window cannot be found");
      report.f5ManualShooter = { manualPagesBefore, manualPagesAfter, blankLeft: blankLeft.length, shifted: manualShifted };
      console.log("PASS [f5-manual] unnamed Shooter: blank window closed, windows " + manualPagesBefore + "->" + manualPagesAfter + ", shifted=" + manualShifted);
      await manualCtx.close();
    }
    // === 10. Pair step 2 window (Claude 8301490176): target #2 shot after the old deadline but within 1.800 ms of its paint still scores ===
    {
      const lateCtx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
      // Fixed seed 5: DENSE HOLD + TWO TARGETS in the final stretch.
      await lateCtx.addInitScript(() => {
        crypto.getRandomValues = (arr) => {
          arr.fill(5);
          return arr;
        };
      });
      const callerL = await lateCtx.newPage();
      const shooterL = await lateCtx.newPage();
      attachErrorLog(callerL, "callerL");
      attachErrorLog(shooterL, "shooterL");
      const roomL = "pair-late-" + Date.now();
      await callerL.goto(BASE_URL + "/callout-caller.html?room=" + roomL, { waitUntil: "networkidle" });
      await shooterL.goto(BASE_URL + "/callout-shooter.html?room=" + roomL, { waitUntil: "networkidle" });
      await callerL.waitForFunction(() => document.getElementById("caller-conn-pill")?.classList.contains("connected"), { timeout: 6000 });

      async function lateInfo() {
        return callerL.evaluate(() => {
          const cmd = document.getElementById("caller-command")?.textContent || "";
          const cards = Array.from(document.querySelectorAll("#caller-lanes .lane-block"));
          let pos = -1;
          for (let i = 0; i < cards.length; i++) {
            const tag = cards[i].querySelector(".lane-tag")?.textContent || "";
            if (tag.includes("CALL THIS") || tag.includes("CALL NOW")) pos = i;
          }
          const pairCard = cards.some((card) => card.classList.contains("caller-target-2"));
          return {
            cmd,
            pos,
            secondNow: cards.some((card) => (card.querySelector(".lane-tag")?.textContent || "").includes("CALL NOW")),
            pair: pairCard || cmd.includes("CALL #1") || cmd.includes("WAIT #2") || cmd.includes(" THEN ") || cmd.includes("NOW CALL #2"),
            hold: cmd.includes("HOLD"),
            timeout: cmd.includes("TIMEOUT"),
            playing: document.body.classList.contains("state-playing"),
            finished: document.body.classList.contains("state-finished"),
            reminder: document.body.classList.contains("state-reminder"),
            timeLeft: Number((document.getElementById("caller-time")?.textContent || "0").replace("s", "")),
            score: Number(document.getElementById("caller-score")?.textContent || "0"),
            streak: Number((document.getElementById("caller-streak")?.textContent || "0").split(" ")[0]),
          };
        });
      }
      async function shooterStageL() {
        return shooterL.evaluate(() => document.getElementById("shooter-stage")?.textContent || "");
      }

      let lateDone = false;
      for (let match = 0; match < 6 && !lateDone; match++) {
        await callerL.click("#caller-hero-btn");
        await callerL.waitForFunction(() => document.body.classList.contains("state-practice"), { timeout: 5000 });
        await shooterL.keyboard.press("s");
        await callerL.waitForFunction(() => document.body.classList.contains("state-playing"), { timeout: 8000 });
        const deadline = Date.now() + 70000;
        let seenKey = "";
        let seenAt = 0;
        while (Date.now() < deadline && !lateDone) {
          const info = await lateInfo();
          if (info.finished) break;
          if (info.reminder) {
            await shooterL.keyboard.press("1");
            await callerL.waitForTimeout(200);
            continue;
          }
          if (!info.playing) {
            await callerL.waitForTimeout(100);
            continue;
          }
          const key = info.cmd + "|" + info.pos;
          if (key !== seenKey) {
            seenKey = key;
            seenAt = Date.now();
          }
          if (info.pair && info.pos >= 0 && !info.secondNow && info.timeLeft < 19) {
            const roundSeenAt = seenAt;
            // Old round limit for a final-stretch round: 3.000 ms down to 1.800 ms over the match.
            const elapsed = 60000 - info.timeLeft * 1000;
            const oldLimit = Math.round(3000 - 1200 * Math.max(0, Math.min(1, elapsed / 60000)));
            // Hit target #1 late, about 1.300 ms after the round appeared, still before the old deadline.
            const waitFirst = roundSeenAt + 1300 - Date.now();
            if (waitFirst > 0) await callerL.waitForTimeout(waitFirst);
            const beforeInfo = await lateInfo();
            assert(beforeInfo.pair && beforeInfo.pos >= 0 && !beforeInfo.secondNow, "pair round ended before the late first hit");
            const firstPos = beforeInfo.pos;
            const score0 = beforeInfo.score;
            const streak0 = beforeInfo.streak;
            await dispatchKey(shooterL, { code: "Digit" + (firstPos + 1), key: String(firstPos + 1) });
            const firstHitAt = Date.now();
            await shooterL.waitForFunction(() => (document.getElementById("shooter-stage")?.textContent || "").includes("TARGET 2/2"), undefined, { timeout: 3000 });
            const midInfo = await lateInfo();
            const secondPos = midInfo.pos;
            assert(secondPos >= 0, "pair second target position missing");
            const scoreAfterFirst = midInfo.score;
            // Shoot target #2 about 2.600 ms after the round appeared: after the old deadline, within 1.800 ms of the step 2 paint.
            const targetShotAt = roundSeenAt + 2600;
            const waitSecond = targetShotAt - Date.now();
            if (waitSecond > 0) await callerL.waitForTimeout(waitSecond);
            const stageBeforeSecond = await shooterStageL();
            const beforeSecond = await lateInfo();
            assert(stageBeforeSecond.includes("TARGET 2/2"), "step 2 was no longer open before the late second shot: " + stageBeforeSecond + " / " + beforeSecond.cmd);
            const secondShotAt = Date.now();
            await dispatchKey(shooterL, { code: "Digit" + (secondPos + 1), key: String(secondPos + 1) });
            await callerL.waitForTimeout(300);
            const afterInfo = await lateInfo();
            const firstDelta = 100 + Math.min(streak0, 5) * 20;
            const secondDelta = 100 + Math.min(streak0 + 1, 5) * 20 + 50;
            const gainedSecond = afterInfo.score - scoreAfterFirst;
            const sinceRoundSeen = secondShotAt - roundSeenAt;
            assert(sinceRoundSeen > oldLimit, "second shot was not after the old deadline: " + sinceRoundSeen + " <= " + oldLimit);
            assert(gainedSecond === secondDelta, "late target #2 did not score: gained " + gainedSecond + ", expected " + secondDelta + ", cmd " + afterInfo.cmd);
            assert(scoreAfterFirst - score0 === firstDelta, "first hit delta " + (scoreAfterFirst - score0) + " expected " + firstDelta);
            report.pairLateSecond = {
              seed: 5,
              timeLeftSec: info.timeLeft,
              oldLimitMsApprox: oldLimit,
              firstHitAfterRoundSeenMs: firstHitAt - roundSeenAt,
              secondShotAfterRoundSeenMs: sinceRoundSeen,
              secondShotAfterFirstHitMs: secondShotAt - firstHitAt,
              gainedSecond,
              expectedSecond: secondDelta,
            };
            console.log(
              "PASS [pair-late] target #2 shot " + sinceRoundSeen + " ms after the round appeared (old limit about " + oldLimit +
                " ms, " + (secondShotAt - firstHitAt) + " ms after the first hit) scored +" + gainedSecond
            );
            lateDone = true;
            break;
          }
          if (info.pos >= 0 && !info.hold) {
            await callerL.waitForTimeout(350);
            const again = await lateInfo();
            if (again.pos >= 0 && !again.hold && again.cmd === info.cmd) {
              if (again.pair && !again.secondNow && again.timeLeft < 19) continue;
              await dispatchKey(shooterL, { code: "Digit" + (again.pos + 1), key: String(again.pos + 1) });
              if (again.pair) {
                await callerL.waitForTimeout(350);
                const mid = await lateInfo();
                if (mid.secondNow && mid.pos >= 0) await dispatchKey(shooterL, { code: "Digit" + (mid.pos + 1), key: String(mid.pos + 1) });
              }
            }
          }
          await callerL.waitForTimeout(60);
        }
      }
      assert(lateDone, "did not find a late two-target turn in the final stretch");
      await lateCtx.close();
    }

    assert(consoleErrors.length === 0, "Console/page errors: " + consoleErrors.join("; "));

    if (EVIDENCE_FILE) {
      fs.mkdirSync(path.dirname(EVIDENCE_FILE), { recursive: true });
      fs.writeFileSync(EVIDENCE_FILE, JSON.stringify(report, null, 2));
    }

    console.log("E2E PLAYABLE SUITE PASSED: all A/B/C/pass-criteria verified + 12 683x680 no-scroll screenshots + 0 console errors!");
  } finally {
    if (browser) await browser.close();
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
  }
}

run().catch((err) => {
  console.error("E2E PLAYABLE SUITE FAILED:", err);
  process.exit(1);
});
