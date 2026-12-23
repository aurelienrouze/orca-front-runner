// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

declare module 'orca' {
  type FrontPackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm'

  /** A front package of a worktree, or the root that orchestrates them. */
  type FrontPackage = {
    dir: string
    relDir: string
    name: string
    /** The detected front tool, such as `Vite`; null for an orchestrating root. */
    tech: string | null
    /** What runs its scripts; independent projects in one folder can each have their own. */
    packageManager: FrontPackageManager
    scripts: { name: string; command: string }[]
  }

  /** A script running in its own terminal, one per package and worktree, while the terminal is open. */
  type FrontRunning = { script: string; dir: string; relDir: string; terminalId: string }

  /** One worktree (a branch) of a project; a folder workspace is named instead. */
  type FrontBranch = {
    workspaceId: string
    /** The branch, or the workspace's name when it has none (a folder). */
    label: string
    path: string
    /** On another host: its folders are not read, so `packages` is empty. */
    remote: boolean
    /** The package manager every listed package shares; null when they differ. */
    packageManager: FrontPackageManager | null
    packages: FrontPackage[]
    running: FrontRunning[]
  }

  /** A project open in Orca that has front packages in at least one branch (or a remote one). */
  type FrontProject = { key: string; name: string; branches: FrontBranch[] }

  /** What the panel shows: every project open in Orca, the focused one first. */
  type FrontRunnerState = {
    /** The focused worktree's id, or null when none is focused. */
    focused: string | null
    /** The focused worktree's project first, then by name; branches by label. */
    projects: FrontProject[]
    /** Why nothing can be listed. */
    error: string | null
  }

  interface PluginRequests {
    /** Every open project's front packages and what runs there, read again from disk. */
    'state.get': { output: FrontRunnerState }
    /**
     * Shows the worktree in Orca, stops that package's running script there, if any, then runs
     * `script` of the package in `dir` in a new terminal of that worktree.
     */
    'script.run': { input: { workspaceId: string; dir: string; script: string }; output: FrontRunnerState }
    /**
     * Closes the terminal of the package in `dir` of worktree `workspaceId`; without `dir`, every
     * package of that worktree; with neither, everything Front Runner runs, in every worktree.
     */
    'script.stop': { input: { workspaceId?: string; dir?: string }; output: FrontRunnerState }
  }
  interface PluginPanelEvents {
    /** A server started or stopped (from the panel or the command palette): ask for the state again. */
    'state.changed': { workspaceId: string | null }
  }
}
