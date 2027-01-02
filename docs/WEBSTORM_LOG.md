# WebStorm log — SKYBLITZ CALLOUT shapes change (issue 15)

All times are local Asia/Saigon (UTC+7), 2026-12-27. Branch `feat/callout-prototype`, base `6078cf4`.

| Local time | IDE feature | Used for |
|---|---|---|
| 05:03 | Project open (Trust Project) on DISPLAY :2, config `/var/tmp/webstorm-home` | :30 instance closed cleanly (SIGTERM) first; reopened `/var/tmp/skyblitz/callout-fix`. No JetBrains sign-in. |
| 05:04–05:07 | Editor (files loaded from disk, saved with Ctrl+S) | Shapes MOON/BOLT/FISH/KEY (`types.ts`, new `shapes.ts`), Stage 3 per-round shape swap (`engine.ts`), keys 1–4 by position (`shooter-main.ts`), playtest gating + role sentence + call-to-shot wording + Start label + reload notice (`caller-main.ts`, new `ui-helpers.ts`, HTML/CSS), export without names (`latency.ts`), new `tests/callout-shapes.test.ts`. |
| 05:07 | Refactor → Rename (Shift+F6) | `CalloutEngine.pickRandomLane` → `pickRandomTargetLane` (4 occurrences updated). |
| 05:08 | Run Configuration "Vitest Unit Tests" | 8 files, 41/41 tests passed, exit code 0. |
| 05:11 | Git tool window → Commit (IDE Git UI, Ctrl+Enter) | Commit `720dd675e67aba33041356e369028502424f8415` on `feat/callout-prototype`: 11 files, `.idea/*` left uncommitted. |
| 05:12 | Git tool window → Commit | Follow-up commit adding this log file. |

## P2 CALLOUT fixes (lane tags + Caller telemetry gating)

Base commit `4e7af09`. The edits below were typed in the WebStorm editor; no script wrote the files directly.

| Local time | IDE feature | Used for |
|---|---|---|
| 05:42 | Editor | `src/callout/shooter-main.ts` `applyShapeLayout`: set `.lane-tag` text to `KEY ${i + 1}` per position. |
| 05:43 | Editor | `callout-caller.html`: `playtest-only` + `hidden` on the Last call-to-shot and Median / P90 HUD boxes. |
| 05:44–05:46 | Editor | `tests/callout-shapes.test.ts`: P2 regression describe (source check of tag relabel + DOM check of playtest gating). |
| 05:46 | Run Configuration "Vitest Unit Tests" | 8 files, 43/43 tests passed, exit code 0 (started 22:46:16 UTC). |
| 05:48 | Git tool window → Commit (IDE Git UI) | Commit `a04d360c1eae15c1458067300254dda2f49dcffb` (parent `4e7af09`) on `feat/callout-prototype`: 4 files, `.idea/*` left uncommitted, not pushed. Code analysis flagged 2 warnings on commit. |

| 05:59 | Editor | Follow-up typed in WebStorm: `tests/callout-shapes.test.ts` no longer imports `node:fs`; uses Vite `?raw` imports (`vite/client` reference) so `tsc --noEmit` passes. |

## Discipline rework after Tùng's playtest (issue 15, Claude spec 8204587511)

Branch `feat/callout-rework-discipline-20261230`, base `ea04dfb` (game source inside playtest package `1da041e0…5d39`).
All times Asia/Saigon (UTC+7), 30/12/2026. Written while working, not reconstructed later.

**Honesty note:** this session had no desktop, so the WebStorm GUI was **not** used. Code was written from the terminal with scripts/patches. The only WebStorm usage here is the **WebStorm 2026.3.2 command-line tools** (`format.sh`, `inspect.sh`). GUI steps are listed at the end for a separate desktop session.

| Time (UTC+7) | Where | Step |
|---|---|---|
| 07:29 | terminal (git) | Created branch from `ea04dfb`. Baseline `npx vitest run`: 8 files, 43/43 passed. |
| 07:30–07:37 | terminal | New `src/callout/seed.ts` (seeded plans, 2-of-5 variants); engine: HOLD, change-of-mind (0.5 s), practice state machine, pace ramp, tiers, seed in summary. Legacy tests adapted to the new round kinds. Commit `72090b6`. |
| 07:38 | terminal | Pace tuning so rounds per 60 s rise ≥50% vs `ea04dfb`. Commit `0d1dfde`. |
| 07:39–07:46 | terminal | Practice panels and role lines on Caller/Shooter, skip key S, call-to-shot strip, tier/seed result, leaderboard seed column, 1P practice on `index.html`, new `tests/callout-discipline.test.ts`, `scripts/simulate-callout.ts`, `scripts/measure-rounds.ts`. Commit `249f4df`. |
| 07:50–07:57 | terminal + headless Chrome | Smoke found the Shooter could not fire during practice (`roundActive` false in the Shooter snapshot). Fixed, plus end badge and hidden practice button. Commit `5951f8e`. 9 files, 62/62 tests passed. |
| 07:57 | **WebStorm CLI** `format.sh -r -dry` | Project has no code-style file, so every file was skipped ("No style"). Output: `docs/webstorm-rework/format-dry-run-project-style.txt`. |
| 07:58 | **WebStorm CLI** `format.sh -r -dry -allowDefaults` | With factory defaults all 34 files "Need reformatting" (defaults differ from the repo style, including untouched files). Not applied, to avoid a style-only rewrite. Output: `docs/webstorm-rework/format-dry-run-allow-defaults.txt`. |
| 07:58–07:59 | **WebStorm CLI** `inspect.sh -e -format plain` | Whole-project inspection, exit 0. Output: `docs/webstorm-rework/inspect-plain.txt`. Flagged unused `buildMatchPlanWithVariants`, `getSeedHex`, `getPlanForTest`, `shooterTraffic`. |
| 08:00 | terminal | Removed those unused symbols. Commit `ecf83dc`. Re-ran `inspect.sh`: those four findings are gone. 62/62 tests passed, `tsc --noEmit` clean. |

### GUI steps still to do in a desktop WebStorm session
1. Open `/workspace/skyblitz-callout-15` in WebStorm 2026.3.2 on branch `feat/callout-rework-discipline-20261230`, screenshot the project tree and Git log.
2. Run Configuration "Vitest Unit Tests" and screenshot the result (expected 9 files, 62/62).
3. Run Configuration "Production Build" and screenshot.
4. Code → Inspect Code on the project, screenshot the inspection summary.
5. Optional: Code → Reformat Code on the changed files with the project style, screenshot.
6. Git tool window → show the diff of each rework commit, screenshot.
7. Append the GUI rows to this log with real times.

## Rework 30/12 — GUI session

| Time (UTC+7) | IDE feature | Result |
|---|---|---|
| 08:06 | Project open (Trust Project) | Opened /workspace/skyblitz-callout-15 on feat/callout-rework-discipline-20261230 at eb41c7f with the project tree visible. |
| 08:06 | Run Configuration "Vitest Unit Tests" | 9 test files, 62/62 tests passed, exit code 0. |
| 08:06 | Run Configuration "Production Build" | npm run build succeeded; Vite built in 335ms, exit code 0. |
| 08:07 | Code → Inspect Code (whole project) | 176 findings: 57 warnings, 15 weak warnings, 7 grammar errors, 91 typos, 6 style suggestions. No errors listed. Nothing auto-fixed. |
| 08:08 | Git tool window → Log | Selected the six commits 72090b6 through eb41c7f on top of ea04dfb (25 changed files); viewed the src/callout/engine.ts diff of 72090b6. |

## Pace fix 30/12 (Claude 8208095270)

| Time (UTC+7) | IDE feature | Result |
|---|---|---|
| 10:06–10:07 | Editor, src/callout/engine.ts | Reviewed PACE linear ramp and changed it: normal 1500→950 ms became 3000→1800 ms; HOLD 850→650 ms became 1900→1500 ms; gap 30→10 ms became 350→200 ms. The reviewer described a decreasing ramp, and PACE already shrinks linearly over the match, so each first value was used as the start and each second value as the end/floor. Tiers changed from ACE 3600, GOLD 2600, SILVER 1700, BRONZE 900 to 7000, 5500, 4000, 2000. |
| 10:08 | Editor, src/callout/engine.ts | Shooter presses during the first 350 ms of each round are ignored without penalty. |
| 10:09–10:11 | Run Configuration "Vitest Unit Tests"; Editor | Initial run failed because existing tests relied on old timing and tiers. Updated those tests and added tests for a late press ignored on a HOLD round and for a perfect pair with 1300 ms latency hitting at least 90% of non-HOLD rounds. |
| 10:12 | Run Configurations "Vitest Unit Tests" and "Production Build" | 9 files, 64/64 tests passed; production build succeeded. |
| 10:13–10:14 | Editor | Enabled ?playtest=1 by default for both URLs in the external package's serve-callout.ps1; added result-export instructions to its HUONG-DAN.txt and to README.md. |
| 10:15 | Code → Inspect Code (src/callout) | 22 warnings, 4 weak warnings, 1 grammar error, 13 typos, 1 style suggestion. |
| 10:16 | Commit tool window | Committed gameplay changes as 6d12719 and tests as 49a9fe6; excluded .idea files. |
| 10:16–10:18 | Inspections panel; Editor quick-fixes | Inlined redundant cleanedPair in engine.ts; made rng, fixedSeed, injectedRng and forcedVariants readonly (typed injectedRng as boolean to satisfy the build); removed unused SHAPE_NAMES from types.ts; simplified redundant conditions in canSendGameTraffic in sync.ts; added generic fallback fonts to CSS font-family declarations. Skipped typos, grammar and remaining CSS warnings. |
| 10:19–10:20 | Run Configurations; rerun inspections | An intermediate production build failed on injectedRng readonly typing; fixed it. Final run: 64/64 tests passed and production build succeeded. Reinspection: 11 CSS warnings, 1 grammar error, 13 typos, 1 style suggestion; no JavaScript or TypeScript findings. |

## Updated review 30/12 (Claude 8208514533)

| Time (UTC+7) | IDE feature | Result |
|---|---|---|
| 10:23 | Editor | Retained the earlier pace, 350 ms input-ignore window, tiers, playtest default and inspection fixes. |
| 10:24 | Editor, src/callout/engine.ts | Before the 500 ms change-of-mind switch, every shot is wrong: the original decoy costs 200 and any other cell is a normal wrong shot. |
| 10:24–10:25 | Editor, src/callout/seed.ts | Round 1 is always normal; rounds 2–5 contain at least one HOLD and one change-of-mind round at seed-chosen positions. |
| 10:25–10:26 | Editor | Removed shiftPulseSeq and the Shooter gold border, leaving the change cue to the Caller. Set hidden-shape aria-label to "Hidden shape, key N" and restore the normal label when unhidden. Added both practice instruction lines to the Caller and Shooter practice panels. |
| 10:26 | Run Configuration "Vitest Unit Tests" | 5 tests failed and 59 passed because existing tests expected fixed opening rounds or the Shooter pulse. |
| 10:27–10:29 | Editor, tests | Updated existing tests and added tests for 499 ms and 500 ms, seeded opening rounds, and skipping round 2. |
| 10:30 | Run Configurations "Vitest Unit Tests" and "Production Build" | 9 files, 68/68 tests passed; production build succeeded, both with exit code 0. |
| 10:31 | Editor, Commit tool window | Recorded the updated review and prepared logical local commits, excluding .idea files. No push. |

## UI fit session 30/12/2026 (UTC+7)

| Commit | Change | Vitest |
|---|---|---|
| 614636b | Fit practice and play into a 680 px viewport. | 68/68 passed |
| 3df0ef8 | Added the Caller command line above the shapes and tests for it. | 73/73 passed |
| 6fe365f | Reset the Shooter badge when a new round starts and added tests. | 75/75 passed |
| 28878aa | Show the pace ramp in the read-only playtest Round Timeout field. | 75/75 passed |

Before each commit, `npx tsc --noEmit`, `npx vitest run` and `npm run build` passed in the WebStorm built-in terminal.

Every file edit was made in the WebStorm editor by pasting the full file contents from the corresponding prepared `ui-fit/steps/` file; no source code was typed. The first commit used normal paste initially, and `src/callout/caller-main.ts` was pasted again with Paste Simple because the normal paste changed its indentation. Subsequent edits used Paste Simple to preserve exact content.

- 614636b: `src/callout/callout.css`, `src/callout/caller-main.ts`, `src/callout/shooter-main.ts` — pasted.
- 3df0ef8: `callout-caller.html`, `src/callout/caller-main.ts`, `src/callout/callout.css`, `src/callout/ui-helpers.ts`, `tests/callout-ui-fit.test.ts` — pasted.
- 6fe365f: `src/callout/ui-helpers.ts`, `src/callout/shooter-main.ts`, `tests/callout-ui-fit.test.ts` — pasted.
- 28878aa: `callout-caller.html`, `src/callout/caller-main.ts`, `src/callout/callout.css` — pasted.
- This log entry: `docs/WEBSTORM_LOG.md` — prepared as text and pasted into the WebStorm editor.

Each committed file was byte-identical to its prepared version. Commits were made through the WebStorm Commit tool window, excluding `.idea` files. No push.

## Key digits, practice text and press time session 30/12/2026 (UTC+7)

| Commit | Change | Vitest |
|---|---|---|
| c558a27 | Judged the 350 ms grace window and the change-of-mind switch by the Shooter press time; dropped presses before the round start or with an invalid time; added press-time tests. | 86/86 passed |
| 830a925 | Showed the key digit 1-4 on each Shooter card in practice and play, kept inside the card when a shape is hidden; added digit tests. | 89/89 passed |
| cc2d3b0 | Enlarged the practice role line to 28 px and the practice rule lines to 16 px. | 89/89 passed |

Before each commit, `npx tsc --noEmit`, `npx vitest run` and `npm run build` passed in the WebStorm built-in terminal.

The first commit was applied in full through WebStorm's Git > Patch > Apply Patch using `keys/patches/01-engine.patch`. The remaining file edits were made in the WebStorm editor by pasting the full file contents from the corresponding prepared `keys/steps/` file with Paste Simple (Ctrl+Alt+Shift+V). No source code was typed.

- c558a27: `src/callout/engine.ts`, `tests/callout-press-time.test.ts`, `tests/fixtures-same-clock.json` — applied via patch.
- 830a925: `callout-shooter.html`, `src/callout/shooter-main.ts`, `src/callout/callout.css`, `tests/callout-shapes.test.ts`, `tests/callout-key-digits.test.ts` — pasted.
- cc2d3b0: `src/callout/callout.css` — pasted.
- This log entry: `docs/WEBSTORM_LOG.md` — prepared as text and pasted into the WebStorm editor.

Each committed file was byte-identical to its prepared version. Commits were made through the WebStorm Commit tool window, excluding `.idea` files. No push.

WebStorm showed no "Commit contains problems" notification for c558a27. It showed "Commit contains problems" with 1 warning after both 830a925 and cc2d3b0. Code analysis after 830a925 showed `tests/callout-shapes.test.ts` line 130: redundant character escape `\)` in RegExp. Code analysis after cc2d3b0 showed `tests/callout-shapes.test.ts` line 190: redundant character escape `\)` in RegExp. These warnings were left unchanged.

## Documentation update session 31/12/2026 (UTC+7)

| Commit | Change | Vitest |
|---|---|---|
| 5a7c9ca | Replaced `AI_SHOWCASE.md` with the reviewed submission story. | 89/89 passed |
| 4fd9df1 | Replaced `README.md` with CALLOUT instructions. | 89/89 passed |
| 19446fd | Deleted `docs/SIMULATION_RESULTS.txt` and `docs/ROUNDS_PER_60S.txt`. | 89/89 passed |

The documentation content was prepared outside the IDE. `AI_SHOWCASE.md` and `README.md` were replaced in the WebStorm editor with the full contents of the corresponding prepared `docs-update/steps/` files using Paste Simple (Ctrl+Alt+Shift+V). The two old result files were deleted using WebStorm's delete action. This log entry was prepared as text and appended with Paste Simple.

Before each of these commits, `diff` confirmed the expected changes, and `npx tsc --noEmit`, `npx vitest run` (12 files, 89/89 tests passed) and `npm run build` passed in the WebStorm built-in terminal.

Commits were made through the WebStorm Commit tool window, excluding `.idea` files. No push.

## README fixes session 31/12/2026 (UTC+7)

| Commit | Change | Vitest |
|---|---|---|
| 8b0686f | Fixed four places in `README.md`: what happens when a window closes, the scope of `npm run test:e2e`, the `?playtest=1` condition for exporting results, and replacing the Windows package section with a **Play in the browser** placeholder. | 89/89 passed |

The documentation content was prepared outside the IDE. `README.md` was replaced in the WebStorm editor with the full contents of the prepared `readme-fix/steps/step1-readme/README.md` using Paste Simple (Ctrl+Alt+Shift+V). This log entry was prepared as text and appended with Paste Simple.

Before each of these commits, `diff` confirmed the expected changes, and `npx tsc --noEmit`, `npx vitest run` (12 files, 89/89 tests passed) and `npm run build` passed in the WebStorm built-in terminal.

Commits were made through the WebStorm Commit tool window, excluding `.idea` files. No push.

## Late-press wording and AI_SHOWCASE sync session 31/12/2026 (UTC+7)

A single commit on top of `6156a4c` updated `README.md` line 34 with the wording from `DEVPOST.md` in tung-ai-lab at `4be63499`, replaced `AI_SHOWCASE.md` with an exact copy of `thi-dau/skyblitz/bai-nop-20261231/AI_SHOWCASE.md` at `4be63499`, and appended this log entry to `docs/WEBSTORM_LOG.md`. No game code changed.

The documentation content and the patch `readme-350ms/patches/01-sync-docs-350ms.patch` were prepared outside the IDE. The patch was applied in WebStorm with Git > Patch > Apply Patch. A first commit (`b681b72`, never pushed) carried an inaccurate version of this entry; it was amended in WebStorm with this corrected text before any push.

`npx tsc --noEmit`, `npx vitest run` (12 files, 89/89 tests passed) and `npm run build` passed on the prepared files in a separate worktree before the commit, and again on the committed tree in the box shell (outside WebStorm) after it.

This commit was made, and then amended, in the WebStorm GUI through the Commit tool window, excluding `.idea` files. The push is done from the command line because WebStorm's push asks for a GitHub login.

## Homepage CALLOUT and browser links session 31/12/2026 (UTC+7)

A single commit on top of `d876996`, for branch `feat/callout-rework-discipline-20261230`, changes three files:

- `index.html`: adds a large **CALLOUT** block at the top with the line "Two fans, two screens, sixty seconds. One sees the target. The other has the trigger." and a **Play CALLOUT (2 players)** button linking to `./callout-caller.html`. The original game is below it under **One-player mode**. The two small CALLOUT buttons previously in the one-player header are removed because they duplicated the main button and opened their pages in different ways.
- `README.md`: fills in **Play in the browser** with the Caller link and the **Open Shooter Window** instructions, following the **Try it** section of `DEVPOST.md` in tung-ai-lab at `61d815d4`.
- `docs/WEBSTORM_LOG.md`: appends this entry.

`callout-*.html` and `src/callout/` are unchanged.

The content and the patch `video-and-form/homepage/patches/01-homepage-callout.patch` were prepared outside the IDE. The patch is applied in WebStorm with Git > Patch > Apply Patch.

`npx tsc --noEmit`, `npx vitest run` (12 files, 89/89 tests passed) and `npm run build` passed on the prepared files in a separate worktree, in the shell outside WebStorm. `npm run test:e2e` failed because the existing test still expects the one-player game to start without practice; the same test failed in the same way on the unchanged `d876996`.

The commit is made in the WebStorm GUI through the Commit tool window, excluding `.idea` files. The push is done from the command line because WebStorm's push asks for a GitHub login.

## E2E practice skip and favicon session 31/12/2026 (UTC+7)

A single commit on top of `cbd8c74`, for branch `feat/callout-rework-discipline-20261230`, changes three files:

- `tests/booth-soak.e2e.mjs`: after each of the two one-player starts, the test waits for the practice overlay `#practice-overlay-1p` and presses `S` to skip practice, then waits until the game state is `playing`. No other assertion was loosened, and console errors still fail the test. The preview server is started with `detached: true`, and the cleanup stops the whole process group. Without that, killing the `npx` wrapper left the Vite preview child holding the stdio pipes, so the test printed its result and then never exited.
- `public/favicon.ico`: a self-drawn crescent moon on a dark rounded square, in 16, 32 and 48 pixel sizes. Vite copies it to the site root. `index.html`, `callout-caller.html` and `callout-shooter.html` have no icon link, so the browser requests `/favicon.ico`. The root file answers that request, and `callout-*.html` were not modified.
- `docs/WEBSTORM_LOG.md`: appends this entry.

The content and the patch were prepared outside the IDE. The patch is applied in WebStorm with Git > Patch > Apply Patch.

The four checks were run in the shell, outside WebStorm, on the prepared files in a separate worktree:

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 12 files, 89/89 tests passed, exit 0.
- `npm run build`: exit 0. `dist/favicon.ico` is present.
- `npm run test:e2e`: exit 0. Output: `E2E BOOTH SOAK TEST PASSED: 2 full Reaction Duel runs synced to Monitor 2 + Booth Blitz verified + 0 console errors!`

The commit is made in the WebStorm GUI through the Commit tool window, excluding `.idea` files. The push is done from the command line because WebStorm's push asks for a GitHub login.


## Correction: 27/12 05:04–05:07 session 01/01/2027 (UTC+7)

Per Claude's review on issue 15 (comment 8270647695): the code listed in the first table for 05:04–05:07 on 27/12 (the MOON/BOLT/FISH/KEY shapes change, commit `720dd67`) was written to the files by a script outside the IDE and only then opened in the WebStorm editor and saved. It was not typed in WebStorm. This was disclosed at the time on issue 15 (comment 8104605247). The Refactor → Rename, test run and commit steps in that table were done in WebStorm. The earlier commits `029dadb` (first CALLOUT version) and `6078cf4` (sync dedupe and one Caller per room) have no WebStorm session in this log and were made outside the IDE.

This correction and the `AI_SHOWCASE.md` update (based on tung-ai-lab `2544b7f3`, `thi-dau/skyblitz/bai-nop-20261231/AI_SHOWCASE.md`) were prepared outside the IDE as a patch and applied in WebStorm with Git > Patch > Apply Patch. No game code changed.
## Feature round: "Mở lên là chơi được" (02/01/2027, UTC+7)

Branch: `feat/callout-playable-20270102` (branched from `547dfb99`, not merged into `main`).
Context: The 01/01/2027 playtest on the public build `1214171e` recorded 69 turns and 0 shots. Per Claude's finalized brief on issue 15 (comment 8285564093) following An's review (comment 8285074741), this round fixes input handling, adds no-shot recovery, enforces 0-hit scoring rules, simplifies the first screen for 683×680 side-by-side play, and adds a 3-2-1 countdown plus four WebAudio sounds with a mute toggle.

The code, tests, and this log entry were prepared outside the IDE as a reviewed patch series, then applied in WebStorm with Git > Patch > Apply Patch, verified, and committed in WebStorm (excluding `.idea` files). Pushing to GitHub is done from the command line.

Commits in this series (commit hashes as committed in WebStorm):
1. `9fbe0c5` — `fix(callout): block browser auto-translation on all four pages`
2. `5fe3f21` — `feat(callout): parse Shooter shot keys via ev.code first, ignore repeat/inputs, and warn on Caller keys`
3. `71ca541` — `feat(callout): add 0-hit scoring guard, no-shot reminder pause, and 3-2-1 countdown`
4. `ade07d5` — `feat(callout): add four self-made WebAudio sounds with mute button`
5. `077493e` — `feat(callout): redesign first screen, side-by-side layout, connection recovery, and 683x680 no-scroll fit`
6. `c4a7c4d` — `test(e2e): add Playwright e2e suite for playable round, 683x680 fit, and full-cycle timing`
7. (this commit) — `docs(callout): record playable round in WebStorm log`

Verification run on the prepared branch:
- `npm test` (`vitest run`): 16 files, 106/106 tests passed.
- `npm run build` (`tsc --noEmit && vite build`): exit 0.
- `npm run test:e2e` (`tests/booth-soak.e2e.mjs`): exit 0, 0 console errors.
- `npm run test:e2e:playable` (`tests/callout-playable.e2e.mjs`): exit 0, 0 console errors, 12 screenshots at 683×680 with zero overflow.

## Layout follow-up after Claude review 8286805192 (02/01/2027, UTC+7)

Branch: `feat/callout-playable-20270102`, starting from `9eafef62`. Not merged into `main`.

Claude's review 8286805192 passed shooting, reminders and scoring, and blocked on layout: on a 1366×768 laptop the Shooter opens on the left half and covers the left part of the Caller. It also asked for taller shape cards and a taller "SAY:" line at 683×680, and for evidence files saved as `.txt` because `.gitignore` ignores `*.log`.

The layout edits and the new e2e case were typed in the WebStorm editor, following `round2/TYPING-SCRIPT.md`. They were not applied as a patch. `test`, `build` and `test:e2e:playable` were run from the npm scripts in `package.json` inside WebStorm, and `git diff 9eafef6 HEAD` was compared with the prepared reference diff (identical apart from index lines). This log entry was prepared as text and pasted into the editor.

Changes:
- `src/callout/caller-main.ts`: after the Caller opens the Shooter, add `caller-right-half` on `<body>` only when the Caller is wider than 60% of the screen and the Shooter window is on the left part of the same screen. When that class is set, the "side by side" sentences and the drag hint are not shown.
- `src/callout/callout.css`: `body.caller-right-half .callout-shell` uses `margin-left: 50vw`. At 683×680 the shape cards, the shape drawings and the "SAY:" line are taller.
- `tests/callout-playable.e2e.mjs`: added a 1366×768 case. It opens the Shooter from the Caller button, checks that no visible Caller element starts inside the left 683 px in all six states, and writes one overlap composite per state.

Commits:
1. `fe2ed77` — `fix(callout): move Caller to the right half when the Shooter opens on the left, taller cards`
2. `5b10321` — `test(e2e): 1366x768 overlap check, no Caller element in the left 683 px`
3. (this commit) — `docs(callout): record layout follow-up in WebStorm log`

Results:
- `npm test`: 16 files, 106/106 passed.
- `npm run build`: exit 0.
- `npm run test:e2e` (booth soak): passed, 0 console errors, run on the prepared files outside the IDE.
- `npm run test:e2e:playable`: passed, including `PASS [layout]` for not connected, connected, practice, playing, reminder pause and match over.

## Layout follow-up after Claude review 8287942031 (02/01/2027, UTC+7)

Branch: `feat/callout-playable-20270102`, starting from `2a918f53`. Not merged into `main`.

Claude's review 8287942031 passed the overlap fix and asked for three small layout fixes: recompute the Caller right shift on resize and keep it only while the Caller is wider than 60% of the screen; size the shape cards from the content area width and hide Time Left, Pair Score and Call-to-shot during practice at every screen size; make Start practice enter practice round 1 directly.

The code edits were typed in the WebStorm editor, following `round3/TYPING-SCRIPT.md`. They were not applied as a patch. `test`, `build` and `test:e2e:playable` were run from the npm scripts in `package.json` inside WebStorm, and `git diff 2a918f5 HEAD` was compared with the prepared reference diff (identical apart from index lines). This log entry was prepared as text and pasted into the editor.

Changes:
- `src/callout/caller-main.ts`: remember that the Shooter was opened on the left and the screen width at that moment. Recompute `caller-right-half` on resize and on the 50 ms tick, and keep the right shift only while the Caller is wider than 60% of that screen width. Start practice, from the hero button and from the top-bar button, calls `continuePractice` so practice starts at round 1.
- `src/callout/callout.css`: hide the practice HUD and the call-to-shot strip at every screen size. Set the shape card height from the content container width (`cqw`), capped by viewport height.
- `tests/callout-playable.e2e.mjs`: the old "Show practice round 1" click is replaced by a check that the button stays hidden. Added a wide → half → wide resize case, and card-height checks at 1366×680, 1536×730 and 1920×950 in practice and in play.

Commits:
1. `80ff4dd` — `fix(callout): recompute right-half on resize, size cards by content width, start practice directly`
2. `8cc9393` — `test(e2e): resize back-and-forth and card height at three sizes`
3. (this commit) — `docs(callout): record round 3 layout follow-up in WebStorm log`

Results:
- `npm test`: 16 files, 106/106 passed.
- `npm run build`: exit 0.
- `npm run test:e2e` (booth soak): passed, 0 console errors, run on the prepared files outside the IDE.
- `npm run test:e2e:playable`: passed, including the resize case (shift on, off at half screen, on again) and card height at least 35% of the window height at all three sizes in practice and in play.

## Shooter TARGET 1/2 follow-up after Claude review 8289331542 (02/01/2027, UTC+7)

Branch: `feat/callout-playable-20270102`, starting from `5840bc1`. Not merged into `main`.

Claude's review 8289331542 found that the Shooter screen showed `TARGET 1/2` on a two-target turn before the first shot. A turn with that line was never HOLD, so the Shooter could guess HOLD without listening.

The code and test edits were typed in the WebStorm editor, following `round3b/TYPING-SCRIPT.md` and `round3b/TYPING-SCRIPT-fix.md`. They were not applied as a patch. `test`, `build` and `test:e2e:playable` were run from the npm scripts in `package.json` inside WebStorm; the final `test:e2e:playable` run in WebStorm passed (`PASS [pair]` +310, `PASS [leak]`). `git diff 5840bc1 HEAD` was compared with the prepared reference diff (identical apart from index lines). This log entry was prepared as text and pasted into the editor. The typing script does not touch `docs/WEBSTORM_LOG.md`.

Changes:
- `src/callout/engine.ts`: in the Shooter snapshot, `requiredSteps` stays 1 until `completedSteps` is at least 1. After the first hit of a two-target turn it becomes 2, and the Shooter shows `TARGET 2/2`. The Caller screen is unchanged.
- `tests/callout-shooter-required-steps.test.ts`: new unit test. Across 160 matches it checks that every open turn with no step hit has `requiredSteps === 1` in the Shooter payload, including two-target turns, and that a two-target turn has `requiredSteps === 2` after the first hit.
- `tests/callout-playable.e2e.mjs`: added a two-window check of one two-target turn. Before the first hit the Shooter shows no `TARGET 1/2` and `requiredSteps` is 1. After the first hit it shows `TARGET 2/2`. Shooting in order scored +310 or +350 with seed 5, depending on the streak before that turn (+270 in the earlier random run), matching the previous scoring. The check also compares HOLD and two-target Shooter payloads, body classes and lane classes before a shot.

- The first version of the two-target e2e check was flaky. It depended on whether a random match contained a two-target turn. If the first match had none, Play Again started a new match directly, and the next attempt timed out waiting for the Start practice button. It failed twice with exit code 1 when run in WebStorm. The check now fixes the seed to 5 (Dense HOLD and two targets), so the first match always contains a HOLD turn and a two-target turn. If that match has no two-target turn, the test fails immediately. The leak check now also fails if the HOLD or two-target sample is missing.

Commits:
1. `785f415` — `fix(callout): hide two-target step count from the Shooter until the first hit`
2. `d1449b5` — `test(e2e): two-target turn shows no step count before the first hit` (includes the fixed-seed correction; the flaky first version was never committed)
3. (this commit) — `docs(callout): record round 3b Shooter TARGET 1/2 follow-up in WebStorm log`

Results:
- `npm test`: 17 files, 107/107 passed.
- `npm run build`: exit 0.
- `npm run test:e2e` (booth soak): passed, 0 console errors, run on the prepared files outside the IDE.
- `npm run test:e2e:playable`: passed, including `PASS [pair]` and `PASS [leak]`. After the fix, six consecutive runs outside the IDE passed.

## Caller reload (F5) follow-up after Claude review 8291465292 (02/01/2027, UTC+7)

Branch: `feat/callout-playable-20270102`, starting from `48642008`. Not merged into `main`.

Claude's review 8291465292 found that, while the Shooter window was open, reloading the Caller (F5) and then pressing Start practice did not bring the Shooter to the front (`focus` called 0 times) and did not move the Caller content to the right half. `shooterWindowRef` and `shooterOpenedOnLeft` are lost on reload, because only `openShooterWindow()` sets them.

The code and test edits were typed in the WebStorm editor, following `round4-f5/TYPING-SCRIPT.md`. They were not applied as a patch. `test`, `build` and `test:e2e:playable` are to be run from the npm scripts in `package.json` inside WebStorm after typing. `git diff 48642008 HEAD` was compared with the prepared reference diff. This log entry was prepared as text and pasted into the editor. The typing script does not touch `docs/WEBSTORM_LOG.md`.

Changes:
- `src/callout/caller-main.ts`: new `recoverShooterWindowAfterReload()`. On Start practice (hero button and toolbar button), if the Shooter is connected and `shooterWindowRef` is missing or closed, it calls `window.open("", "skyblitz_callout_shooter")`. If the returned window is the Shooter page, it stores it in `shooterWindowRef`, recomputes `shooterOpenedOnLeft` from the Shooter window position with the same rule as `openShooterWindow()`, and updates the right-half layout before `focusShooterWindow()`. If the returned window is blank or not the Shooter, it closes that window and leaves the current "side by side" hint.
- `src/callout/ui-helpers.ts`: new `isShooterWindowLocation(href, pathname)`, true only for `callout-shooter.html`, false for `about:blank`.
- `tests/callout-shooter-window-recover.test.ts`: new unit test for `isShooterWindowLocation` (Shooter page with and without query, blank window, other pages).
- `tests/callout-playable.e2e.mjs`: new check. Open the Shooter from the Caller, reload the Caller, press Start practice, then assert the Caller content moved right (shell left edge >= 683), the Shooter window received `focus`, the window count did not increase, and the Shooter document was not reloaded. A second check opens the Shooter without a window name, reloads the Caller, presses Start practice, and asserts the blank window is closed, the window count is unchanged, and the Caller is not moved right.

Commits:
1. `7808e0d` — `fix(callout): recover the Shooter window after the Caller reloads`
2. `e9a7bff` — `test(e2e): reload Caller then Start practice refocuses the Shooter`
3. (this commit) — `docs(callout): record round 4 F5 follow-up in WebStorm log`

Results on the prepared files, run outside the IDE:
- `npm test`: 18 files, 110/110 passed.
- `npm run build`: exit 0.
- `npm run test:e2e` (booth soak): passed, 0 console errors.
- `npm run test:e2e:playable`: passed five consecutive runs, plus one final rerun on the exact reference tree, including `PASS [f5]` and `PASS [f5-manual]`, layout, resize, card height, `PASS [pair]` and `PASS [leak]`. The same new e2e on the unchanged `48642008` build fails with "F5: Caller content should shift right after Start practice following a reload".

## Second-target timing fix, round 7 (02/01/2027, UTC+7)

Branch: `feat/callout-playable-20270102`, starting from `f393839`. Not merged into `main`. This entry was added after Claude's review 8302506435, which passed `7e81332` and the Windows package with SHA-256 `b7f05bbf56b542baffcaae0e3b7348e62bab4deb3171e316990d50caf08337c0`.

The code and tests for `7e81332` were written with scripts outside the IDE, not in WebStorm. The fix gives target #2 of a pair round at least 1,800 ms. In `tests/fixtures-same-clock.json`, only seeds 5, 22 and 38 changed; the other 37 seeds are byte-identical.

This documentation commit, which adds this log entry and updates `AI_SHOWCASE.md` line 36, was also written and committed outside WebStorm.

Outside the IDE:
- One `npm test` run on 02/01/2027 started at 14:33:59 and ended at about 14:34:06 (UTC+7). The result was 117/118 passed. `tests/callout-shooter-required-steps.test.ts` took 5,110 ms and exceeded the 5,000 ms test timeout.
- Three reruns, started at 14:49:23, 14:49:31 and 14:49:38 (UTC+7), each passed 118/118. A run on a clean copy of `7e81332`, started at 14:51:33 (UTC+7), also passed 118/118. In the clean copy, the same `callout-shooter-required-steps` test took 4,966 ms.

Inside WebStorm, after committing `7e81332`, on 02/01/2027 (UTC+7):
- WebStorm had stopped when the box restarted. It was reopened at 15:35 with the same configuration home. The WebStorm Git Log showed HEAD `7e813327` on `feat/callout-playable-20270102`.
- Run configuration **Vitest Unit Tests** (`npm test`), started at 15:37:58: 19 test files passed (19), 118 tests passed (118), duration 6.81 s, exit code 0. `tests/callout-shooter-required-steps.test.ts` took 4,914 ms, close to its 5,000 ms limit.
- Run configuration **Production Build** (`npm run build`), at about 15:38:27: `✓ built in 383ms`, exit code 0.

Commits:
1. `7e81332` — `fix(callout): give pair step 2 at least 1.800 ms after target #1 (Claude 8301490176)`
2. (this commit) — `docs(callout): record second-target timing fix in WebStorm log and AI_SHOWCASE`

## Test timeout for callout-shooter-required-steps (Claude 8303386195)

On 02/01/2027 (UTC+7), in WebStorm:
- In the WebStorm editor, `tests/callout-shooter-required-steps.test.ts` was given a 30,000 ms timeout (third argument of `it`). The number of simulated matches is unchanged (4 variant sets × 40 seeds). No other file under `src/` or `tests/` changed, so the code that runs in the browser is the same as `7e81332`.
- Run configuration **Vitest Unit Tests** (`npm test`), started at 16:18:05: 19 test files passed (19), 118 tests passed (118), duration 7.51 s, exit code 0; callout-shooter-required-steps.test.ts took 5022 ms (the test itself took 5019 ms).
- Committed from the WebStorm Commit tool window.

Commit:
1. (this commit) — `test(callout): 30 s timeout for required-steps simulation (Claude 8303386195)`
