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
  /** For the plugin page's screenshots: a project running its dev server, others closed. */
  showcase: {
    requests: {
      'state.get': {
        focused: 'sonora-develop',
        error: null,
        projects: [
          {
            key: 'p-sonora',
            name: 'sonora',
            branches: [
              {
                workspaceId: 'sonora-develop',
                label: 'develop',
                path: '/sonora',
                remote: false,
                packageManager: 'pnpm',
                running: [{ script: 'dev', dir: '/sonora', relDir: '.', terminalId: 't1' }],
                packages: [
                  {
                    dir: '/sonora',
                    relDir: '.',
                    name: 'sonora',
                    tech: 'Vite',
                    packageManager: 'pnpm',
                    scripts: [
                      { name: 'dev', command: 'vite' },
                      { name: 'build', command: 'tsc -b && vite build' },
                      { name: 'preview', command: 'vite preview' },
                      { name: 'lint', command: 'eslint .' },
                      { name: 'test', command: 'vitest' }
                    ]
                  }
                ]
              },
              {
                workspaceId: 'sonora-fix',
                label: 'fix/upload-too-large-message',
                path: '/sonora-fix',
                remote: false,
                packageManager: 'pnpm',
                running: [],
                packages: [{ dir: '/sonora-fix', relDir: '.', name: 'sonora', tech: 'Vite', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }] }]
              }
            ]
          },
          {
            key: 'p-calendrier',
            name: 'calendrier-avent-percu',
            branches: [
              { workspaceId: 'cal-main', label: 'Advent-of-drums', path: '/cal', remote: false, packageManager: 'npm', running: [], packages: [{ dir: '/cal', relDir: '.', name: 'calendrier', tech: 'Next.js', packageManager: 'npm', scripts: [{ name: 'dev', command: 'next dev' }] }] }
            ]
          },
          {
            key: 'p-test',
            name: 'TEST',
            branches: [
              { workspaceId: 'test', label: 'TEST', path: '/test', remote: false, packageManager: 'npm', running: [], packages: [{ dir: '/test/react-hello-world', relDir: 'react-hello-world', name: 'react-hello-world', tech: 'Vite', packageManager: 'npm', scripts: [{ name: 'dev', command: 'vite' }] }] }
            ]
          }
        ]
      }
    }
  },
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
