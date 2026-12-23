// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test, type TreeSnapshot } from 'orca/testing'
import type { FrontBranch, FrontPackage, FrontProject, FrontRunnerState } from 'orca'
import * as panel from './panel'

const web: FrontPackage = {
  dir: '/shop',
  relDir: '.',
  name: 'web',
  tech: 'Vite',
  packageManager: 'pnpm',
  scripts: [
    { name: 'dev', command: 'vite' },
    { name: 'build', command: 'vite build' }
  ]
}

const branch = (workspaceId: string, label: string, packages: FrontPackage[], extra: Partial<FrontBranch> = {}): FrontBranch => ({
  workspaceId,
  label,
  path: packages[0]?.dir ?? `/${workspaceId}`,
  remote: false,
  packageManager: 'pnpm',
  packages,
  running: [],
  ...extra
})

const shop: FrontProject = {
  key: 'p-shop',
  name: 'shop',
  branches: [branch('shop-main', 'main', [web]), branch('shop-fix', 'fix/cart', [{ ...web, dir: '/shop-fix' }])]
}

/** A folder of independent apps, as TEST is. */
const test3: FrontProject = {
  key: 'p-test',
  name: 'TEST',
  branches: [
    branch('test', 'TEST', [
      { ...web, dir: '/test/angular-hello-world', relDir: 'angular-hello-world', name: 'angular-hello-world', tech: 'Angular' },
      { ...web, dir: '/test/react-hello-world', relDir: 'react-hello-world', name: 'react-hello-world', tech: 'Vite' },
      { ...web, dir: '/test/vue-hello-world', relDir: 'vue-hello-world', name: 'vue-hello-world', tech: 'Vue' }
    ])
  ]
}

const base: FrontRunnerState = { focused: 'shop-main', projects: [shop, test3], error: null }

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

/** Each drawn Collapsible's title and whether it is open, read from the tree, in order. */
function sections(tree: TreeSnapshot | string | null): [string, boolean][] {
  if (tree === null || typeof tree === 'string') return []
  const own: [string, boolean][] =
    tree.type === 'Collapsible' ? [[String(tree.props?.title), tree.props?.open === true]] : []
  return [...own, ...(tree.children ?? []).flatMap(sections)]
}

/** Opens the given sections, as the person did earlier: the test kit's finders stop at a closed one. */
const remembered = (keys: string[]) => ({ plugin: { opened: Object.fromEntries(keys.map((k) => [k, true])) } })

test('projects, then branches, then packages: the focused branch is open, the rest closed', async () => {
  const view = await mount(panel, { host: mockHost({ requests: { 'state.get': base } }) })
  assert.deepEqual(sections(view.tree()), [
    ['📁 shop', true],
    ['⎇ main · pnpm', true],
    ['web (root) · Vite', true],
    ['⎇ fix/cart · pnpm', false],
    ['web (root) · Vite', true],
    ['📁 TEST', false],
    ['⎇ TEST · pnpm', false],
    ['angular-hello-world (angular-hello-world) · Angular', false],
    ['react-hello-world (react-hello-world) · Vite', false],
    ['vue-hello-world (vue-hello-world) · Vue', false]
  ])
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.unmount()
})

test('runs the pressed script in its branch; ↻ and ■ replace ▶ while it runs', async () => {
  const runs: unknown[] = []
  const stops: unknown[] = []
  const host = mockHost({
    requests: {
      'state.get': () => base,
      'script.run': (input) => {
        runs.push(input)
        const main = shop.branches[0] as FrontBranch
        const running = { ...main, running: [{ script: input.script, dir: '/shop', relDir: '.', terminalId: 't1' }] }
        return { ...base, projects: [{ ...shop, branches: [running, shop.branches[1] as FrontBranch] }, test3] }
      },
      'script.stop': (input) => {
        stops.push(input)
        return base
      }
    }
  })
  const view = await mount(panel, { host })
  for (const name of ['dev', 'build']) {
    assert.ok(view.find({ label: `Run ${name} (shop · main)` }))
    assert.equal(view.find({ label: `Stop ${name} (shop · main)` }), null, 'no ■ while it does not run')
  }

  await view.press({ label: 'Run dev (shop · main)' })
  assert.deepEqual(runs, [{ workspaceId: 'shop-main', dir: '/shop', script: 'dev' }])
  assert.ok(view.find({ text: /Running: shop · main · dev/ }))
  // Running: ↻ then ■ take ▶'s place.
  assert.ok(view.find({ label: 'Stop dev (shop · main)' }))
  const buttons = view.findAll({ type: 'IconButton' }).map((b) => b.label)
  const restartAt = buttons.indexOf('Restart dev (shop · main)')
  assert.ok(restartAt >= 0, 'restart is shown')
  assert.equal(buttons[restartAt + 1], 'Stop dev (shop · main)', 'restart sits left of stop')
  await view.press({ label: 'Restart dev (shop · main)' })
  assert.deepEqual(runs.at(-1), { workspaceId: 'shop-main', dir: '/shop', script: 'dev' })
  assert.equal(view.find({ label: 'Run dev (shop · main)' }), null)
  assert.ok(view.find({ label: 'Run build (shop · main)' }), 'other scripts keep their ▶')

  await view.press({ label: 'Stop dev (shop · main)' })
  assert.deepEqual(stops, [{ workspaceId: 'shop-main', dir: '/shop' }])
  assert.equal(view.find({ text: /Running:/ }), null)
  assert.ok(view.find({ label: 'Run dev (shop · main)' }))
  assert.equal(view.find({ label: 'Stop dev (shop · main)' }), null)
  assert.equal(view.find({ label: 'Restart dev (shop · main)' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('the running script is green, and red while it stops', async () => {
  let finishStop: (state: FrontRunnerState) => void = () => {}
  const main = { ...(shop.branches[0] as FrontBranch), running: [{ script: 'dev', dir: '/shop', relDir: '.', terminalId: 't1' }] }
  const running: FrontRunnerState = { ...base, projects: [{ ...shop, branches: [main] }] }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'state.get': running,
        'script.stop': () => new Promise<FrontRunnerState>((resolve) => (finishStop = resolve))
      }
    })
  })
  const tone = (label: string) => propsOf(view.tree(), 'IconButton', { label })?.tone
  assert.equal(tone('Stop dev (shop · main)'), 'success')
  assert.equal(tone('Restart dev (shop · main)'), 'success')
  assert.equal(tone('Run build (shop · main)'), 'success')

  const pressed = view.press({ label: 'Stop dev (shop · main)' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(tone('Stopping dev (shop · main)'), 'danger')
  assert.equal(tone('Restart dev (shop · main)'), 'danger')
  assert.equal(propsOf(view.tree(), 'IconButton', { label: 'Run dev (shop · main)' }), null)
  assert.ok(view.find({ text: /Stopping: shop · main · dev/ }))

  finishStop(base)
  await pressed
  assert.equal(tone('Run dev (shop · main)'), 'success')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a branch that runs a script opens by default, says so, and the header stops everything', async () => {
  const stops: unknown[] = []
  const running = { script: 'start', dir: '/test/vue-hello-world', relDir: 'vue-hello-world', terminalId: 't2' }
  const testBranch = { ...(test3.branches[0] as FrontBranch), running: [running] }
  const state: FrontRunnerState = { ...base, projects: [shop, { ...test3, branches: [testBranch] }] }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'state.get': state,
        'script.stop': (input) => {
          stops.push(input)
          return base
        }
      }
    })
  })
  assert.deepEqual(sections(view.tree()).slice(5), [
    ['📁 TEST', true],
    ['⎇ TEST · pnpm', true],
    ['angular-hello-world (angular-hello-world) · Angular', false],
    ['react-hello-world (react-hello-world) · Vite', false],
    ['vue-hello-world (vue-hello-world) · Vue', true]
  ])
  assert.equal(propsOf(view.tree(), 'Collapsible', { title: '⎇ TEST · pnpm' })?.description, 'Running: start (vue-hello-world)')
  assert.ok(view.find({ text: /Running: TEST · TEST · start \(vue-hello-world\)/ }))

  await view.press({ text: 'Stop' })
  assert.deepEqual(stops, [{}])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('sections opened or closed earlier keep that state', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': base } }),
    persisted: { plugin: { opened: { 'project:p-shop': false, 'project:p-test': true, 'branch:test': true } } }
  })
  assert.deepEqual(
    sections(view.tree()).filter(([title]) => ['📁 shop', '📁 TEST', '⎇ TEST · pnpm'].includes(title)),
    [
      ['📁 shop', false],
      ['📁 TEST', true],
      ['⎇ TEST · pnpm', true]
    ]
  )
  await view.unmount()
})

test('search by project name keeps the whole project, open', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': base } }),
    persisted: remembered([])
  })
  await view.type({ label: 'Search projects' }, 'test')
  assert.deepEqual(sections(view.tree()), [
    ['📁 TEST', true],
    ['⎇ TEST · pnpm', true],
    ['angular-hello-world (angular-hello-world) · Angular', true],
    ['react-hello-world (react-hello-world) · Vite', true],
    ['vue-hello-world (vue-hello-world) · Vue', true]
  ])
  await view.unmount()
})

test('search by package name keeps only the packages that match', async () => {
  const view = await mount(panel, { host: mockHost({ requests: { 'state.get': base } }) })
  await view.type({ label: 'Search projects' }, 'React')
  assert.deepEqual(sections(view.tree()), [
    ['📁 TEST', true],
    ['⎇ TEST · pnpm', true],
    ['react-hello-world (react-hello-world) · Vite', true]
  ])
  assert.ok(view.find({ label: 'Run dev (TEST · TEST · react-hello-world)' }))

  await view.type({ label: 'Search projects' }, 'nothing', { replace: true })
  assert.deepEqual(sections(view.tree()), [])
  assert.ok(view.find({ text: 'No project matches "nothing".' }))

  // Cleared: back to the remembered or default state.
  await view.type({ label: 'Search projects' }, '', { replace: true })
  assert.equal(sections(view.tree())[0]?.[0], '📁 shop')
  assert.equal(sections(view.tree())[5]?.[1], false, 'TEST is closed again')
  await view.unmount()
})

test('search matches project and package names, never branches', () => {
  assert.deepEqual(panel.search(base.projects, 'fix').map((p) => p.name), [])
  assert.deepEqual(panel.search(base.projects, 'SHOP').map((p) => p.name), ['shop'])
  assert.deepEqual(panel.search(base.projects, 'web').map((p) => p.name), ['shop'])
  assert.deepEqual(panel.search(base.projects, '  ').length, 2)
})

test('a remote worktree is listed with a message', async () => {
  const remote: FrontProject = {
    key: 'p-far',
    name: 'far',
    branches: [branch('far-main', 'main', [], { remote: true, packageManager: null, path: '/far' })]
  }
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { ...base, focused: 'far-main', projects: [remote] } } })
  })
  assert.deepEqual(sections(view.tree()), [
    ['📁 far', true],
    ['⎇ main', true]
  ])
  assert.ok(view.find({ text: 'Remote worktree, not supported.' }))
  await view.unmount()
})

test('no front project open in Orca', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { focused: null, projects: [], error: null } } })
  })
  assert.ok(view.find({ text: 'No front project open in Orca.' }))
  assert.equal(view.find({ label: 'Search projects' }), null)
  await view.unmount()
})

test('a package without scripts says so', async () => {
  const blank: FrontProject = {
    key: 'p-blank',
    name: 'blank',
    branches: [branch('blank', 'main', [{ ...web, dir: '/blank', name: 'blank', scripts: [] }])]
  }
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { ...base, focused: 'blank', projects: [blank] } } })
  })
  assert.ok(view.find({ text: 'No scripts in package.json.' }))
  await view.unmount()
})
