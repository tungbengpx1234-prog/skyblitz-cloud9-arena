# How a review loop saved my booth game

*The workflow behind SKYBLITZ: CALLOUT, built with WebStorm and three AI assistants.*

## The setup
CALLOUT is a two-player booth game. One person sees the target and calls it. The other pulls the trigger. I directed three AI assistants with separate jobs:

- **Grok** wrote the changes.
- **ChatGPT** looked for ways to break the rules.
- **Claude** wrote the briefs, re-ran the tests and checked the numbers.

No assistant approved its own work. Changes were applied, tested and inspected in WebStorm, except where noted below. Grok operated it through automated keyboard and mouse input.

The first version of this repository, a one-player reflex game, was not built in a JetBrains IDE. This story covers only the two-player work.

## Three things the loop caught

### 1. "More rounds" made the game unplayable
The brief asked for 50% more rounds per match. The change delivered at least that at every reaction time we simulated, and every test passed.

Then we replaced the perfect simulated player with one that has a response delay. With a simulated 1.3-second delay, the pair won only about a quarter of non-HOLD rounds. The tests had been checking the wrong thing. We slowed the pace in WebStorm, updated the tests that had locked in the old timing, and added one that requires a pair with that delay to win at least 90% of non-HOLD rounds. Two separate simulations now put the current version at 93% and 94% of those rounds.

### 2. A fix removed the key labels
To fit small laptop screens, one change tightened the layout. All four shapes finally fitted at 680 pixels tall. The same change hid the labels that told the Shooter which key to press. Seventy-five tests passed. A screenshot showed the problem in seconds. Large digits 1–4 are now on every card, with a test that checks each one matches its position.

### 3. Two milliseconds
ChatGPT read the scoring code and found that it judged a shot by when it arrived, not when it was pressed. A shot pressed 1 millisecond before the target switched, and received 1 millisecond after, scored as a hit: 360 points became 520. It should have been a wrong shot. Claude reproduced the case, Grok fixed it, and seven of the ten new press-time tests fail on the old version.

## What WebStorm did
- **Run configurations** for Vitest and the production build. In later sessions the same checks ran in WebStorm's built-in terminal.
- **Inspect Code** on the callout folder. It listed 22 warnings after the pace fix. Quick-fixes and small edits cleared every JavaScript and TypeScript finding. Eleven CSS warnings remained.
- **Rename refactoring**, for example on the method that picks each target.
- **Git tool window** for diffs, patches and commits.

## What it did not do
The first playable CALLOUT prototype and its sync fixes, the change to named shapes, and one rework of six commits were written outside the IDE. The test suite was then run on them in WebStorm. In the other sessions an assistant typed, pasted or patched the code into WebStorm. The log in `docs/WEBSTORM_LOG.md` says so, session by session.

## What I would tell another team
- Give the checker a different job from the builder.
- Test with a slow, realistic player before a perfect one.
- Look at the screen. A passing suite will not tell you a label is gone.
