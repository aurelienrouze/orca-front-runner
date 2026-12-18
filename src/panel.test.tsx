// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import type { FrontRunnerState } from 'orca'
import * as panel from './panel'

const base: FrontRunnerState = {
  workspace: { id: 'wt-1', name: 'web', path: '/repo' },
  packageManager: 'pnpm',
  packages: [
    {
      dir: '/repo',
      relDir: '.',
      name: 'web',
      scripts: [
        { name: 'dev', command: 'vite' },
        { name: 'build', command: 'vite build' }
      ]
    }
  ],
  running: null,
  error: null
}

test('lists scripts and runs the one pressed', async () => {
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

test('a monorepo shows a package picker', async () => {
  const state: FrontRunnerState = {
    ...base,
    packages: [
      ...base.packages,
      { dir: '/repo/apps/admin', relDir: 'apps/admin', name: 'admin', scripts: [{ name: 'start', command: 'next start' }] }
    ]
  }
  const view = await mount(panel, { host: mockHost({ requests: { 'state.get': state } }) })
  await view.select({ label: 'Package' }, '/repo/apps/admin')
  assert.ok(view.find({ label: 'start' }))
  assert.equal(view.find({ label: 'build' }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('no focused worktree shows an empty state', async () => {
  const view = await mount(panel, {
    host: mockHost({ requests: { 'state.get': { ...base, workspace: null, packages: [] } } })
  })
  assert.ok(view.find({ text: /No worktree focused/ }))
  await view.unmount()
})
