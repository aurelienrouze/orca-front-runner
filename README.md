# Front Runner

An [Orca](https://onorca.dev) plugin that runs your front app without typing `npm run dev`. Open the **Front Runner** panel in the right sidebar, and the focused worktree's front projects are listed with their `package.json` scripts. Click a script to run it in a terminal of that worktree.

- **Front projects only.** A package counts as front when its `dependencies` or `devDependencies` name a front tool: Next.js, Nuxt, SvelteKit, Astro, Remix, Gatsby, SolidStart, Expo, Angular, Create React App, Vue CLI, Vite, Parcel, webpack-dev-server, Vue or Svelte (`FRONT_TOOLS` in `src/detect.ts`). The panel shows the detected tool next to each project. A worktree without one shows "No front tech detected, so no scripts are shown.", and one without `package.json` shows "No package.json detected." Orca cannot hide a plugin's sidebar icon, so the panel itself stays.
- **Package manager.** The `packageManager` field wins when present. Otherwise the lockfile decides, in this order: `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`, `package-lock.json`. With no lockfile, npm runs.
- **Folders of projects.** With no workspaces declared (even with no root `package.json`), every sub folder with its own `package.json`, up to three levels down, is a project. Each runs with its own package manager and installs in its own folder. `dist`, `build`, `node_modules` and similar folders are skipped. When the projects use different package managers, each section names its own.
- **Monorepos.** The root and every workspace package (from `workspaces` in `package.json` or from `pnpm-workspace.yaml`) are scanned. Front sub projects are listed, each in a section that opens and closes; backends are left out. The root is listed when it has scripts and a sub project is front, since it often orchestrates them (`turbo dev`). The running project, or the only one, starts open; each worktree remembers the sections you open or close.
- **One terminal per project.** Running another script of a project closes that project's terminal. The projects of a monorepo or a folder run side by side, each in its own terminal, and so do different worktrees; a dev server picks another port when one is taken. The running script is green, with ▶ and ■ side by side on every script; ■ turns red while it stops. *Stop all* in the panel header stops every project of the worktree.
- **Missing dependencies.** When a project has no `node_modules`, the install runs first in the same terminal.
- **Open the browser.** When a server Front Runner starts prints its local address (such as Vite's `Local: http://localhost:5173/`) within 90 seconds, the page opens once in a tab of Orca's built-in browser in the same worktree. If that fails, it opens in your default browser. The tab goes through the `orca` command line, not a plugin API, so a future Orca could change it. Only local addresses are opened. Turn it off with *Open the browser when a server starts* in the plugin's settings.
- **Force yes.** For 90 seconds after it starts a script, Front Runner answers `y` + Enter to every yes/no question the terminal asks, such as Angular's "Port 4200 is already in use. Would you like to use a different port? (Y/n)" or npx's "Ok to proceed? (y)". It answers each prompt once and leaves later ones to you. Turn it off with *Answer yes to prompts at launch* in the plugin's settings.
- **Command palette.** *Front Runner: Run last script* and *Front Runner: Stop all servers*, which stops every project of the worktree. Outside a front project they answer "Front Runner: no front project in this worktree."

No configuration file: everything comes from `package.json`.

Needs Orca 1.4.259 or newer. Orca asks you to approve the plugin's access when you enable it: it reads your workspaces and their files, opens, focuses and closes terminals, reads the output of the terminals it starts and types `y` into their yes/no prompts, and keeps its own settings.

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
