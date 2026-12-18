// Detection logic on real temp folders: no Orca involved.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, test } from 'orca/testing'
import {
  buildRunCommand,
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

test('lists every root script in file order', () => {
  const root = fixture({
    'package.json': { name: 'web', scripts: { lint: 'eslint .', dev: 'vite', build: 'vite build' } }
  })
  const project = discoverProject(root)
  assert.ok(project)
  assert.equal(project.packages.length, 1)
  assert.deepEqual(
    project.packages[0]?.scripts.map((s) => s.name),
    ['lint', 'dev', 'build']
  )
  assert.equal(project.packages[0]?.relDir, '.')
})

test('no package.json gives no project', () => {
  assert.equal(discoverProject(fixture({ 'README.md': 'hi' })), null)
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

test('root without dev or start lists workspace packages (package.json workspaces)', () => {
  const root = fixture({
    'package.json': { name: 'mono', workspaces: ['apps/*', 'packages/ui'], scripts: { lint: 'turbo lint' } },
    'apps/web/package.json': { name: 'web', scripts: { dev: 'next dev' } },
    'apps/docs/package.json': { name: 'docs', scripts: { dev: 'astro dev' } },
    'apps/empty/package.json': { name: 'empty' },
    'packages/ui/package.json': { name: 'ui', scripts: { build: 'tsc' } },
    'apps/web/node_modules/x/package.json': { name: 'x', scripts: { dev: 'nope' } }
  })
  const project = discoverProject(root)
  assert.ok(project)
  assert.deepEqual(
    project.packages.map((p) => p.relDir).sort(),
    ['.', 'apps/docs', 'apps/web', 'packages/ui']
  )
})

test('root with a dev script does not search workspaces', () => {
  const root = fixture({
    'package.json': { workspaces: ['apps/*'], scripts: { dev: 'vite' } },
    'apps/web/package.json': { scripts: { dev: 'next dev' } }
  })
  assert.deepEqual(discoverProject(root)?.packages.map((p) => p.relDir), ['.'])
})

test('pnpm-workspace.yaml patterns, with ** and ! exclusions', () => {
  const root = fixture({
    'package.json': { name: 'mono' },
    'pnpm-workspace.yaml': "packages:\n  - 'apps/**'\n  - \"!apps/legacy\"\n# comment\ncatalog:\n  react: ^19\n",
    'apps/web/package.json': { scripts: { dev: 'vite' } },
    'apps/group/admin/package.json': { scripts: { start: 'react-scripts start' } },
    'apps/legacy/package.json': { scripts: { start: 'old' } }
  })
  assert.deepEqual(
    discoverProject(root)?.packages.map((p) => p.relDir).sort(),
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
