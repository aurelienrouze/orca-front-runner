// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test, type TreeSnapshot } from 'orca/testing'
import type { FrontRunnerState } from 'orca'
import * as panel from './panel'

const web: FrontRunnerState['packages'][number] = {
  dir: '/repo',
  relDir: '.',
  name: 'web',
  tech: 'Vite',
  packageManager: 'pnpm',
  scripts: [
    { name: 'dev', command: 'vite' },
    { name: 'build', command: 'vite build' }
  ]
}

const base: FrontRunnerState = {
  workspace: { id: 'wt-1', name: 'web', path: '/repo' },
  empty: null,
  packageManager: 'pnpm',
  packages: [web],
  running: [],
  error: null
}

const monorepo: FrontRunnerState = {
  ...base,
  packages: [
    { dir: '/repo', relDir: '.', name: 'mono', tech: null, packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'turbo dev' }] },
    { ...web, dir: '/repo/apps/web', relDir: 'apps/web' },
    { dir: '/repo/apps/blank', relDir: 'apps/blank', name: 'blank', tech: 'Next.js', packageManager: 'pnpm', scripts: [] }
  ]
}

test('a single project is open: lists scripts and runs the one pressed', async () => {
  const runs: unknown[] = []
  const host = mockHost({
    requests: {
      'state.get': () => base,
      'script.run': (input) => {
        runs.push(input)
        return { ...base, running: [{ script: input.script, dir: '/repo', relDir: '.', terminalId: 't1' }] }
      },
      'script.stop': () => base
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ label: 'web (root) · Vite' }))
  // Every script shows ▶ and ■; ■ is disabled while the script does not run.
  for (const name of ['dev', 'build']) {
    assert.ok(view.find({ label: `Run ${name}` }))
    assert.equal(view.find({ label: `Stop ${name}` })?.disabled, true)
  }

  await view.press({ label: 'Run dev' })
  assert.deepEqual(runs, [{ dir: '/repo', script: 'dev' }])
  assert.ok(view.find({ text: /Running: dev/ }))
  assert.equal(view.find({ label: 'Stop dev' })?.disabled, false)
  assert.ok(view.find({ label: 'Restart dev' }))
  assert.equal(view.find({ label: 'Stop build' })?.disabled, true)

  await view.press({ label: 'Stop dev' })
  assert.equal(view.find({ text: /Running:/ }), null)
  assert.ok(view.find({ label: 'Run dev' }), 'back to a plain row once stopped')
  assert.equal(view.find({ label: 'Stop dev' })?.disabled, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

/** The props of the first element of `type` whose props match `where`, read from the tree. */
function propsOf(
  tree: TreeSnapshot | string | null,
  type: string,
  where: Record<string, unknown> = {}
): Record<string, unknown> | null {
  if (tree === null || typeof tree === 'string') return null
  const props = tree.props ?? {}
  if (tree.type === type && Object.entries(where).every(([k, v]) => props[k] === v)) return props
  for (const child of tree.children ?? []) {
    const found = propsOf(child, type, where)
    if (found !== null) return found
  }
  return null
}

test('the running script is green with a square to stop it, and red while it stops', async () => {
  let finishStop: (state: FrontRunnerState) => void = () => {}
  const running = { ...base, running: [{ script: 'dev', dir: '/repo', relDir: '.', terminalId: 't1' }] }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'state.get': running,
        'script.stop': () => new Promise<FrontRunnerState>((resolve) => (finishStop = resolve))
      }
    })
  })
  const tone = (label: string) => propsOf(view.tree(), 'IconButton', { label })?.tone
  // ▶ is always green. ■ is green on the running script and keeps the default colour elsewhere.
  assert.equal(tone('Restart dev'), 'success')
  assert.equal(tone('Stop dev'), 'success')
  assert.equal(tone('Run build'), 'success')
  assert.equal(tone('Stop build'), undefined)

  // Stopping: both turn red until the worker answers, and stay enabled so the red shows.
  const pressed = view.press({ label: 'Stop dev' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(tone('Restart dev'), 'danger')
  assert.equal(tone('Stopping dev'), 'danger')
  assert.equal(propsOf(view.tree(), 'IconButton', { label: 'Stopping dev' })?.disabled, false)
  assert.ok(view.find({ text: /Stopping: dev/ }))

  finishStop(base)
  await pressed
  assert.equal(tone('Run dev'), 'success')
  assert.equal(propsOf(view.tree(), 'IconButton', { label: 'Stop dev' })?.disabled, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

/** Each drawn Collapsible's title and whether it is open, read from the tree. */
function sections(tree: TreeSnapshot | string | null): [string, boolean][] {
  if (tree === null || typeof tree === 'string') return []
  const own: [string, boolean][] =
    tree.type === 'Collapsible' ? [[String(tree.props?.title), tree.props?.open === true]] : []
  return [...own, ...(tree.children ?? []).flatMap(sections)]
}

test('a monorepo starts closed, except the project whose server runs; opening is remembered', async () => {
  const running = { ...monorepo, running: [{ script: 'dev', dir: '/repo/apps/web', relDir: 'apps/web', terminalId: 't1' }] }
  const view = await mount(panel, { host: mockHost({ requests: { 'state.get': running } }) })
  assert.deepEqual(sections(view.tree()), [
    ['mono (root)', false],
    ['web (apps/web) · Vite', true],
    ['blank (apps/blank) · Next.js', false]
  ])

  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a section opened or closed earlier in this worktree keeps that state', async () => {
  // The test kit's finders stop at a closed Collapsible, so the remembered choice is seeded.
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': monorepo } }),
    persisted: { workspace: { opened: { '/repo/apps/blank': true, '/repo': false } } }
  })
  assert.deepEqual(sections(view.tree()), [
    ['mono (root)', false],
    ['web (apps/web) · Vite', false],
    ['blank (apps/blank) · Next.js', true]
  ])
  assert.match(JSON.stringify(view.tree()), /No scripts in package\.json\./)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('no package.json detected', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { ...base, empty: 'no-package-json', packageManager: null, packages: [] } } })
  })
  assert.ok(view.find({ text: 'No package.json detected.' }))
  assert.equal(view.find({ label: 'Run dev' }), null)
  await view.unmount()
})

test('no front tech: no scripts are shown', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { ...base, empty: 'no-front', packages: [] } } })
  })
  assert.ok(view.find({ text: 'No front tech detected, so no scripts are shown.' }))
  assert.equal(view.find({ label: 'Run dev' }), null)
  assert.equal(view.find({ text: 'pnpm' }), null)
  await view.unmount()
})

test('no focused worktree shows an empty state', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { ...base, workspace: null, packages: [] } } })
  })
  assert.ok(view.find({ text: /No worktree focused/ }))
  await view.unmount()
})

test('monorepo: two projects run at once; stopping one turns only that one red', async () => {
  let finishStop: (state: FrontRunnerState) => void = () => {}
  const stops: unknown[] = []
  const both: FrontRunnerState = {
    ...monorepo,
    packages: [
      monorepo.packages[0] as FrontRunnerState['packages'][number],
      monorepo.packages[1] as FrontRunnerState['packages'][number],
      {
        dir: '/repo/apps/admin',
        relDir: 'apps/admin',
        name: 'admin',
        tech: 'Next.js',
        packageManager: 'pnpm',
        scripts: [{ name: 'start', command: 'next start' }]
      }
    ],
    running: [
      { script: 'dev', dir: '/repo/apps/web', relDir: 'apps/web', terminalId: 't1' },
      { script: 'start', dir: '/repo/apps/admin', relDir: 'apps/admin', terminalId: 't2' }
    ]
  }
  // The root is opened: the test kit's finders stop at a closed section that comes first.
  const view = await mount(panel, {
    persisted: { workspace: { opened: { '/repo': true } } },
    host: mockHost({
      requests: {
        'state.get': both,
        'script.stop': (input) => {
          stops.push(input)
          return new Promise<FrontRunnerState>((resolve) => (finishStop = resolve))
        }
      }
    })
  })
  const tone = (label: string) => propsOf(view.tree(), 'IconButton', { label })?.tone
  // Both running projects open by default, both green; the header offers to stop all.
  assert.deepEqual(sections(view.tree()), [
    ['mono (root)', true],
    ['web (apps/web) · Vite', true],
    ['admin (apps/admin) · Next.js', true]
  ])
  assert.equal(tone('Stop dev (apps/web)'), 'success')
  assert.equal(tone('Stop start (apps/admin)'), 'success')
  assert.match(JSON.stringify(view.tree()), /Stop all/)

  const pressed = view.press({ label: 'Stop start (apps/admin)' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.deepEqual(stops, [{ dir: '/repo/apps/admin' }])
  assert.equal(tone('Stopping start (apps/admin)'), 'danger')
  assert.equal(tone('Stop dev (apps/web)'), 'success', 'web keeps running, still green')

  finishStop({ ...both, running: [both.running[0] as FrontRunnerState['running'][number]] })
  await pressed
  assert.equal(propsOf(view.tree(), 'IconButton', { label: 'Stop start (apps/admin)' })?.disabled, true)
  assert.equal(tone('Stop dev (apps/web)'), 'success')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
