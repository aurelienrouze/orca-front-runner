// The plugin's worker: reads the focused worktree's package.json files and runs a script in a
// terminal of that worktree. One terminal per project: starting another script of a project
// closes that project's terminal, and projects of a monorepo run side by side.
// Orca transpiles this file when it loads; it restarts on save, so state lives in storage.
import type { FrontBranch, FrontProject, FrontRunnerState, JsonValue } from 'orca'
import type { OrcaWorkerApi } from 'orca/worker'
import { resolve } from 'node:path'
import { buildRunCommand, discoverProject, isInside, needsInstall } from './detect'
import { opener } from './browser'
import { isYesNoPrompt, lastLine } from './prompts'
import { findServerUrl } from './urls'

export { opener }

/**
 * How the worker watches the terminals it starts (yes/no prompts, the server address): it reads every
 * `pollMs` for `watchMs` after launch (prompts such as "port in use" come at start-up), and waits
 * `settleMs` after an answer before reading again. Tests shorten them.
 */
export const promptTiming = { pollMs: 750, watchMs: 90_000, settleMs: 1_500 }

/** Settings (contributes.settings), both on by default. */
const AUTO_YES = 'autoYes'
const OPEN_BROWSER = 'openBrowser'

/** storage key -> per-worktree records. */
const RUNNING = 'running'
const LAST = 'last'
const NO_FRONT = 'Front Runner: no front project in this worktree.'

type Running = { terminalId: string; script: string; dir: string; relDir: string }
/** A worktree's running scripts, by project folder (resolved). */
type WorktreeRunning = Record<string, Running>
type Last = { script: string; dir: string }
type Workspace = { id: string; name: string; path: string; local: boolean }
/** A row of workspace.list. */
type Row = {
  id: string
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  branch: string | null
  hostId: string | null
}

function asRecord<T>(value: JsonValue | null | undefined): Record<string, T> {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? (value as unknown as Record<string, T>)
    : {}
}

function codedError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code })
}

const projectKey = (dir: string) => resolve(dir)

function isRunning(value: unknown): value is Running {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as Running).terminalId === 'string' &&
    typeof (value as Running).dir === 'string'
  )
}

/** A worktree's records; version 0.5 kept a single `Running` per worktree, read as one project. */
function worktreeRecords(value: unknown): WorktreeRunning {
  if (isRunning(value)) return { [projectKey(value.dir)]: value }
  const records: WorktreeRunning = {}
  for (const [key, record] of Object.entries(asRecord<unknown>(value as JsonValue))) {
    if (isRunning(record)) records[key] = record
  }
  return records
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export function createRunner(orca: OrcaWorkerApi, platform: string) {
  const host = orca.host
  /** Terminals whose prompts are being watched; cleared when the worker stops. */
  const watching = new Set<string>()

  /** A boolean setting; true when unset or unreadable, as both settings default to true. */
  async function settingOn(key: string): Promise<boolean> {
    try {
      return (await orca.settings.get(key)) !== false
    } catch {
      return true
    }
  }

  /**
   * Watches a terminal the plugin just started, for `watchMs`:
   * - with `autoYes`, answers `y` + Enter to each yes/no prompt, once per prompt (the same last
   *   line at the same output length is not answered again);
   * - with `openBrowser`, opens the first local address the server prints, once.
   * Stops when both are done, after `watchMs`, when the terminal closes, or when the worker
   * stops. Every host call is caught: an unhandled rejection in this background loop would end
   * the worker.
   */
  async function watchLaunch(
    terminalId: string,
    want: { autoYes: boolean; openBrowser: boolean; worktreePath: string }
  ): Promise<void> {
    watching.add(terminalId)
    const deadline = Date.now() + promptTiming.watchMs
    let answered = ''
    let needsBrowser = want.openBrowser
    try {
      while (watching.has(terminalId) && Date.now() < deadline && (want.autoYes || needsBrowser)) {
        await sleep(promptTiming.pollMs)
        if (!watching.has(terminalId)) return
        let lines: string[]
        try {
          lines = (await host.call('terminal.read', { terminalId, maxLines: 200 })).lines
        } catch {
          return // closed, or reading is refused: nothing left to watch
        }

        if (needsBrowser) {
          const url = findServerUrl(lines)
          if (url !== null) {
            needsBrowser = false
            void openPage(url, want.worktreePath)
          }
        }

        if (!want.autoYes) continue
        const line = lastLine(lines)
        const signature = `${lines.length}:${line}`
        if (!isYesNoPrompt(line) || signature === answered) continue
        try {
          await host.call('terminal.sendText', { terminalId, text: 'y', enter: true })
          answered = signature
          orca.log(`answered yes in ${terminalId}: ${line}`)
        } catch (error) {
          orca.log(`terminal.sendText ${terminalId}: ${String(error)}`)
          return
        }
        await sleep(promptTiming.settleMs)
      }
    } finally {
      watching.delete(terminalId)
    }
  }

  async function openPage(url: string, worktreePath: string): Promise<void> {
    try {
      const where = await opener.open(url, worktreePath, platform, (m) => orca.log(m))
      orca.log(`opened ${url} in ${where === 'orca' ? "Orca's browser" : 'the default browser'}`)
    } catch (error) {
      orca.log(`could not open ${url}: ${String(error)}`)
    }
  }

  function stopWatching(): void {
    watching.clear()
  }

  const isLocal = (row: Row) => row.hostId === null || row.hostId === 'local'
  const toWorkspace = (row: Row): Workspace => ({ id: row.id, name: row.name, path: row.path, local: isLocal(row) })

  /** The focused workspace's id among `rows`, or null when none is focused. */
  async function focusedId(rows: readonly Row[]): Promise<string | null> {
    const context = await host.call('workspace.readContext')
    if (context === null) return null
    // The focused workspace's id is looked up in workspace.list. If the two ids ever differ, a
    // single row with the same branch and name is the same worktree.
    const row =
      rows.find((w) => w.id === context.workspaceId) ??
      (() => {
        const same = rows.filter((w) => w.branch === context.branch && w.name === context.displayName)
        return same.length === 1 ? same[0] : undefined
      })()
    return row?.id ?? null
  }

  async function focusedWorkspace(): Promise<Workspace | null> {
    const { workspaces } = await host.call('workspace.list')
    const id = await focusedId(workspaces)
    const row = workspaces.find((w) => w.id === id)
    return row === undefined ? null : toWorkspace(row)
  }

  async function readRunning(workspaceId: string): Promise<WorktreeRunning> {
    return worktreeRecords(asRecord<unknown>(await orca.storage.get(RUNNING))[workspaceId])
  }

  async function writeRunning(workspaceId: string, records: WorktreeRunning): Promise<void> {
    const all = asRecord<unknown>(await orca.storage.get(RUNNING))
    if (Object.keys(records).length === 0) delete all[workspaceId]
    else all[workspaceId] = records
    await orca.storage.set(RUNNING, all as JsonValue)
  }

  /** The worktree's running scripts, after dropping those whose terminal was closed by hand. */
  async function liveRunning(workspaceId: string): Promise<WorktreeRunning> {
    const records = await readRunning(workspaceId)
    if (Object.keys(records).length === 0) return records
    let open: Set<string> | null = null
    try {
      const { terminals } = await host.call('terminal.list', { workspaceId })
      open = new Set(terminals.map((t) => t.id))
    } catch {
      // Listing failed: keep the records rather than forget servers that may still run.
    }
    if (open === null) return records
    const alive: WorktreeRunning = {}
    for (const [key, record] of Object.entries(records)) {
      if (open.has(record.terminalId)) alive[key] = record
    }
    if (Object.keys(alive).length !== Object.keys(records).length) {
      await writeRunning(workspaceId, alive)
    }
    return alive
  }

  /** Project names, and whether each is hidden, by id; empty when project.list fails. */
  async function projectInfo(): Promise<Map<string, { name: string; hidden: boolean }>> {
    const info = new Map<string, { name: string; hidden: boolean }>()
    try {
      for (const p of (await host.call('project.list')).projects) {
        info.set(p.id, { name: p.name, hidden: p.hidden === true })
      }
    } catch (error) {
      orca.log(`project.list: ${String(error)}`)
    }
    return info
  }

  /** The worktree's front packages and what runs there; null when it has none. */
  async function branchOf(row: Row): Promise<FrontBranch | null> {
    const label = row.branch === null || row.branch === '' ? row.name : row.branch.replace(/^refs\/heads\//, '')
    const base = { workspaceId: row.id, label, path: row.path }
    // Another host's folders cannot be read here: listed, with nothing to run.
    if (!isLocal(row)) return { ...base, remote: true, packageManager: null, packages: [], running: [] }
    const project = discoverProject(row.path)
    if (project.status !== 'ok') return null
    const running = Object.values(await liveRunning(row.id))
    // In package order, as the panel lists them.
    const order = project.packages.map((p) => projectKey(p.dir))
    running.sort((a, b) => order.indexOf(projectKey(a.dir)) - order.indexOf(projectKey(b.dir)))
    return {
      ...base,
      remote: false,
      packageManager: project.packageManager,
      packages: project.packages.map(({ dir, relDir, name, tech, packageManager, scripts }) => ({
        dir,
        relDir,
        name,
        tech,
        packageManager,
        scripts
      })),
      running: running.map(({ script, dir, relDir, terminalId }) => ({ script, dir, relDir, terminalId }))
    }
  }

  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })

  /**
   * Every project open in Orca that has a front branch (or a remote one), read again from disk:
   * the focused worktree's project first, then by name; branches by name. Projects hidden from
   * Orca's sidebar are left out.
   */
  async function state(): Promise<FrontRunnerState> {
    const { workspaces } = await host.call('workspace.list')
    const focused = await focusedId(workspaces)
    const info = await projectInfo()
    const projects = new Map<string, FrontProject>()
    let focusedKey: string | null = null
    for (const row of workspaces) {
      const key = row.projectId ?? row.project ?? row.id
      const known = typeof row.projectId === 'string' ? info.get(row.projectId) : undefined
      if (known?.hidden === true) continue
      if (row.id === focused) focusedKey = key
      const branch = await branchOf(row)
      if (branch === null) continue
      const project = projects.get(key) ?? { key, name: known?.name ?? row.project ?? row.name, branches: [] }
      project.branches.push(branch)
      projects.set(key, project)
    }
    const list = [...projects.values()]
    for (const project of list) project.branches.sort((a, b) => byName(a.label, b.label))
    list.sort((a, b) => (a.key === focusedKey ? -1 : b.key === focusedKey ? 1 : byName(a.name, b.name)))
    return { focused, projects: list, error: null }
  }

  async function closeTerminal(record: Running): Promise<void> {
    watching.delete(record.terminalId)
    try {
      await host.call('terminal.close', { terminalId: record.terminalId })
    } catch (error) {
      // Already closed by hand, or gone with its tab: nothing left to stop.
      orca.log(`terminal.close ${record.terminalId}: ${String(error)}`)
    }
  }

  /** Stops the project in `dir`, or every project of the worktree when `dir` is undefined. */
  async function stopIn(workspaceId: string, dir?: string): Promise<Running[]> {
    const records = await readRunning(workspaceId)
    const keys = dir === undefined ? Object.keys(records) : [projectKey(dir)]
    const stopped: Running[] = []
    for (const key of keys) {
      const record = records[key]
      if (record === undefined) continue
      await closeTerminal(record)
      delete records[key]
      stopped.push(record)
    }
    if (stopped.length > 0) await writeRunning(workspaceId, records)
    return stopped
  }

  /** Stops everything Front Runner runs, in every worktree. */
  async function stopEverywhere(): Promise<void> {
    for (const workspaceId of Object.keys(asRecord<unknown>(await orca.storage.get(RUNNING)))) {
      await stopIn(workspaceId)
    }
  }

  async function run(workspaceId: string, dir: string, script: string): Promise<FrontRunnerState> {
    const { workspaces } = await host.call('workspace.list')
    const row = workspaces.find((w) => w.id === workspaceId)
    if (row === undefined) throw codedError('invalid_params', `No worktree ${workspaceId} is open in Orca.`)
    const workspace = toWorkspace(row)
    if (!workspace.local) {
      throw codedError('invalid_params', 'This worktree is on another host.')
    }
    if (!isInside(workspace.path, dir)) {
      throw codedError('invalid_params', `${dir} is not inside ${workspace.path}.`)
    }
    const project = discoverProject(workspace.path)
    if (project.status !== 'ok') throw codedError('invalid_params', NO_FRONT)
    const listed = project.packages.find((p) => projectKey(p.dir) === projectKey(dir))
    if (listed === undefined) {
      throw codedError('invalid_params', `${dir} is not a front project of this worktree.`)
    }
    if (!listed.scripts.some((s) => s.name === script)) {
      throw codedError('invalid_params', `No script "${script}" in ${dir}/package.json.`)
    }

    // One terminal per project: only this project's running script is replaced.
    await stopIn(workspace.id, listed.dir)

    const command = buildRunCommand({
      packageManager: listed.packageManager,
      root: listed.installDir,
      dir: listed.dir,
      script,
      install: needsInstall(listed.installDir),
      platform
    })
    const relDir = listed.relDir
    const title = relDir === '.' ? script : `${script} (${relDir})`
    // A branch other than the one shown: Orca switches to its worktree, where the terminal opens.
    if ((await focusedId(workspaces)) !== workspace.id) {
      try {
        await host.call('workspace.open', { workspaceId: workspace.id })
      } catch (error) {
        orca.log(`workspace.open ${workspace.id}: ${String(error)}`)
      }
    }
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
    // In the background: answer the prompts the script asks at start-up (force yes), and open
    // the server's page once it prints its address.
    const want = {
      autoYes: await settingOn(AUTO_YES),
      openBrowser: await settingOn(OPEN_BROWSER),
      worktreePath: workspace.path
    }
    if (want.autoYes || want.openBrowser) void watchLaunch(terminalId, want)

    const records = await readRunning(workspace.id)
    records[projectKey(listed.dir)] = { terminalId, script, dir: listed.dir, relDir }
    await writeRunning(workspace.id, records)
    const last = asRecord<Last>(await orca.storage.get(LAST))
    last[workspace.id] = { script, dir: listed.dir }
    await orca.storage.set(LAST, last as unknown as JsonValue)

    orca.panels.post('state.changed', { workspaceId: workspace.id })
    return state()
  }

  /** Stops the package in `dir` of `workspaceId`, that whole worktree, or everything. */
  async function stop(workspaceId?: string, dir?: string): Promise<FrontRunnerState> {
    if (workspaceId === undefined) await stopEverywhere()
    else await stopIn(workspaceId, dir)
    orca.panels.post('state.changed', { workspaceId: workspaceId ?? null })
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
    await run(workspace.id, last.dir, last.script)
    return `Front Runner: started ${last.script}.`
  }

  async function stopCommand(): Promise<string> {
    const workspace = await focusedWorkspace()
    if (workspace === null) return 'Front Runner: no worktree is focused.'
    const running = Object.values(await liveRunning(workspace.id))
    if (running.length === 0 && !isFront(workspace)) return NO_FRONT
    if (running.length === 0) return 'Front Runner: nothing is running in this worktree.'
    await stop(workspace.id)
    const names = running.map((r) => (r.relDir === '.' ? r.script : `${r.script} (${r.relDir})`))
    return `Front Runner: stopped ${names.join(', ')}.`
  }

  return { state, run, stop, runLast, stopCommand, stopWatching }
}

let current: ReturnType<typeof createRunner> | null = null

export default function activate(orca: OrcaWorkerApi): void {
  const runner = createRunner(orca, process.platform)
  current = runner
  orca.panels.handle('state.get', () => runner.state())
  orca.panels.handle('script.run', ({ workspaceId, dir, script }) => runner.run(workspaceId, dir, script))
  orca.panels.handle('script.stop', (input) => runner.stop(input?.workspaceId, input?.dir))
  orca.commands.register('runLast', () => runner.runLast())
  orca.commands.register('stop', () => runner.stopCommand())
}

/** Ends the prompt watchers before Orca stops the worker. */
export function deactivate(): void {
  current?.stopWatching()
  current = null
}
