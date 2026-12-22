# Changelog

## 1.3.0 (2026-12-23)

### New
- **Reference images.** Name an uploaded image in a prompt (`kitchen.png`) and Flow Batch finds it in your Flow uploads and attaches it, with or without characters. The line above an `IMAGE PROMPT` block works too: `(attach S26-START.jpg as a reference)`.
- **Download tab.** Select images, or all of them, and save them together.
  - Named like their prompts: `S26-END` becomes `S26-END.jpg`.
  - In original size, 2K or 4K, as the best JPG or as PNG without loss.
  - Into a folder you choose.
  - Works for images you made earlier too, as long as their prompt is in your file.
- **Every download is checked.** The real pixels are counted before a file is saved. If a "4K" file isn't 4K, Flow is asked to make it again, and you are told.
- 4K files are much less compressed than Flow's own 4K download.

### Changed
- An image named in a prompt is searched for only once per run if it isn't in Flow.
- Messages from Flow appear once in the log.

### Fixed
- An image that was still attached in Flow's prompt box, after its text was deleted by hand, no longer goes along with the next prompt.

### Action needed
- After updating, click ↻ on the Flow Batch card in `chrome://extensions` and reload the Flow page (F5).

## 1.2.0 (2026-12-23)

First public release, by [@mhrshadfm](https://github.com/mhrshadfm).

### New
- **Move the panel.** Drag it by its title bar. It stays inside the window and remembers its place.
- **Open and close it.** ✕ closes the panel completely; the Flow Batch button in Chrome's toolbar opens it again. While a run is going, that button shows how many prompts are left.
- **Works with the Flow agent on.** Choose whether to leave the agent as it is, turn it off, or turn it on.
- **Images per prompt, also more than 4.** Flow makes at most 4 at a time, so 10 images are sent as 4 + 4 + 2. If you stop halfway, the next Start makes only the missing ones.
- **Size and resolution.** Pick any of Flow's 14 sizes (9:16, 16:9, 1:1, …) and 1k or 2k where the model has it.

### Fixed
- **Runs no longer stop when Chrome is minimized** or another tab is in front.
- The Flow agent switch is recognised again after Flow changed it.
- Three failed prompts in a row now stop the run, instead of failing through the whole file.

### Changed
- A new install starts with an empty Characters list.
