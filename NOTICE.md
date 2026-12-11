# Notices

Rogue Scientist is under the MIT licence: see [LICENSE](LICENSE).

## Dependencies

Installed by `bun install`; each keeps its own licence (see `node_modules/<name>/LICENSE`):

- OpenTUI (`@opentui/core`, `@opentui/react`) and React: the interface
- `openai`: the client for OpenAI-compatible model endpoints
- `jose`: reading sign-in tokens
- `proper-lockfile`: file locks between Rogue Scientist processes on one home
- `@xterm/headless`: only for the screenshot and end-to-end test tools

## Other tools

Claude Code, Codex, Antigravity and Grok Build are separate programs with
their own terms. Rogue Scientist can use the sign-in kept by each CLI. The
Kaggle, Hugging Face and Colab Python clients also have their own sign-in.
Rogue Scientist can use the Hugging Face CLI token for inference.
[Credential options](docs/providers.md) · [Data sharing](docs/configuration.md#data-sharing)

The Mac package includes Ghostty and Bun. Their licence files are copied
into the app's notices directory during packaging.
