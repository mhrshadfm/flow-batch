# Changelog

## 1.2.0 (2026-12-22)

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
