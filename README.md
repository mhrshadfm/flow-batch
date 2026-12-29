<div align="center">

<img src="flow-batch-extension/icons/128.png" alt="Flow Batch icon" width="96" height="96">

# Flow Batch

**Send a whole file of prompts to Google Flow, with the right @characters and reference images, then download the results in 4K.**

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
3. attaches the images the prompt names, like `kitchen.png`, from your Flow uploads,
4. pastes the text and checks the whole box: the right chips, in order, and all the text,
5. clicks Generate, checks that Flow really started, and goes on to the next one.

Then you select the images you like and download them together: in original size, 2K or 4K, named like their prompts, into the folder you choose.

It works in your normal Chrome, where you're already signed in to Flow. You need no API key and no extra login, and your prompts go nowhere except to Flow.

If you want, you can also let [Google's paid Gemini API](#optional-the-gemini-api) make the images with your own key. That is only an extra choice: Google Flow stays the default.

## Features

- **Characters added for you.** Names in your files, in any spelling or language, are matched to your characters in Flow.
- **Reference images by file name.** Write `kitchen.png` in a prompt and that upload is attached, with or without a character.
- **Download many images at once** in original size, 2K or 4K, into any folder.
- **Named like your prompts.** The image of prompt `S26-END` is saved as `S26-END.jpg`.
- **Every download is checked.** The file is opened and its real pixels are counted. A "4K" file that isn't 4K is not saved.
- **1 to 100 images per prompt.** Flow makes at most 4 at a time, so Flow Batch sends 10 as 4 + 4 + 2.
- **Any of Flow's 14 sizes**, plus 1k or 2k where the model has it.
- **Keeps going when Chrome is minimized** or while you work in another tab.
- **Works with the Flow agent on or off.**
- **Pause, stop and carry on.** Sent prompts get a ✓ and are skipped next time, even after a reload.
- **A panel that stays out of the way.** Drag it anywhere, make it small, or close it. The toolbar button shows how many prompts are left.
- **Asks before it spends credits**, and slows down when Flow says there are too many requests.
- **Optional: the Gemini API.** The same prompt files, made by Google's paid API with your own key instead of the Flow page.

## Install

1. Download `Flow-Batch-v1.4.0.zip` from the [latest release](../../releases/latest) and unzip it. (Or use **Code → Download ZIP** and take the `flow-batch-extension` folder.)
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

### Reference images

1. Upload your reference images to the same Flow project. Flow keeps their file names.
2. Name the file in the prompt: `Max stands in the kitchen from kitchen.png`. `@kitchen.png` works too. A name with spaces needs quotes: `"my old kitchen.png"`.
3. The panel shows it as a green 📎 chip, so you can check it before you press Start.

- A note next to the `**IMAGE PROMPT**` label or on the line below it counts too: `(attach S26-START.jpg as a reference)`.
- A prompt that names no image gets none.
- "Save it as S01.jpg" and "already generated as S01.jpg" are understood as the name of the result, not as a reference.
- If the image isn't in the project, the prompt is skipped and marked ⚠. You can change that in Settings, or switch references off there.

### Download images

<img src="assets/panel-download.png" alt="The download tab with six images, four of them selected" width="340" align="right">

1. Open the **Download images** tab. It lists the images made from your prompt files, also older ones, under the names of their prompts. **All images in this project** shows everything else.
2. Tick the ones you want, or use **Select all** or **Newest of each**.
3. Choose the size, the file type, and what to do if a file already exists.
4. Click **⬇ Download** and choose a folder. Flow Batch remembers it.

| Choice | What you get |
|---|---|
| **original size** | The image as Flow made it, usually about 1K |
| **2K**, **4K** | Flow's own upscale. Flow makes it first, in about 15 seconds, three at a time |
| **JPG (best)** | The highest JPG quality, about 3–4 times the size of Flow's own 4K download |
| **PNG (no loss)** | No quality lost at all, but 12 MB or more for a 4K image |

**Why Flow's 4K files look too small:** they do have 4K pixels, but Flow compresses them hard. In one test the picture on Flow's server was 7.2 MB, Flow's own download was 1.1 MB, and Flow Batch saved 3.7 MB. That is why Flow Batch counts pixels: megabytes alone don't tell the real size.

After each file you see its real size, for example `4096×4096, 3.7 MB`. A file with the wrong size is not saved; Flow is asked to make it once more. The same happens when Flow says "Upscaling failed!". Images that could not be saved stay selected, so you can just press **Download** again.

Chrome doesn't allow saving straight into the main Downloads, Desktop or Documents folder. Choose or make a folder inside it.

### Flow agent: on or off?

| Setting | What happens |
|---|---|
| **as it is now** | Flow Batch uses whatever Flow is set to |
| **turn off (faster)** | Your exact prompt goes straight to the image model, several at a time |
| **turn on** | Prompts go through the agent, one at a time. The agent may change your wording a little, and it doesn't show the cost beforehand |

If the agent answers without making an image, that prompt is marked ✕ with what the agent said.

## Optional: the Gemini API

Under your files you can choose **Make images with: Google Flow** (the default) or **Gemini API (paid)**. With the Gemini API, Google makes the images directly. Nothing is typed or clicked in the Flow page, and Chrome shows no debugging bar.

**It costs money.** Google makes no free images through the API, and a Flow subscription doesn't cover it. Google's list prices for one image on 28 December 2026:

| Model | 1K | 2K | 4K |
|---|---|---|---|
| Nano Banana 3 | $0.0336 | $0.0504 | $0.113 |
| Nano Banana 2.1 | $0.0336 | $0.0504 | $0.113 |
| Nano Banana Pro | $0.134 | $0.134 | $0.24 |
| Nano Banana 2 Lite | $0.0336 | – | – |

Text, reference images and the model's thinking cost a little extra. See [Google's price page](https://aistudio.google.com/docs/pricing).

1. Click **Gemini key**. A separate page opens that explains how to get your own key, and saves it.
2. Click **Pictures folder…** and choose a folder with your characters and reference images.
3. Choose the model, size, shape, and where to save.
4. Click **Check**. It looks for all pictures and shows the cost, without sending anything.
5. Click **▶ Start**. You see the cost and have to agree before anything is sent.

**The pictures folder.** The API doesn't know your characters in Flow, so they come from your computer:

| In the prompt | In the folder |
|---|---|
| `@Luna` | `Luna.png`, also `Luna-2.png` and `Luna (3).png`, or a folder called `Luna`. At most 4 of them are used |
| `kitchen.png` | `kitchen.png`, or the same name with another ending |

Folders inside it are searched too. One prompt can take 14 pictures.

**Good to know**

- This choice is new in 1.4.0. It was tested in Chrome against a stand-in for Google's server, not yet with a paid key, so try one image first. Please [report](../../issues) what goes wrong.
- Images are saved right away, named like their prompts (`S01.jpg`, `S01-2.jpg`). An existing file is never replaced.
- The real pixels of every image are counted. An image with the wrong size is kept, because Google charged for it, and the log says so.
- Three images are made at once. If Google asks to slow down, Flow Batch waits. If the key, the credit or the daily limit is the problem, it stops.
- If the connection breaks off, that image is not asked for again by itself, because Google may have charged for it.
- **Stop** still saves the images that are already being made.
- Your key stays in this Chrome profile, in a place that web pages and the panel can't read. It is sent only to Google. It isn't encrypted, so don't save it on a computer you share.
- Flow Batch asks Google not to store your prompts and images (`store: false`).
- Results can look different from the ones Flow makes.

## Prompt files

The simplest file has one prompt per paragraph. See [example-prompts.md](example-prompts.md).

```markdown
@luna doing squats in a sunny city park

@luna @max high-fiving after a workout, confetti in the air
```

- Numbered lists, bulleted lists and code blocks work too. Headings and `---` lines are ignored.
- Production files with `**IMAGE PROMPT · ID**` blocks: only the image prompts are used, video prompts are skipped.
- **@names at the start** become character chips. @names further down stay as plain text. A note in brackets on a line with only names, like `@Luna (attached ingredient)`, is left out.
- **No @name in a prompt?** Every character from your list whose name appears in the text is added.
- **Character not in Flow?** The prompt is skipped and marked ⚠. You can change that in Settings.
- **The name of a prompt** is its `IMAGE PROMPT` label (`**IMAGE PROMPT · TREE-HOUSE**` gives `TREE-HOUSE.jpg`), or else the heading above its block or code block. Prompts in plain paragraphs and lists are numbered: `my-file-001`.

## Why does it need the "debugger" permission?

For two things Chrome doesn't let a normal extension do:

- **A real click.** Flow ignores clicks made by a script on its Generate button.
- **Staying awake.** In a minimized window Chrome slows pages down and stops delivering clicks. Flow Batch asks Chrome to treat the Flow tab as visible, only while a run is going.

It is used only on the Flow tab, and released when the run ends. The Gemini API doesn't need it. Making 2K and 4K versions uses it too, to stay awake. Flow Batch has no server and collects nothing. Your files and settings are stored in your own browser. To find your images, it reads the image list that Flow itself loads; that list stays in the page.

## Limits

- Chrome must be running and the computer awake. Minimized is fine, sleep is not.
- Flow sometimes fails to make a single image. Flow Batch doesn't detect that yet: look for the failed tile in Flow and retry it there.
- Flow Batch follows Flow's web page, so a redesign of Flow can break a step. The log in the panel says which one.
- While 2K or 4K versions are being made, Flow Batch opens one image after another in that Flow tab. Leave the tab alone until it is done; you can minimize it.
- If you change a prompt in your file after making its image, that image is only listed under **All images in this project**.
- Sending very fast can trigger Google's anti-abuse checks. If Flow says it noticed unusual activity, Flow Batch stops the run. The default waiting time (10 s) is a careful choice, not a guarantee. Follow Google's terms for Flow.

This is an independent project. It is not made or endorsed by Google.

## Project structure

```text
flow-batch-extension/
  manifest.json    settings for Chrome
  parser.js        reads prompt files, finds the characters, references and names
  flow.js          the steps on the Flow page
  page.js          reads the project's image list inside the Flow page
  download.js      gets, checks and saves the images
  panel.js         the panel, the run loop and the download tab
  background.js    real clicks, keeping the tab awake, toolbar button, requests to the Gemini API
  gemini.js        optional: finds the pictures, builds the requests, saves the images
  key.html, key.js, key-store.js    optional: the page for your Gemini key, and where it is kept
  icons/
tests/
  test-parser.js
  test-download.js
  test-gemini.js
  test-background.js
example-prompts.md
```

Run the tests with [Node.js](https://nodejs.org/): `node tests/test-parser.js`, `node tests/test-download.js`, `node tests/test-gemini.js` and `node tests/test-background.js`

## Contributing

Found a bug or have an idea? [CONTRIBUTING.md](CONTRIBUTING.md) explains how to report it, run the project from source and send a change.

## Author and license

Flow Batch is made by **[@mhrshadfm](https://github.com/mhrshadfm)**.

It is free to use, change and share under the [MIT License](LICENSE), as long as the copyright notice with the author's name stays in.

© 2026 [@mhrshadfm](https://github.com/mhrshadfm)
