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
  running: null,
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
        return { ...base, running: { script: input.script, relDir: '.', terminalId: 't1' } }
      },
      'script.stop': () => base
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ label: 'web (root) · Vite' }))
  assert.ok(view.find({ label: 'dev' }))
  assert.ok(view.find({ label: 'build' }))

  await view.press({ label: 'dev' })
  assert.deepEqual(runs, [{ dir: '/repo', script: 'dev' }])
  assert.ok(view.find({ text: /Running: dev/ }))

  await view.press({ text: 'Stop' })
  assert.equal(view.find({ text: /Running:/ }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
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
  const running = { ...monorepo, running: { script: 'dev', relDir: 'apps/web', terminalId: 't1' } }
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
  assert.equal(view.find({ label: 'dev' }), null)
  await view.unmount()
})

test('no front tech: no scripts are shown', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { ...base, empty: 'no-front', packages: [] } } })
  })
  assert.ok(view.find({ text: 'No front tech detected, so no scripts are shown.' }))
  assert.equal(view.find({ label: 'dev' }), null)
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
