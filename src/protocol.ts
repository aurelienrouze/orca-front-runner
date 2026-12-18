// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

declare module 'orca' {
  /** What the panel shows for the focused worktree. */
  type FrontRunnerState = {
    /** The focused worktree, or null when none is focused. */
    workspace: { id: string; name: string; path: string } | null
    /**
     * Why `packages` is empty: `no-package-json` (none at the worktree root) or `no-front` (no
     * package names a front tool). Null when packages are listed, or nothing could be read.
     */
    empty: 'no-package-json' | 'no-front' | null
    /** The package manager every listed package shares; null when they differ or none is listed. */
    packageManager: 'pnpm' | 'yarn' | 'bun' | 'npm' | null
    /** The front packages, and the root when it orchestrates them. */
    packages: {
      dir: string
      relDir: string
      name: string
      /** The detected front tool, such as `Vite`; null for an orchestrating root. */
      tech: string | null
      /** What runs its scripts; independent projects in one folder can each have their own. */
      packageManager: 'pnpm' | 'yarn' | 'bun' | 'npm'
      scripts: { name: string; command: string }[]
    }[]
    /** The script each project runs, one terminal per project, while its terminal is open. */
    running: { script: string; dir: string; relDir: string; terminalId: string }[]
    /** Why nothing can be listed, such as a worktree on another host. */
    error: string | null
  }

  interface PluginRequests {
    /** The focused worktree's front packages and what runs there. */
    'state.get': { output: FrontRunnerState }
    /** Stops the project's running script, if any, then runs `script` of the package in `dir`. */
    'script.run': { input: { dir: string; script: string }; output: FrontRunnerState }
    /** Closes the terminal of the project in `dir`, or of every project when `dir` is left out. */
    'script.stop': { input: { dir?: string }; output: FrontRunnerState }
  }
  interface PluginPanelEvents {
    /** A server started or stopped (from the panel or the command palette): ask for the state again. */
    'state.changed': { workspaceId: string }
  }
}
