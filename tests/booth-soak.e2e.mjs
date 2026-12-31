import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const PORT = 4179;
const BASE_URL = `http://127.0.0.1:${PORT}`;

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

async function run() {
  const server = await startPreviewServer();
  const consoleErrors = [];
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });

    // Open Monitor 1 (Game Kiosk) and Monitor 2 (Offline Live Leaderboard)
    const kiosk = await context.newPage();
    const board = await context.newPage();

    kiosk.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[kiosk] ${msg.text()}`);
    });
    board.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[board] ${msg.text()}`);
    });

    await kiosk.goto(`${BASE_URL}/index.html`, { waitUntil: "networkidle" });
    await board.goto(`${BASE_URL}/leaderboard.html`, { waitUntil: "networkidle" });

    // Verify Reaction Duel full end-to-end loop + live Monitor 2 sync + clean booth reset (2 consecutive fans)
    for (const fan of ["C9_BLITZ1", "C9_BLITZ2"]) {
      await kiosk.fill("#callsign-input", fan);
      await kiosk.click("#mode-reaction-btn");
      await kiosk.click("#start-play-btn");
      // The one-player game opens a short practice first. Press S to skip it.
      await kiosk.waitForSelector("#practice-overlay-1p:not(.hidden)");
      await kiosk.keyboard.press("s");
      await kiosk.waitForFunction(() => window.__SKYBLITZ__.getState() === "playing");

      // Play all 10 rounds by clicking spawned reaction_node targets
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const state = await kiosk.evaluate(() => window.__SKYBLITZ__.getState());
        if (state === "gameover") break;
        const targets = await kiosk.evaluate(() => window.__SKYBLITZ__.getTargets());
        if (targets.length > 0) {
          const box = await kiosk.locator("#game-canvas").boundingBox();
          await kiosk.mouse.click(box.x + targets[0].x, box.y + targets[0].y);
        }
        await kiosk.waitForTimeout(80);
      }

      const finalState = await kiosk.evaluate(() => window.__SKYBLITZ__.getState());
      if (finalState !== "gameover") {
        throw new Error(`Expected gameover state for ${fan}, got ${finalState}`);
      }

      // Verify Monitor 2 synced immediately via BroadcastChannel/localStorage
      await board.waitForTimeout(150);
      const boardText = await board.textContent("#reaction-table-container");
      if (!boardText || !boardText.includes(fan)) {
        throw new Error(`Monitor 2 leaderboard did not sync score for ${fan}`);
      }

      // Clean booth reset back to Attract Lobby
      await kiosk.click("#back-lobby-btn");
      const lobbyVisible = await kiosk.isVisible("#start-overlay");
      if (!lobbyVisible) throw new Error("Lobby overlay did not reappear after booth reset");
    }

    // Verify Booth Blitz starts cleanly and hits targets
    await kiosk.fill("#callsign-input", "C9_PRO");
    await kiosk.click("#mode-blitz-btn");
    await kiosk.click("#start-play-btn");
    // The one-player game opens a short practice first. Press S to skip it.
    await kiosk.waitForSelector("#practice-overlay-1p:not(.hidden)");
    await kiosk.keyboard.press("s");
    await kiosk.waitForFunction(() => window.__SKYBLITZ__.getState() === "playing");
    await kiosk.waitForTimeout(250);
    const blitzTargets = await kiosk.evaluate(() => window.__SKYBLITZ__.getTargets());
    if (blitzTargets.length === 0) throw new Error("No Booth Blitz targets spawned");
    const box = await kiosk.locator("#game-canvas").boundingBox();
    await kiosk.mouse.click(box.x + blitzTargets[0].x, box.y + blitzTargets[0].y);
    await kiosk.waitForTimeout(120);
    const scoreText = await kiosk.textContent("#hud-score");
    if (!scoreText || scoreText === "0") {
      throw new Error(`Expected non-zero score after hitting Booth Blitz target, got ${scoreText}`);
    }

    if (consoleErrors.length > 0) {
      throw new Error(`Console errors detected: ${consoleErrors.join("; ")}`);
    }

    console.log("E2E BOOTH SOAK TEST PASSED: 2 full Reaction Duel runs synced to Monitor 2 + Booth Blitz verified + 0 console errors!");
  } finally {
    if (browser) await browser.close();
    // npx starts the preview server as a child. Stop the whole process group,
    // otherwise that child keeps the stdio pipes open and the test never exits.
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
