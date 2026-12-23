// `orca plugin check` renders the panel once per scenario. `requests` stands in for the worker
// where a scenario needs worktrees on disk.
import { defineCheck } from 'orca/testing'

const web = {
  dir: '/shop/apps/web',
  relDir: 'apps/web',
  name: 'web',
  tech: 'Vite',
  packageManager: 'pnpm' as const,
  scripts: [
    { name: 'dev', command: 'vite' },
    { name: 'build', command: 'vite build' }
  ]
}

export default defineCheck({
  noFront: { requests: { 'state.get': { focused: null, projects: [], error: null } } },
  projects: {
    requests: {
      'state.get': {
        focused: 'shop-main',
        error: null,
        projects: [
          {
            key: 'p-shop',
            name: 'shop',
            branches: [
              {
                workspaceId: 'shop-main',
                label: 'main',
                path: '/shop',
                remote: false,
                packageManager: 'pnpm',
                running: [{ script: 'dev', dir: '/shop/apps/web', relDir: 'apps/web', terminalId: 't1' }],
                packages: [
                  { dir: '/shop', relDir: '.', name: 'shop', tech: null, packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'turbo dev' }] },
                  web,
                  { dir: '/shop/apps/blank', relDir: 'apps/blank', name: 'blank', tech: 'Next.js', packageManager: 'pnpm', scripts: [] }
                ]
              },
              { workspaceId: 'shop-far', label: 'remote', path: '/far', remote: true, packageManager: null, running: [], packages: [] }
            ]
          },
          {
            key: 'p-test',
            name: 'TEST',
            branches: [
              { workspaceId: 'test', label: 'TEST', path: '/test', remote: false, packageManager: 'npm', running: [], packages: [{ ...web, dir: '/test/react', relDir: 'react', name: 'react-hello-world', packageManager: 'npm' }] }
            ]
          }
        ]
      }
    }
  }
})
