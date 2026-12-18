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

// Prompt watching in milliseconds, not seconds; deactivate() ends what is still watched.
Object.assign(main.promptTiming, { pollMs: 5, watchMs: 300, settleMs: 10 })

/** Pages the worker opened; no test launches a real browser. */
const pagesOpened: { url: string; worktreePath: string }[] = []
let openResult: () => Promise<'orca' | 'system'> = async () => 'orca'
main.opener.open = async (url, worktreePath) => {
  pagesOpened.push({ url, worktreePath })
  return openResult()
}
afterEach(() => {
  pagesOpened.splice(0)
  openResult = async () => 'orca'
})

/**
 * A host with one focused local worktree; terminals live in `open`, and what each one shows in
 * `screens`. Typing into a terminal replaces a prompt with the answer, as prompt libraries do.
 */
function hostFor(
  path: string,
  extra: Record<string, unknown> = {},
  seed: { storage?: Record<string, JsonValue>; settings?: Record<string, JsonValue>; open?: string[] } = {}
) {
  const open = new Set<string>(seed.open ?? [])
  const screens = new Map<string, string[]>()
  const typed: { terminalId: string; text: string; enter?: boolean }[] = []
  let next = 1
  const host = mockHost({
    storage: seed.storage,
    settings: seed.settings,
    results: {
      'terminal.read': ({ terminalId }: { terminalId: string }) => {
        if (!open.has(terminalId)) throw Object.assign(new Error('closed'), { code: 'invalid_params' })
        return { lines: screens.get(terminalId) ?? [], truncated: false }
      },
      'terminal.sendText': (params: { terminalId: string; text: string; enter?: boolean }) => {
        typed.push(params)
        const screen = screens.get(params.terminalId) ?? []
        screens.set(params.terminalId, [...screen.slice(0, -1), `${screen.at(-1) ?? ''} Yes`, 'compiling…'])
        return { accepted: true }
      },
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
  return { host, open, screens, typed }
}

const waitFor = async (check: () => boolean, ms = 400) => {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 5))
  return check()
}

test('force yes: a yes/no prompt at launch is answered once with y + Enter', async () => {
  const path = worktree()
  const { host, screens, typed } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  screens.set('term-1', ['> ng serve', '? Port 4200 is already in use.', 'Would you like to use a different port? (Y/n)'])

  assert.ok(await waitFor(() => typed.length > 0), 'the prompt is answered')
  assert.deepEqual(typed, [{ terminalId: 'term-1', text: 'y', enter: true }])
  // The prompt is gone once answered: nothing more is typed.
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(typed.length, 1)

  // A second prompt later in start-up is answered too.
  screens.set('term-1', [...(screens.get('term-1') ?? []), 'Ok to proceed? (y)'])
  assert.ok(await waitFor(() => typed.length === 2))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('open browser: the local address the server prints is opened once, in its worktree', async () => {
  const path = worktree()
  const { host, screens } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  screens.set('term-1', ['> vite', '  VITE v8.4.3  ready in 312 ms'])
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(pagesOpened, [], 'nothing before the address is printed')

  screens.set('term-1', [
    ...(screens.get('term-1') ?? []),
    '  ➜  Local:   http://localhost:5173/',
    '  ➜  Network: http://192.168.1.20:5173/'
  ])
  assert.ok(await waitFor(() => pagesOpened.length > 0))
  assert.deepEqual(pagesOpened, [{ url: 'http://localhost:5173/', worktreePath: path }])
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(pagesOpened.length, 1, 'opened once per launch')
  assert.ok(worker.logs.some((l) => l.includes("opened http://localhost:5173/ in Orca's browser")))
  await worker.deactivate()
})

test('open browser: the address after a "port in use" answer is the one opened', async () => {
  const path = worktree()
  const { host, screens, typed } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  screens.set('term-1', ['? Port 4200 is already in use.', 'Would you like to use a different port? (Y/n)'])
  assert.ok(await waitFor(() => typed.length === 1))
  screens.set('term-1', [...(screens.get('term-1') ?? []), 'Local: http://localhost:4201/'])
  assert.ok(await waitFor(() => pagesOpened.length === 1))
  assert.equal(pagesOpened[0]?.url, 'http://localhost:4201/')
  await worker.deactivate()
})

test('open browser: off when the setting is false; a failure is logged, not thrown', async () => {
  const path = worktree()
  const off = hostFor(path, {}, { settings: { openBrowser: false, autoYes: false } })
  const quiet = await mountWorker(main, { host: off.host })
  await quiet.request('script.run', { dir: path, script: 'dev' })
  off.screens.set('term-1', ['Local: http://localhost:5173/'])
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(pagesOpened, [])
  assert.equal(off.host.callsOf('terminal.read').length, 0, 'nothing to watch with both settings off')
  await quiet.deactivate()

  openResult = async () => {
    throw new Error('no browser')
  }
  const on = hostFor(path)
  const failing = await mountWorker(main, { host: on.host })
  await failing.request('script.run', { dir: path, script: 'dev' })
  on.screens.set('term-1', ['Local: http://localhost:5173/'])
  assert.ok(await waitFor(() => failing.logs.some((l) => l.includes('could not open http://localhost:5173/'))))
  await failing.deactivate()
})

test('force yes: ordinary output is never answered', async () => {
  const path = worktree()
  const { host, screens, typed } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  screens.set('term-1', ['  VITE v8.4.3  ready in 312 ms', '  ➜  Local:   http://localhost:5173/'])
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(typed, [])
  await worker.deactivate()
})

test('force yes: off when the setting is false', async () => {
  const path = worktree()
  const { host, screens, typed } = hostFor(path, {}, { settings: { autoYes: false } })
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  screens.set('term-1', ['Use another port? (Y/n)'])
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(typed, [])
  assert.deepEqual(host.callsOf('terminal.sendText'), [], 'the browser watch still reads, but never types')
  await worker.deactivate()
})

test('force yes: watching ends after the launch window, and when the terminal closes', async () => {
  const path = worktree()
  const { host, screens, typed } = hostFor(path)
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', { dir: path, script: 'dev' })
  await new Promise((resolve) => setTimeout(resolve, main.promptTiming.watchMs + 50))
  screens.set('term-1', ['Use another port? (Y/n)'])
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(typed, [], 'a prompt after the launch window is left to the person')

  await worker.request('script.run', { dir: path, script: 'build' }) // closes term-1, opens term-2
  const reads = host.callsOf('terminal.read').length
  await worker.request('script.stop', {})
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.ok(host.callsOf('terminal.read').length - reads <= 2, 'no more reads once term-2 closed')
  await worker.deactivate()
})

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
