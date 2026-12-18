// `orca plugin check` renders the panel once per scenario. `requests` stands in for the worker
// where a scenario needs a worktree on disk.
import { defineCheck } from 'orca/testing'

const workspace = { id: 'wt-1', name: 'mono', path: '/repo' }

export default defineCheck({
  noWorktree: { results: { 'workspace.readContext': null } },
  noFront: {
    requests: {
      'state.get': { workspace, empty: 'no-front', packageManager: 'npm', packages: [], running: [], error: null }
    }
  },
  monorepo: {
    requests: {
      'state.get': {
        workspace,
        empty: null,
        packageManager: 'pnpm',
        running: [{ script: 'dev', dir: '/repo/apps/web', relDir: 'apps/web', terminalId: 't1' }],
        error: null,
        packages: [
          { dir: '/repo', relDir: '.', name: 'mono', tech: null, packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'turbo dev' }] },
          {
            dir: '/repo/apps/web',
            relDir: 'apps/web',
            name: 'web',
            tech: 'Vite',
            packageManager: 'pnpm',
            scripts: [
              { name: 'dev', command: 'vite' },
              { name: 'build', command: 'vite build' }
            ]
          },
          { dir: '/repo/apps/blank', relDir: 'apps/blank', name: 'blank', tech: 'Next.js', packageManager: 'pnpm', scripts: [] }
        ]
      }
    }
  }
})
