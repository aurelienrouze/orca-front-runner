// Runs src/worker.ts's activate(orca) over a mock host, with a real temp worktree on disk.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca'
import * as main from './worker'

const roots: string[] = []

function worktree(dependencies: Record<string, string> = { vite: '^6.0.0' }): string {
  const root = mkdtempSync(join(tmpdir(), 'front-runner-wt-'))
  roots.push(root)
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'web', devDependencies: dependencies, scripts: { dev: 'vite', build: 'vite build' } })
  )
  writeFileSync(join(root, 'pnpm-lock.yaml'), '')
  mkdirSync(join(root, 'node_modules'))
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A host with one focused local worktree; terminals live in `open`. */
function hostFor(
  path: string,
  extra: Record<string, unknown> = {},
  seed: { storage?: Record<string, JsonValue>; open?: string[] } = {}
) {
  const open = new Set<string>(seed.open ?? [])
  let next = 1
  const host = mockHost({
    storage: seed.storage,
    results: {
      'workspace.readContext': { workspaceId: 'wt-1', branch: 'main', displayName: 'web', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'wt-1', kind: 'worktree', name: 'web', path, branch: 'main', hostId: 'local' }
        ],
        truncated: false
      },
      'terminal.create': () => {
        const terminalId = `term-${next++}`
        open.add(terminalId)
        return { terminalId }
      },
      'terminal.focus': { focused: true },
      'terminal.close': ({ terminalId }: { terminalId: string }) => {
        open.delete(terminalId)
        return { closed: true }
      },
      'terminal.list': () => ({
        terminals: [...open].map((id) => ({ id })),
        truncated: false
      }),
      ...extra
    }
  })
  return { host, open }
}

test('lists the worktree scripts with the detected package manager', async () => {
  const path = worktree()
  const { host } = hostFor(path)
  const worker = await mountWorker(main, { host })
  const state = await worker.request('state.get')
  assert.equal(state.workspace?.id, 'wt-1')
  assert.equal(state.packageManager, 'pnpm')
  assert.equal(state.empty, null)
  assert.equal(state.packages[0]?.tech, 'Vite')
  assert.deepEqual(state.packages[0]?.scripts.map((s) => s.name), ['dev', 'build'])
  assert.deepEqual(state.running, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('runs a script in a new focused terminal, and a second run in the same project replaces it', async () => {
  const path = worktree()
  const { host, open } = hostFor(path)
  const worker = await mountWorker(main, { host })

  const first = await worker.request('script.run', { dir: path, script: 'dev' })
  assert.deepEqual(first.running.map((r) => r.script), ['dev'])
  const created = host.callsOf('terminal.create') as { workspaceId: string; command: string }[]
  assert.equal(created[0]?.workspaceId, 'wt-1')
  assert.match(created[0]?.command ?? '', /pnpm run dev$/)
  assert.equal(host.callsOf('terminal.focus').length, 1)

  const second = await worker.request('script.run', { dir: path, script: 'build' })
  assert.deepEqual(second.running.map((r) => r.script), ['build'])
  assert.deepEqual(host.callsOf('terminal.close'), [{ terminalId: 'term-1' }])
  assert.deepEqual([...open], ['term-2'])
  assert.deepEqual(
    worker.posts.map((p) => p.event),
    ['state.changed', 'state.changed']
  )
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('installs first when node_modules is missing', async () => {
  const path = worktree()
  rmSync(join(path, 'node_modules'), { recursive: true })
  const { host } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  const [created] = host.callsOf('terminal.create') as { command: string }[]
  assert.match(created?.command ?? '', /pnpm install.*pnpm run dev$/)
  await worker.deactivate()
})

test('a terminal closed by hand is no longer reported as running', async () => {
  const path = worktree()
  const { host, open } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  open.clear()
  assert.deepEqual((await worker.request('state.get')).running, [])
  await worker.deactivate()
})

test('stop closes the server terminal', async () => {
  const path = worktree()
  const { host, open } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  const state = await worker.request('script.stop')
  assert.deepEqual(state.running, [])
  assert.equal(open.size, 0)
  await worker.deactivate()
})

test('refuses a script that package.json does not list, or a folder outside the worktree', async () => {
  const path = worktree()
  const { host } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await assert.rejects(worker.request('script.run', { dir: path, script: 'nope' }), /No script/)
  await assert.rejects(worker.request('script.run', { dir: tmpdir(), script: 'dev' }), /not inside/)
  assert.equal(host.callsOf('terminal.create').length, 0)
  await worker.deactivate()
})

test('palette: run last script, then stop', async () => {
  const path = worktree()
  const { host } = hostFor(path)
  const worker = await mountWorker(main, { host })
  assert.match(String(await worker.command('runLast')), /pick a script/)
  await worker.request('script.run', { dir: path, script: 'build' })
  assert.equal(await worker.command('runLast'), 'Front Runner: started build.')
  assert.equal(await worker.command('stop'), 'Front Runner: stopped build.')
  assert.equal(await worker.command('stop'), 'Front Runner: nothing is running in this worktree.')
  await worker.deactivate()
})

test('a worktree without front tech lists nothing, and refuses runs and palette commands', async () => {
  const path = worktree({ express: '^5' })
  const { host } = hostFor(path)
  const worker = await mountWorker(main, { host })
  const state = await worker.request('state.get')
  assert.equal(state.empty, 'no-front')
  assert.deepEqual(state.packages, [])
  await assert.rejects(worker.request('script.run', { dir: path, script: 'dev' }), /no front project/)
  assert.equal(await worker.command('runLast'), 'Front Runner: no front project in this worktree.')
  assert.equal(await worker.command('stop'), 'Front Runner: no front project in this worktree.')
  assert.equal(host.callsOf('terminal.create').length, 0)
  await worker.deactivate()
})

test('a folder of independent projects runs each with its own package manager and install folder', async () => {
  const root = mkdtempSync(join(tmpdir(), 'front-runner-folder-'))
  roots.push(root)
  mkdirSync(join(root, 'vue-app'))
  writeFileSync(
    join(root, 'vue-app', 'package.json'),
    JSON.stringify({ dependencies: { vue: '3' }, devDependencies: { vite: '8' }, scripts: { dev: 'vite' } })
  )
  writeFileSync(join(root, 'vue-app', 'yarn.lock'), '')
  const { host } = hostFor(root)
  const worker = await mountWorker(main, { host })
  const app = join(root, 'vue-app')
  const state = await worker.request('state.get')
  assert.deepEqual(state.packages.map((p) => p.relDir), ['vue-app'])

  await worker.request('script.run', { dir: app, script: 'dev' })
  const [created] = host.callsOf('terminal.create') as { command: string }[]
  // No node_modules in vue-app: yarn installs there, not at the folder root.
  const sep = process.platform === 'win32' ? '; ' : ' && '
  assert.ok(created?.command.includes(`cd "${app}"${sep}yarn install`), created?.command)
  assert.match(created?.command ?? '', /yarn run dev$/)
  await worker.deactivate()
})

/** A workspaces monorepo with two front apps, installed. */
function monorepo(): { root: string; web: string; admin: string } {
  const root = mkdtempSync(join(tmpdir(), 'front-runner-mono-'))
  roots.push(root)
  const write = (path: string, content: object) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), JSON.stringify(content))
  }
  write('package.json', { workspaces: ['apps/*'], scripts: { dev: 'turbo dev' } })
  write('apps/web/package.json', { devDependencies: { vite: '8' }, scripts: { dev: 'vite', build: 'vite build' } })
  write('apps/admin/package.json', { dependencies: { next: '15' }, scripts: { dev: 'next dev' } })
  writeFileSync(join(root, 'pnpm-lock.yaml'), '')
  mkdirSync(join(root, 'node_modules'))
  return { root, web: join(root, 'apps', 'web'), admin: join(root, 'apps', 'admin') }
}

test('monorepo: each project runs in its own terminal, side by side', async () => {
  const { root, web, admin } = monorepo()
  const { host, open } = hostFor(root)
  const worker = await mountWorker(main, { host })

  await worker.request('script.run', { dir: web, script: 'dev' })
  const both = await worker.request('script.run', { dir: admin, script: 'dev' })
  // Listed in package order, as the panel's sections are.
  assert.deepEqual(
    both.running.map((r) => r.relDir),
    both.packages.map((p) => p.relDir).filter((d) => d !== '.')
  )
  assert.deepEqual(both.running.map((r) => r.script), ['dev', 'dev'])
  assert.equal(open.size, 2)
  assert.deepEqual(host.callsOf('terminal.close'), [], 'starting admin leaves web running')

  // Another script of web replaces web's terminal only.
  const replaced = await worker.request('script.run', { dir: web, script: 'build' })
  assert.deepEqual(host.callsOf('terminal.close'), [{ terminalId: 'term-1' }])
  assert.deepEqual(
    replaced.running.map((r) => `${r.relDir}:${r.script}`).sort(),
    ['apps/admin:dev', 'apps/web:build']
  )

  // ■ on one project stops that project only.
  const afterStop = await worker.request('script.stop', { dir: admin })
  assert.deepEqual(afterStop.running.map((r) => r.relDir), ['apps/web'])
  assert.equal(open.size, 1)
  await worker.deactivate()
})

test('monorepo: stop without a folder, and the palette, stop every project', async () => {
  const { root, web, admin } = monorepo()
  const { host, open } = hostFor(root)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: web, script: 'dev' })
  await worker.request('script.run', { dir: admin, script: 'dev' })
  assert.match(String(await worker.command('stop')), /^Front Runner: stopped dev \(apps\/\w+\), dev \(apps\/\w+\)\.$/)
  assert.equal(open.size, 0)

  await worker.request('script.run', { dir: web, script: 'dev' })
  await worker.request('script.run', { dir: admin, script: 'dev' })
  assert.deepEqual((await worker.request('script.stop', {})).running, [])
  assert.equal(open.size, 0)
  await worker.deactivate()
})

test('a server started by version 0.5 (one per worktree) is still known after the update', async () => {
  const path = worktree()
  // Stored as 0.5 did: the worktree's single record, not keyed by project.
  const { host, open } = hostFor(path, {}, {
    storage: { running: { 'wt-1': { terminalId: 'term-old', script: 'dev', dir: path, relDir: '.' } } },
    open: ['term-old']
  })
  const worker = await mountWorker(main, { host })
  const state = await worker.request('state.get')
  assert.deepEqual(state.running.map((r) => [r.script, r.terminalId]), [['dev', 'term-old']])
  await worker.request('script.stop', {})
  assert.equal(open.size, 0)
  await worker.deactivate()
})

test('a worktree without package.json says so', async () => {
  const path = worktree()
  rmSync(join(path, 'package.json'))
  const { host } = hostFor(path)
  const worker = await mountWorker(main, { host })
  const state = await worker.request('state.get')
  assert.equal(state.empty, 'no-package-json')
  assert.equal(state.packageManager, null)
  await worker.deactivate()
})

test('a worktree on another host is reported, not read', async () => {
  const path = worktree()
  const { host } = hostFor(path, {
    'workspace.list': {
      workspaces: [{ id: 'wt-1', kind: 'worktree', name: 'web', path, branch: 'main', hostId: 'ssh:box' }],
      truncated: false
    }
  })
  const worker = await mountWorker(main, { host })
  const state = await worker.request('state.get')
  assert.match(state.error ?? '', /another host/)
  assert.deepEqual(state.packages, [])
  await worker.deactivate()
})
