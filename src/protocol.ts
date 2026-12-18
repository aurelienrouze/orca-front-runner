// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

declare module 'orca' {
  /** What the panel shows for the focused worktree. */
  type FrontRunnerState = {
    /** The focused worktree, or null when none is focused. */
    workspace: { id: string; name: string; path: string } | null
    packageManager: 'pnpm' | 'yarn' | 'bun' | 'npm' | null
    packages: {
      dir: string
      relDir: string
      name: string
      scripts: { name: string; command: string }[]
    }[]
    /** The server this plugin started in the worktree, while its terminal is open. */
    running: { script: string; relDir: string; terminalId: string } | null
    /** Why nothing can be listed, such as a worktree on another host. */
    error: string | null
  }

  interface PluginRequests {
    /** The focused worktree's scripts and what runs there. */
    'state.get': { output: FrontRunnerState }
    /** Stops the worktree's server, if any, then runs `script` of the package in `dir`. */
    'script.run': { input: { dir: string; script: string }; output: FrontRunnerState }
    /** Closes the terminal of the worktree's server. */
    'script.stop': { output: FrontRunnerState }
  }
  interface PluginPanelEvents {
    /** A server started or stopped (from the panel or the command palette): ask for the state again. */
    'state.changed': { workspaceId: string }
  }
}
