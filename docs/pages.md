# GitHub Pages setup

## Local preview

Install Node 24.11+, Rust 1.99+ and the WebAssembly target. From the repository root run these commands.

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run site:build
npm run site:serve
```

Open http://127.0.0.1:4173. For automated tests run `npx playwright install chromium` and `npm run site:test`. Use `AGENTBENCH_CHROME=1 npm run site:test` with installed Google Chrome. Local builds use an internal source guide in place of a GitHub link. To preview repository links set GITHUB_REPOSITORY to the owner/repository slug when building.

## Publish later

1. Review the source, license, example data, screenshots and staged files. Exclude local environment files, logs, generated assets, credentials and dependency folders. Initialize Git if needed and push the reviewed project to your own public repository with default branch main.
2. In repository Settings → Pages choose **GitHub Actions** as the source. Enable Actions and approve the github-pages environment if required.
3. Run **Pages** from Actions on main, or push an update to main. The workflow checks links and runs the browser scenarios before deploying only the generated target/pages directory. The deployment summary gives the URL. No custom domain or server is necessary.

The demo executes the banking engine in memory with predefined commands. It does not send prompts, call an LLM or expose a public agent endpoint. Refresh to clear state. For a full API server use the [private deployment guide](hosting.md).
