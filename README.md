<div align="center">

<img src="flow-batch-extension/icons/128.png" alt="Flow Batch icon" width="96" height="96">

# Flow Batch

**Send a whole file of prompts to Google Flow, with the right @characters on every one.**

Created by **[@mhrshadfm](https://github.com/mhrshadfm)**

![Chrome extension](https://img.shields.io/badge/Chrome-Extension-1a73e8?style=for-the-badge)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-34a853?style=for-the-badge)
[![Made by @mhrshadfm](https://img.shields.io/badge/Made_by-%40mhrshadfm-7b3ff2?style=for-the-badge&logo=github)](https://github.com/mhrshadfm)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b?style=for-the-badge)](LICENSE)

<img src="assets/social-preview.png" alt="Flow Batch: drop a prompt file, get a full set of images" width="100%">

</div>

## What it does

You drop a `.md` or `.txt` file with prompts onto a small panel inside Google Flow. For each prompt, Flow Batch:

1. empties Flow's prompt box,
2. adds the real character chips (`@Luna`, `@Max`, …) with Flow's own `@` picker,
3. pastes the text and checks the whole box: the right chips, in order, and all the text,
4. clicks Generate, checks that Flow really started, and goes on to the next one.

It works in your normal Chrome, where you're already signed in to Flow. There is no API key and no extra login, and your prompts go nowhere except to Flow.

## Features

- **Characters added for you.** Names in your files, in any spelling or language, are matched to your characters in Flow.
- **1 to 100 images per prompt.** Flow makes at most 4 at a time, so Flow Batch sends 10 as 4 + 4 + 2.
- **Any of Flow's 14 sizes**, plus 1k or 2k where the model has it.
- **Keeps going when Chrome is minimized** or while you work in another tab.
- **Works with the Flow agent on or off.**
- **Pause, stop and carry on.** Sent prompts get a ✓ and are skipped next time, even after a reload.
- **A panel that stays out of the way.** Drag it anywhere, make it small, or close it. The toolbar button shows how many prompts are left.
- **Asks before it spends credits**, and slows down when Flow says there are too many requests.

## Install

1. Download `Flow-Batch-v1.2.0.zip` from the [latest release](../../releases/latest) and unzip it. (Or use **Code → Download ZIP** and take the `flow-batch-extension` folder.)
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `flow-batch-extension` folder.
4. Open or reload your project on [flow.google.com](https://flow.google.com/). The panel appears at the top right.
5. Tip: click the puzzle piece in Chrome's toolbar and pin **Flow Batch**, so its button is always there.

**To update:** replace the folder's files, click ↻ on the Flow Batch card in `chrome://extensions`, then reload the Flow page (F5).

## Use it

<img src="assets/panel.png" alt="The Flow Batch panel during a run" width="340" align="right">

1. Open your Flow project on the grid page, with the prompt box at the bottom.
2. **Settings → Characters:** add one line per character, `name in Flow = other names in your files`. For example: `Luna = luna, لونا`.
3. Drop your prompt files on the panel, or click **Choose files…**.
4. Pick **Images per prompt**, **Size** and **Flow agent**. "Same as Flow" keeps what Flow is set to now.
5. Click **Test fill** to see the first prompt in Flow's box without sending it.
6. Click **▶ Start**. Now you can minimize Chrome.

While it runs, Chrome shows the bar **"Flow Batch" started debugging this browser**. That is expected: see [below](#why-does-it-need-the-debugger-permission). It goes away when the run ends. Pressing **Cancel** on it stops the run.

✕ closes the panel (a run keeps going). The toolbar button opens it again.

### Flow agent: on or off?

| Setting | What happens |
|---|---|
| **as it is now** | Flow Batch uses whatever Flow is set to |
| **turn off (faster)** | Your exact prompt goes straight to the image model, several at a time |
| **turn on** | Prompts go through the agent, one at a time. The agent may change your wording a little, and it doesn't show the cost beforehand |

If the agent answers without making an image, that prompt is marked ✕ with what the agent said.

## Prompt files

The simplest file has one prompt per paragraph. See [example-prompts.md](example-prompts.md).

```markdown
@luna doing squats in a sunny city park

@luna @max high-fiving after a workout, confetti in the air
```

- Numbered lists, bulleted lists and code blocks work too. Headings and `---` lines are ignored.
- Production files with `**IMAGE PROMPT · ID**` blocks: only the image prompts are used, video prompts are skipped.
- **@names at the start** become character chips. @names further down stay as plain text.
- **No @name in a prompt?** Every character from your list whose name appears in the text is added.
- **Character not in Flow?** The prompt is skipped and marked ⚠. You can change that in Settings.

## Why does it need the "debugger" permission?

For two things Chrome doesn't let a normal extension do:

- **A real click.** Flow ignores clicks made by a script on its Generate button.
- **Staying awake.** In a minimized window Chrome slows pages down and stops delivering clicks. Flow Batch asks Chrome to treat the Flow tab as visible, only while a run is going.

It is used only on the Flow tab, and released when the run ends. Flow Batch has no server and collects nothing. Your files and settings are stored in your own browser.

## Limits

- Chrome must be running and the computer awake. Minimized is fine, sleep is not.
- Flow sometimes fails to make a single image. Flow Batch doesn't detect that yet: look for the failed tile in Flow and retry it there.
- Flow Batch follows Flow's web page, so a redesign of Flow can break a step. The log in the panel says which one.
- Sending very fast can trigger Google's anti-abuse checks. The default waiting time (10 s) is a safe choice. Follow Google's terms for Flow.

This is an independent project. It is not made or endorsed by Google.

## Project structure

```text
flow-batch-extension/
  manifest.json    settings for Chrome
  parser.js        reads prompt files and finds the characters
  flow.js          the steps on the Flow page
  panel.js         the panel and the run loop
  background.js    real clicks, keeping the tab awake, toolbar button
  icons/
tests/test-parser.js
example-prompts.md
```

Run the tests with [Node.js](https://nodejs.org/): `node tests/test-parser.js`

## Author and license

Flow Batch is made by **[@mhrshadfm](https://github.com/mhrshadfm)**.

It is free to use, change and share under the [MIT License](LICENSE), as long as the copyright notice with the author's name stays in.

© 2026 [@mhrshadfm](https://github.com/mhrshadfm)
