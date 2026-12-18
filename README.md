# Front Runner

An [Orca](https://onorca.dev) plugin that runs your front app without typing `npm run dev`. Open the **Front Runner** panel in the right sidebar, and every script in the focused worktree's `package.json` is listed. Click one to run it in a terminal of that worktree.

- **Package manager.** The `packageManager` field wins when present. Otherwise the lockfile decides, in this order: `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`, `package-lock.json`. With no lockfile, npm runs.
- **Monorepos.** When the root `package.json` has neither a `dev` nor a `start` script, the workspace packages are listed too (from `workspaces` in `package.json` or from `pnpm-workspace.yaml`), with a picker.
- **One server per worktree.** Running another script closes the first one's terminal. Different worktrees run side by side; the dev server picks another port when one is taken.
- **Missing dependencies.** When the worktree has no `node_modules`, the install runs first in the same terminal.
- **Command palette.** *Front Runner: Run last script* and *Front Runner: Stop server*.

No configuration file: everything comes from `package.json`.

Needs Orca 1.4.259 or newer. Orca asks you to approve the plugin's access when you enable it: it reads your workspaces and their files, and opens, focuses and closes terminals.

Limitations: local worktrees only (not SSH hosts). On Windows, commands are joined with `;`, which PowerShell and Git Bash read but `cmd.exe` does not.

## Develop

```sh
npm install          # TypeScript and the Node typings, for type-checking only
npm run typecheck    # orca plugin types . && tsc -p .
npm test             # orca plugin test .
npm run check        # orca plugin check .
npm run validate     # orca plugin validate .
npm run dev          # orca plugin dev watch .: loads this folder into Orca, streams logs and reloads
```

Orca transpiles `src/worker.ts` and `src/panel.tsx` when it loads them, so there is no build step.

- `src/detect.ts` reads `package.json` files and builds the terminal command, with no Orca API.
- `src/worker.ts` resolves the focused worktree and manages its terminal.
- `src/panel.tsx` draws the list.
- `src/protocol.ts` types the requests between the panel and the worker.

## Publish

The repository must be public, with `orca-plugin.json` at its root and a license. Add the `orca-plugin` topic, then push a version tag:

```sh
gh repo edit --add-topic orca-plugin
git tag v0.1.0 && git push origin v0.1.0
```

The Orca community directory usually lists it within an hour. See https://onorca.dev/plugins/add.

## License

MIT
