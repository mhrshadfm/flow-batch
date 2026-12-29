# Contributing to Flow Batch

Thank you for helping. Bug reports, ideas and pull requests are all welcome.

## What helps most

- Steps that broke after Google changed the Flow page. The log in the panel says which step it was.
- Prompt files that are read wrongly.
- Results with Flow in other languages.

## Report a problem or share an idea

[Open an issue](https://github.com/mhrshadfm/flow-batch/issues/new/choose) and say what you did, what you expected and what happened instead. A screenshot often helps. Please don't post your Gemini API key.

For questions, use [Discussions](https://github.com/mhrshadfm/flow-batch/discussions).

## Run it from source

```bash
git clone https://github.com/mhrshadfm/flow-batch.git
```

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `flow-batch-extension` folder. After each change, click ↻ on the Flow Batch card and reload the Flow page.

## Test your change

```bash
node tests/test-parser.js
node tests/test-download.js
node tests/test-gemini.js
node tests/test-background.js
```

They need Node.js, but no Chrome and no Google account.

## Please keep

- Google Flow stays the default. The Gemini API is only an extra choice.
- The run must stop when Flow reports unusual activity.
- Never commit an API key.

## Send a pull request

1. Fork the repository and make a branch.
2. Keep it to one topic. For something big, open an issue first.
3. Say what changed and how you tested it.

By contributing, you agree that your work is shared under the [MIT License](LICENSE).
