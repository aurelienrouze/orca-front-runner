// Detection logic on real temp folders: no Orca involved.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, test } from 'orca/testing'
import {
  buildRunCommand,
  detectFrontTech,
  detectPackageManager,
  discoverProject,
  isInside,
  needsInstall,
  parsePnpmWorkspacePackages
} from './detect'

const roots: string[] = []

function fixture(files: Record<string, string | object>): string {
  const root = mkdtempSync(join(tmpdir(), 'front-runner-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
  }
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const vite = { devDependencies: { vite: '^6.0.0' } }

test('a front root lists every script in file order, with its tool', () => {
  const root = fixture({
    'package.json': { name: 'web', ...vite, scripts: { lint: 'eslint .', dev: 'vite', build: 'vite build' } }
  })
  const project = discoverProject(root)
  assert.equal(project.status, 'ok')
  assert.equal(project.packages.length, 1)
  assert.equal(project.packages[0]?.tech, 'Vite')
  assert.deepEqual(
    project.packages[0]?.scripts.map((s) => s.name),
    ['lint', 'dev', 'build']
  )
  assert.equal(project.packages[0]?.relDir, '.')
})

test('no package.json: status no-package-json', () => {
  const project = discoverProject(fixture({ 'README.md': 'hi' }))
  assert.equal(project.status, 'no-package-json')
  assert.deepEqual(project.packages, [])
})

test('a backend or CLI package is not front: status no-front, nothing listed', () => {
  const root = fixture({
    'package.json': { name: 'api', dependencies: { express: '^5' }, scripts: { dev: 'node --watch server.js' } }
  })
  const project = discoverProject(root)
  assert.equal(project.status, 'no-front')
  assert.deepEqual(project.packages, [])
})

test('meta-frameworks win over the libraries they build on', () => {
  assert.equal(detectFrontTech({ dependencies: { nuxt: '3', vue: '3' }, devDependencies: { vite: '6' } }), 'Nuxt')
  assert.equal(detectFrontTech({ dependencies: { next: '15', react: '19' } }), 'Next.js')
  assert.equal(detectFrontTech({ devDependencies: { '@sveltejs/kit': '2', svelte: '5', vite: '6' } }), 'SvelteKit')
  assert.equal(detectFrontTech({ dependencies: { '@remix-run/react': '2' } }), 'Remix')
  assert.equal(detectFrontTech({ dependencies: { '@angular/core': '19' } }), 'Angular')
  assert.equal(detectFrontTech({ dependencies: { react: '19' }, devDependencies: { 'react-scripts': '5' } }), 'Create React App')
  assert.equal(detectFrontTech({ dependencies: { vue: '3' } }), 'Vue')
  assert.equal(detectFrontTech({ dependencies: { react: '19', express: '5' } }), null)
  assert.equal(detectFrontTech({}), null)
})

test('lockfile priority is pnpm, yarn, bun, npm, then npm', () => {
  assert.equal(detectPackageManager(fixture({ 'yarn.lock': '', 'pnpm-lock.yaml': '' }), null), 'pnpm')
  assert.equal(detectPackageManager(fixture({ 'yarn.lock': '', 'package-lock.json': '' }), null), 'yarn')
  assert.equal(detectPackageManager(fixture({ 'bun.lockb': '', 'package-lock.json': '' }), null), 'bun')
  assert.equal(detectPackageManager(fixture({ 'bun.lock': '' }), null), 'bun')
  assert.equal(detectPackageManager(fixture({ 'package-lock.json': '' }), null), 'npm')
  assert.equal(detectPackageManager(fixture({}), null), 'npm')
})

test('the packageManager field wins over lockfiles', () => {
  const root = fixture({ 'package-lock.json': '' })
  assert.equal(detectPackageManager(root, { packageManager: 'pnpm@9.12.0' }), 'pnpm')
  assert.equal(detectPackageManager(root, { packageManager: 'unknown@1' }), 'npm')
})

test('monorepo: orchestrating root, then front sub projects only', () => {
  const root = fixture({
    'package.json': { name: 'mono', workspaces: ['apps/*', 'packages/ui'], scripts: { dev: 'turbo dev' } },
    'apps/web/package.json': { name: 'web', ...vite, scripts: { dev: 'vite' } },
    'apps/api/package.json': { name: 'api', dependencies: { express: '5' }, scripts: { dev: 'node api.js' } },
    'apps/blank/package.json': { name: 'blank', dependencies: { next: '15' } },
    'packages/ui/package.json': { name: 'ui', scripts: { build: 'tsc' } },
    'apps/web/node_modules/x/package.json': { name: 'x', ...vite, scripts: { dev: 'nope' } }
  })
  const project = discoverProject(root)
  assert.equal(project.status, 'ok')
  const [first, ...subs] = project.packages
  assert.deepEqual([first?.relDir, first?.tech], ['.', null])
  assert.deepEqual(
    subs.map((p) => [p.relDir, p.tech]).sort(),
    [
      ['apps/blank', 'Next.js'],
      ['apps/web', 'Vite']
    ]
  )
  // A front package without scripts is still listed; the panel says it has none.
  assert.deepEqual(project.packages.find((p) => p.relDir === 'apps/blank')?.scripts, [])
})

test('monorepo with no front package anywhere: no-front, the root is not listed', () => {
  const root = fixture({
    'package.json': { workspaces: ['services/*'], scripts: { dev: 'turbo dev' } },
    'services/api/package.json': { dependencies: { fastify: '5' }, scripts: { dev: 'node .' } }
  })
  const project = discoverProject(root)
  assert.equal(project.status, 'no-front')
  assert.deepEqual(project.packages, [])
})

test('an orchestrating root without scripts is left out', () => {
  const root = fixture({
    'package.json': { workspaces: ['apps/*'] },
    'apps/web/package.json': { ...vite, scripts: { dev: 'vite' } }
  })
  assert.deepEqual(discoverProject(root).packages.map((p) => p.relDir), ['apps/web'])
})

test('a folder of independent projects (no root package.json) lists each front project', () => {
  // The layout of a folder like TEST/: angular-hello-world, react-hello-world, vue-hello-world.
  const root = fixture({
    'angular-hello-world/package.json': {
      name: 'angular-hello-world',
      packageManager: 'npm@11.19.1',
      scripts: { ng: 'ng', start: 'ng serve', build: 'ng build' },
      dependencies: { '@angular/core': '^22.3.0' },
      devDependencies: { '@angular/cli': '^22.3.2' }
    },
    'angular-hello-world/package-lock.json': '{}',
    'react-hello-world/package.json': {
      name: 'react-hello-world',
      scripts: { dev: 'vite', build: 'vite build' },
      dependencies: { react: '^19' },
      devDependencies: { vite: '^8' }
    },
    'react-hello-world/package-lock.json': '{}',
    'react-hello-world/dist/package.json': { ...vite, scripts: { dev: 'built copy' } },
    'react-hello-world/src/inner/package.json': { ...vite, scripts: { dev: 'nested' } },
    'vue-hello-world/package.json': {
      name: 'vue-hello-world',
      scripts: { dev: 'vite' },
      dependencies: { vue: '^3' },
      devDependencies: { vite: '^8' }
    },
    'vue-hello-world/yarn.lock': '',
    'api/package.json': { dependencies: { express: '5' }, scripts: { dev: 'node .' } }
  })
  const project = discoverProject(root)
  assert.equal(project.status, 'ok')
  assert.deepEqual(
    project.packages.map((p) => [p.relDir, p.tech, p.packageManager]),
    [
      ['angular-hello-world', 'Angular', 'npm'],
      ['react-hello-world', 'Vite', 'npm'],
      ['vue-hello-world', 'Vue', 'yarn']
    ]
  )
  // Each project installs in its own folder; they do not share one package manager.
  assert.deepEqual(
    project.packages.map((p) => p.installDir),
    project.packages.map((p) => p.dir)
  )
  assert.equal(project.packageManager, null)
  assert.deepEqual(project.packages[0]?.scripts.map((s) => s.name), ['ng', 'start', 'build'])
})

test('projects are found up to three levels down, not deeper', () => {
  const root = fixture({
    'a/b/web/package.json': { ...vite, scripts: { dev: 'vite' } },
    'a/b/c/deep/package.json': { ...vite, scripts: { dev: 'vite' } }
  })
  assert.deepEqual(discoverProject(root).packages.map((p) => p.relDir), ['a/b/web'])
})

test('a folder of backend projects only is no-front; an empty folder is no-package-json', () => {
  assert.equal(
    discoverProject(fixture({ 'api/package.json': { dependencies: { express: '5' } } })).status,
    'no-front'
  )
  assert.equal(discoverProject(fixture({ 'docs/README.md': 'hi' })).status, 'no-package-json')
})

test('workspace members share the root package manager and install from the root', () => {
  const root = fixture({
    'package.json': { workspaces: ['apps/*'] },
    'pnpm-lock.yaml': '',
    'apps/web/package.json': { ...vite, scripts: { dev: 'vite' } }
  })
  const [web] = discoverProject(root).packages
  assert.equal(web?.packageManager, 'pnpm')
  assert.equal(web?.installDir, root)
})

test('pnpm-workspace.yaml patterns, with ** and ! exclusions', () => {
  const root = fixture({
    'package.json': { name: 'mono' },
    'pnpm-workspace.yaml': "packages:\n  - 'apps/**'\n  - \"!apps/legacy\"\n# comment\ncatalog:\n  react: ^19\n",
    'apps/web/package.json': { ...vite, scripts: { dev: 'vite' } },
    'apps/group/admin/package.json': { devDependencies: { 'react-scripts': '5' }, scripts: { start: 'react-scripts start' } },
    'apps/legacy/package.json': { ...vite, scripts: { start: 'old' } }
  })
  assert.deepEqual(
    discoverProject(root).packages.map((p) => p.relDir).sort(),
    ['apps/group/admin', 'apps/web']
  )
})

test('parsePnpmWorkspacePackages stops at the next top-level key', () => {
  assert.deepEqual(parsePnpmWorkspacePackages('packages:\n  - a/*\n  - b # c\nonlyBuilt:\n  - esbuild\n'), [
    'a/*',
    'b'
  ])
})

test('needsInstall follows node_modules at the root', () => {
  assert.equal(needsInstall(fixture({ 'package.json': {} })), true)
  assert.equal(needsInstall(fixture({ 'package.json': {}, 'node_modules/.keep': '' })), false)
})

test('isInside refuses folders outside the worktree', () => {
  assert.equal(isInside('/repo', '/repo'), true)
  assert.equal(isInside('/repo', '/repo/apps/web'), true)
  assert.equal(isInside('/repo', '/repo-other'), false)
  assert.equal(isInside('/repo', '/etc'), false)
})

test('run command on Windows joins with ; and quotes the path', () => {
  assert.equal(
    buildRunCommand({
      packageManager: 'pnpm',
      root: 'C:\\My Code\\app',
      dir: 'C:\\My Code\\app',
      script: 'dev',
      install: false,
      platform: 'win32'
    }),
    'cd "C:\\My Code\\app"; pnpm run dev'
  )
})

test('run command installs from the root first, then runs in the package', () => {
  assert.equal(
    buildRunCommand({
      packageManager: 'yarn',
      root: '/repo',
      dir: '/repo/apps/web',
      script: 'start:local',
      install: true,
      platform: 'darwin'
    }),
    'cd "/repo" && yarn install && cd "/repo/apps/web" && yarn run start:local'
  )
})

test('odd script names and POSIX paths are quoted', () => {
  assert.equal(
    buildRunCommand({
      packageManager: 'npm',
      root: '/a$b',
      dir: '/a$b',
      script: "dev it's",
      install: false,
      platform: 'linux'
    }),
    `cd "/a\\$b" && npm run 'dev it'\\''s'`
  )
})
