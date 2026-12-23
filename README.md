<p align="center">
  <img src="docs/images/banner.svg" alt="Front Runner: run your front app from Orca's sidebar. Every project, every branch, one click." width="100%">
</p>

<p align="center">
  <a href="https://github.com/aurelienrouze/orca-front-runner/releases"><img alt="Release" src="https://img.shields.io/github/v/release/aurelienrouze/orca-front-runner?color=10b981"></a>
  <img alt="Orca 1.4.259+" src="https://img.shields.io/badge/Orca-1.4.259%2B-10b981">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-10b981"></a>
</p>

**Front Runner** is an [Orca](https://onorca.dev) plugin that starts your front app for you. No more opening a terminal and typing `npm run dev`. Open the panel, find your project, press ▶.

- [Install](#install)
- [Use it](#use-it)
- [What it does for you](#what-it-does-for-you)
- [Settings](#settings)
- [Good to know](#good-to-know)
- [Develop](#develop)

## Install

```sh
orca plugin install aurelienrouze/orca-front-runner
```

You need Orca 1.4.259 or newer. When you enable it, Orca asks you to approve what the plugin may do. It reads your projects, workspaces and their files. It shows a workspace, and opens, focuses and closes terminals. It reads the output of the terminals it starts and types `y` into their yes/no prompts. It keeps its own settings.

## Use it

1. Click the **Front Runner** icon (▶) in Orca's right sidebar.
2. Your projects are listed: 📁 a project, then ⎇ its branches, then its front packages and their `package.json` scripts. The project you are working on comes first and its branch is already open.
3. Type in **Search a project** to find one by its name, or by the name of one of its packages.
4. Press **▶** next to a script. It runs in a terminal of that branch's worktree. If that branch isn't the one on screen, Orca switches to it.
5. While it runs, the script is green. Press **↻** to restart it or **■** to stop it.

Everything that runs is listed at the top of the panel as `project · branch · script`, with a **Stop all** button.

From the command palette, *Front Runner: Run last script* runs the last script again and *Front Runner: Stop all servers* stops everything. Both act on the worktree on screen only.

## What it does for you

- **It shows front projects only.** A package counts as front when its dependencies name a front tool: Next.js, Nuxt, SvelteKit, Astro, Remix, Gatsby, SolidStart, Expo, Angular, Create React App, Vue CLI, Vite, Parcel, webpack-dev-server, Vue or Svelte. The tool is shown next to each package. Branches and projects without one are left out, and so are projects you hid in Orca's sidebar.
- **It picks the right package manager.** The `packageManager` field wins. Otherwise the lockfile decides, in this order: `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`, `package-lock.json`. With no lockfile, npm runs.
- **It installs dependencies when they're missing.** With no `node_modules`, the install runs first, in the same terminal.
- **It handles monorepos and folders of apps.** In a monorepo (`workspaces` in `package.json`, or `pnpm-workspace.yaml`), each front package is listed, and so is the root when it orchestrates them (`turbo dev`). In a folder of independent apps, each app found up to three levels down is listed, with its own package manager. `dist`, `build`, `node_modules` and similar folders are skipped.
- **It runs things side by side.** Each package gets its own terminal in each branch. Two apps of a monorepo, or the same app on two branches, can run at once. Running another script of a package replaces that package's terminal.
- **It answers yes for you.** For 90 seconds after a script starts, it answers `y` + Enter to yes/no questions such as "Port 4200 is already in use. Use another port? (Y/n)". It answers each question once.
- **It opens the page.** When the server prints its local address (such as `http://localhost:5173/`) within 90 seconds, the page opens once in Orca's browser, in the same worktree. If that fails, it opens in your default browser.
- **It remembers your layout.** The projects, branches and packages you open or close stay that way. The list is read again each time the panel is shown, so new branches and scripts show up on their own.

There is no configuration file: everything comes from `package.json`.

## Settings

In Orca's Settings, under Front Runner. Both are on by default.

| Setting | What it does |
| --- | --- |
| **Answer yes to prompts at launch** | Types `y` + Enter at yes/no questions during the first 90 seconds. |
| **Open the browser when a server starts** | Opens the server's local address once it is printed. |

## Good to know

- **Local worktrees only.** A worktree on an SSH host is listed with "Remote worktree, not supported."
- **Big folders slow it down.** Every worktree is scanned each time the panel is shown. A folder project with many sub folders, such as your home folder, makes the panel slower.
- **On Windows, commands are joined with `;`.** PowerShell and Git Bash read that, `cmd.exe` doesn't.
- **The panel's icon always shows.** Orca can't hide a plugin's sidebar icon. With no front project open, the panel says "No front project open in Orca."
- **The browser tab may change.** It opens through the `orca` command line, not a plugin API, so a future Orca could change how it works. If it fails, the page opens in your default browser.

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

- `src/detect.ts` reads `package.json` files and builds the terminal command, with no Orca API. `FRONT_TOOLS` lists the front tools.
- `src/worker.ts` lists Orca's projects and worktrees, and manages their terminals.
- `src/panel.tsx` draws the list and filters it (`search`).
- `src/protocol.ts` types the requests between the panel and the worker.
- `docs/images/` holds the logo and the banner (SVG).

### Publish

The repository must be public, with `orca-plugin.json` at its root and a license. Add the `orca-plugin` topic, then push a version tag:

```sh
gh repo edit --add-topic orca-plugin
git tag v1.1.0 && git push origin v1.1.0
```

The Orca community directory usually lists it within an hour. See https://onorca.dev/plugins/add.

## License

[MIT](LICENSE)
