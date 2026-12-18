// The plugin's worker: reads the focused worktree's package.json files and runs a script in a
// terminal of that worktree. One server per worktree: starting another closes the first.
// Orca transpiles this file when it loads; it restarts on save, so state lives in storage.
import type { FrontRunnerState, JsonValue } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { resolve } from 'node:path'
import { buildRunCommand, discoverProject, isInside, needsInstall } from './detect'

/** storage key -> per-worktree record. */
const RUNNING = 'running'
const LAST = 'last'
const NO_FRONT = 'Front Runner: no front project in this worktree.'

type Running = { terminalId: string; script: string; dir: string; relDir: string }
type Last = { script: string; dir: string }
type Workspace = { id: string; name: string; path: string; local: boolean }

function asRecord<T>(value: JsonValue | null): Record<string, T> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as unknown as Record<string, T>)
    : {}
}

function codedError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

export function createRunner(orca: OrcaWorkerApi, platform: string) {
  const host = orca.host

  async function focusedWorkspace(): Promise<Workspace | null> {
    const context = await host.call('workspace.readContext')
    if (context === null) return null
    const { workspaces } = await host.call('workspace.list')
    // The focused workspace's id is looked up in workspace.list for its path. If the two ids
    // ever differ, a single row with the same branch and name is the same worktree.
    const row =
      workspaces.find((w) => w.id === context.workspaceId) ??
      (() => {
        const same = workspaces.filter(
          (w) => w.branch === context.branch && w.name === context.displayName
        )
        return same.length === 1 ? same[0] : undefined
      })()
    if (row === undefined) return null
    const local = row.hostId === null || row.hostId === 'local'
    return { id: row.id, name: row.name, path: row.path, local }
  }

  async function runningRecords(): Promise<Record<string, Running>> {
    return asRecord<Running>(await orca.storage.get(RUNNING))
  }

  /** The worktree's server, after dropping it if its terminal was closed by hand. */
  async function liveRunning(workspaceId: string): Promise<Running | null> {
    const records = await runningRecords()
    const record = records[workspaceId]
    if (record === undefined) return null
    let alive = true
    try {
      const { terminals } = await host.call('terminal.list', { workspaceId })
      alive = terminals.some((t) => t.id === record.terminalId)
    } catch {
      // Listing failed: keep the record rather than forget a server that may still run.
    }
    if (alive) return record
    delete records[workspaceId]
    await orca.storage.set(RUNNING, records as unknown as JsonValue)
    return null
  }

  async function state(): Promise<FrontRunnerState> {
    const empty: FrontRunnerState = {
      workspace: null,
      empty: null,
      packageManager: null,
      packages: [],
      running: null,
      error: null
    }
    const workspace = await focusedWorkspace()
    if (workspace === null) return empty
    const base = { ...empty, workspace: { id: workspace.id, name: workspace.name, path: workspace.path } }
    if (!workspace.local) {
      return { ...base, error: 'This worktree is on another host; Front Runner reads local folders only.' }
    }
    const project = discoverProject(workspace.path)
    const running = await liveRunning(workspace.id)
    return {
      ...base,
      empty: project.status === 'ok' ? null : project.status,
      packageManager: project.packageManager,
      packages: project.packages,
      running:
        running === null
          ? null
          : { script: running.script, relDir: running.relDir, terminalId: running.terminalId }
    }
  }

  async function stopIn(workspaceId: string): Promise<void> {
    const records = await runningRecords()
    const record = records[workspaceId]
    if (record === undefined) return
    try {
      await host.call('terminal.close', { terminalId: record.terminalId })
    } catch (error) {
      // Already closed by hand, or gone with its tab: nothing left to stop.
      orca.log(`terminal.close ${record.terminalId}: ${String(error)}`)
    }
    delete records[workspaceId]
    await orca.storage.set(RUNNING, records as unknown as JsonValue)
  }

  async function run(dir: string, script: string): Promise<FrontRunnerState> {
    const workspace = await focusedWorkspace()
    if (workspace === null) throw codedError('invalid_params', 'No worktree is focused.')
    if (!workspace.local) {
      throw codedError('invalid_params', 'This worktree is on another host.')
    }
    if (!isInside(workspace.path, dir)) {
      throw codedError('invalid_params', `${dir} is not inside ${workspace.path}.`)
    }
    const project = discoverProject(workspace.path)
    if (project.status !== 'ok' || project.packageManager === null) {
      throw codedError('invalid_params', NO_FRONT)
    }
    const listed = project.packages.find((p) => resolve(p.dir) === resolve(dir))
    if (listed === undefined) {
      throw codedError('invalid_params', `${dir} is not a front project of this worktree.`)
    }
    if (!listed.scripts.some((s) => s.name === script)) {
      throw codedError('invalid_params', `No script "${script}" in ${dir}/package.json.`)
    }

    await stopIn(workspace.id)

    const command = buildRunCommand({
      packageManager: project.packageManager,
      root: workspace.path,
      dir,
      script,
      install: needsInstall(workspace.path),
      platform
    })
    const relDir = listed.relDir
    const title = relDir === '.' ? script : `${script} (${relDir})`
    const { terminalId } = await host.call('terminal.create', {
      workspaceId: workspace.id,
      title,
      command
    })
    try {
      await host.call('terminal.focus', { terminalId })
    } catch (error) {
      orca.log(`terminal.focus ${terminalId}: ${String(error)}`)
    }

    const records = await runningRecords()
    records[workspace.id] = { terminalId, script, dir, relDir }
    await orca.storage.set(RUNNING, records as unknown as JsonValue)
    const last = asRecord<Last>(await orca.storage.get(LAST))
    last[workspace.id] = { script, dir }
    await orca.storage.set(LAST, last as unknown as JsonValue)

    orca.panels.post('state.changed', { workspaceId: workspace.id })
    return state()
  }

  async function stop(): Promise<FrontRunnerState> {
    const workspace = await focusedWorkspace()
    if (workspace !== null) {
      await stopIn(workspace.id)
      orca.panels.post('state.changed', { workspaceId: workspace.id })
    }
    return state()
  }

  /** Whether the focused local worktree has front packages; the palette commands need one. */
  function isFront(workspace: Workspace): boolean {
    return workspace.local && discoverProject(workspace.path).status === 'ok'
  }

  async function runLast(): Promise<string> {
    const workspace = await focusedWorkspace()
    if (workspace === null) return 'Front Runner: no worktree is focused.'
    if (!isFront(workspace)) return NO_FRONT
    const last = asRecord<Last>(await orca.storage.get(LAST))[workspace.id]
    if (last === undefined) {
      return 'Front Runner: pick a script in the Front Runner panel first.'
    }
    await run(last.dir, last.script)
    return `Front Runner: started ${last.script}.`
  }

  async function stopCommand(): Promise<string> {
    const workspace = await focusedWorkspace()
    if (workspace === null) return 'Front Runner: no worktree is focused.'
    const running = await liveRunning(workspace.id)
    if (running === null && !isFront(workspace)) return NO_FRONT
    if (running === null) return 'Front Runner: nothing is running in this worktree.'
    await stop()
    return `Front Runner: stopped ${running.script}.`
  }

  return { state, run, stop, runLast, stopCommand }
}

export default function activate(orca: OrcaWorkerApi): void {
  const runner = createRunner(orca, process.platform)
  orca.panels.handle('state.get', () => runner.state())
  orca.panels.handle('script.run', ({ dir, script }) => runner.run(dir, script))
  orca.panels.handle('script.stop', () => runner.stop())
  orca.commands.register('runLast', () => runner.runLast())
  orca.commands.register('stop', () => runner.stopCommand())
}
