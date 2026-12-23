// The right-sidebar panel: every project open in Orca with front packages, then each of its
// branches (worktrees), then each front package of that branch, a collapsible list of its
// package.json scripts; one press runs a script in that branch's worktree. A search field keeps
// the projects whose name, or one of whose packages' names, holds what is typed.
// No build step: Orca compiles the JSX on load.
import {
  atom,
  Badge,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  on,
  plugin,
  read,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  update,
  type FrontBranch,
  type FrontPackage,
  type FrontProject,
  type FrontRunnerState,
  type FrontRunning,
  type PanelContext,
  type ReadonlyAtom
} from 'orca'

type Script = FrontPackage['scripts'][number]

/** What the worker last reported; null until it answers. */
const state = atom<FrontRunnerState | null>(null)
/** The failure of the last request, shown until the next one succeeds. */
const failure = atom<string | null>(null)
/** Sections the person opened or closed, by `sectionKey`; kept across worktrees and runs. */
const opened = atom<Record<string, boolean>>('opened', {}, { persist: 'plugin' })
/** What is typed in the search field. */
const query = atom('')
/** Sections opened or closed during the current search; results start open. */
const searchOpened = atom<Record<string, boolean>>({})
/**
 * Stops from a press until the worker answers, by `stopKey`; `*` while everything stops. The
 * running scripts concerned turn red meanwhile.
 */
const stopping = atom<Record<string, true>>({})

const ALL = '*'

/** Collapsible titles are text only: a symbol tells projects from branches. */
const PROJECT_ICON = '📁'
const BRANCH_ICON = '⎇'

const sectionKey = {
  project: (p: FrontProject) => `project:${p.key}`,
  branch: (b: FrontBranch) => `branch:${b.workspaceId}`,
  pkg: (b: FrontBranch, pkg: FrontPackage) => `package:${b.workspaceId}:${pkg.dir}`
}

const stopKey = (workspaceId?: string, dir?: string) =>
  workspaceId === undefined ? ALL : dir === undefined ? workspaceId : `${workspaceId}\n${dir}`

async function ask(request: () => Promise<FrontRunnerState>): Promise<void> {
  try {
    set(state, await request())
    set(failure, null)
  } catch (error) {
    set(failure, error instanceof Error ? error.message : String(error))
  }
}

const refresh = () => ask(() => plugin.request('state.get'))

/** Stops the package in `dir` of `workspaceId`, or everything when both are left out. */
async function stop(workspaceId?: string, dir?: string): Promise<void> {
  const key = stopKey(workspaceId, dir)
  if (read(stopping)[key] !== undefined) return
  update(stopping, (all) => ({ ...all, [key]: true as const }))
  try {
    const input = workspaceId === undefined ? {} : dir === undefined ? { workspaceId } : { workspaceId, dir }
    await ask(() => plugin.request('script.stop', input))
  } finally {
    update(stopping, (all) => {
      const { [key]: _done, ...rest } = all
      return rest
    })
  }
}

const run = (branch: FrontBranch, pkg: FrontPackage, script: string) =>
  ask(() => plugin.request('script.run', { workspaceId: branch.workspaceId, dir: pkg.dir, script }))

const runningIn = (branch: FrontBranch, pkg: FrontPackage) => branch.running.find((r) => r.dir === pkg.dir)

const isStoppingIn = (all: Record<string, true>, workspaceId: string, dir: string) =>
  all[stopKey(workspaceId, dir)] !== undefined || all[workspaceId] !== undefined || all[ALL] !== undefined

const runningName = (r: FrontRunning) => (r.relDir === '.' ? r.script : `${r.script} (${r.relDir})`)

/**
 * The projects whose name holds `text`, whole; else, in each project, the packages whose name
 * holds it, in the branches that have one. Case is ignored; empty text keeps everything.
 */
export function search(projects: readonly FrontProject[], text: string): FrontProject[] {
  const needle = text.trim().toLowerCase()
  if (needle === '') return [...projects]
  const holds = (name: string) => name.toLowerCase().includes(needle)
  return projects.flatMap((project) => {
    if (holds(project.name)) return [project]
    const branches = project.branches.flatMap((branch) => {
      const packages = branch.packages.filter((pkg) => holds(pkg.name))
      return packages.length === 0 ? [] : [{ ...branch, packages }]
    })
    return branches.length === 0 ? [] : [{ ...project, branches }]
  })
}

/**
 * The script's name and command, then ▶ (green), which runs it. Once it runs, ↻ (restart) and ■
 * (stop) take ▶'s place. The running script and its buttons are green; red while it stops.
 */
function scriptRow(
  project: FrontProject,
  branch: FrontBranch,
  pkg: FrontPackage,
  script: Script,
  running: FrontRunning | undefined,
  isStopping: boolean
) {
  const isRunning = running !== undefined && running.script === script.name
  const tone = !isRunning ? undefined : isStopping ? 'danger' : 'success'
  // Button labels name the project, branch and package: many of them have a `dev`.
  const where = [project.name, branch.label, pkg.relDir === '.' ? null : pkg.relDir].filter((p) => p !== null)
  const who = `${script.name} (${where.join(' · ')})`
  return (
    <Row key={script.name} justify="between" align="center" gap="sm">
      <Stack gap="none">
        <Text tone={tone} weight={isRunning ? 'semibold' : 'medium'} truncate>
          {script.name}
        </Text>
        <Text muted size="xs" truncate>
          {script.command}
        </Text>
      </Stack>
      {isRunning ? (
        // Not disabled while it stops, which would grey out the red: presses are ignored.
        <Row gap="xs">
          <IconButton
            icon="refresh"
            tone={tone}
            variant="outline"
            label={`Restart ${who}`}
            onPress={() => (isStopping ? undefined : run(branch, pkg, script.name))}
          />
          <IconButton
            icon="stop"
            tone={tone}
            variant="outline"
            label={isStopping ? `Stopping ${who}` : `Stop ${who}`}
            onPress={() => (isStopping ? undefined : stop(branch.workspaceId, pkg.dir))}
          />
        </Row>
      ) : (
        <IconButton
          icon="play"
          tone="success"
          variant="ghost"
          label={`Run ${who}`}
          onPress={() => run(branch, pkg, script.name)}
        />
      )}
    </Row>
  )
}

/** `web (apps/web) · Vite`, plus the package manager when the branch's packages do not share one. */
function packageTitle(pkg: FrontPackage, withManager: boolean): string {
  const where = pkg.relDir === '.' ? `${pkg.name} (root)` : `${pkg.name} (${pkg.relDir})`
  return [where, pkg.tech, withManager ? pkg.packageManager : null].filter((part) => part !== null).join(' · ')
}

/** Whether a section is open: the person's choice, else `byDefault`; during a search, open. */
type IsOpen = (key: string, byDefault: boolean) => boolean
type Toggle = (key: string) => (open: boolean) => void

/** Plain functions, not components: Orca draws only its own catalog components. */
function packageSection(
  project: FrontProject,
  branch: FrontBranch,
  pkg: FrontPackage,
  isOpen: IsOpen,
  toggle: Toggle,
  stops: Record<string, true>
) {
  const running = runningIn(branch, pkg)
  const isStopping = isStoppingIn(stops, branch.workspaceId, pkg.dir)
  const key = sectionKey.pkg(branch, pkg)
  return (
    <Collapsible
      key={key}
      title={packageTitle(pkg, branch.packageManager === null)}
      open={isOpen(key, branch.packages.length === 1 || running !== undefined)}
      onChange={toggle(key)}
    >
      {pkg.scripts.length === 0 ? (
        <Text muted>No scripts in package.json.</Text>
      ) : (
        <Stack gap="xs">
          {pkg.scripts.map((script) => scriptRow(project, branch, pkg, script, running, isStopping))}
        </Stack>
      )}
    </Collapsible>
  )
}

function branchSection(
  project: FrontProject,
  branch: FrontBranch,
  focused: string | null,
  isOpen: IsOpen,
  toggle: Toggle,
  stops: Record<string, true>
) {
  const key = sectionKey.branch(branch)
  const running = branch.running.length === 0 ? undefined : `Running: ${branch.running.map(runningName).join(', ')}`
  return (
    <Collapsible
      key={key}
      title={`${BRANCH_ICON} ${[branch.label, branch.packageManager].filter((p) => p !== null).join(' · ')}`}
      description={running}
      open={isOpen(key, branch.workspaceId === focused || branch.running.length > 0)}
      onChange={toggle(key)}
    >
      {branch.remote ? (
        <Text muted>Remote worktree, not supported.</Text>
      ) : (
        <Stack gap="sm">
          {branch.packages.map((pkg) => packageSection(project, branch, pkg, isOpen, toggle, stops))}
        </Stack>
      )}
    </Collapsible>
  )
}

function projectSection(
  project: FrontProject,
  focused: string | null,
  isOpen: IsOpen,
  toggle: Toggle,
  stops: Record<string, true>
) {
  const key = sectionKey.project(project)
  const byDefault = project.branches.some((b) => b.workspaceId === focused || b.running.length > 0)
  return (
    <Collapsible key={key} title={`${PROJECT_ICON} ${project.name}`} open={isOpen(key, byDefault)} onChange={toggle(key)}>
      <Stack gap="sm">
        {project.branches.map((branch) => branchSection(project, branch, focused, isOpen, toggle, stops))}
      </Stack>
    </Collapsible>
  )
}

/** Whether the panel was visible at the last render: it lists again each time it is shown. */
let visible: ReadonlyAtom<boolean> | null = null
let wasVisible = false

export function setup(ctx: PanelContext): void {
  visible = ctx.visible
  wasVisible = read(ctx.visible)
  ctx.subscriptions.push(plugin.on('state.changed', () => void refresh()))
  // Another worktree focused, a worktree added or removed, or a terminal closed by hand.
  ctx.subscriptions.push(on('workspace.changed', () => void refresh()))
  ctx.subscriptions.push(on('workspace.created', () => void refresh()))
  ctx.subscriptions.push(on('workspace.removed', () => void refresh()))
  void refresh()
}

export default function Panel() {
  if (visible !== null) {
    const now = read(visible)
    // Set while rendering is refused, so the request starts once this render is done.
    if (now && !wasVisible) queueMicrotask(() => void refresh())
    wasVisible = now
  }
  const current = read(state)
  const error = read(failure)
  const choices = read(opened)
  const text = read(query)
  const searchChoices = read(searchOpened)
  const stops = read(stopping)

  if (current === null) {
    return error === null ? (
      <Spinner label="Reading package.json files" />
    ) : (
      <Callout tone="danger" title="Front Runner">
        {error}
      </Callout>
    )
  }

  const searching = text.trim() !== ''
  const isOpen: IsOpen = (key, byDefault) =>
    searching ? (searchChoices[key] ?? true) : (choices[key] ?? byDefault)
  const toggle: Toggle = (key) => (next) =>
    update(searching ? searchOpened : opened, (all) => ({ ...all, [key]: next }))

  const shown = search(current.projects, text)
  const running = current.projects.flatMap((project) =>
    project.branches.flatMap((branch) => branch.running.map((r) => ({ project, branch, r })))
  )
  const allStopping = stops[ALL] !== undefined

  return (
    <Stack gap="md">
      <Heading>Front Runner</Heading>

      {error === null ? null : (
        <Callout tone="danger" title="Could not run">
          {error}
        </Callout>
      )}
      {current.error === null ? null : <Callout tone="warning">{current.error}</Callout>}

      {running.length === 0 ? null : (
        <Row justify="between" align="center" gap="sm">
          <Row gap="xs" wrap>
            {running.map(({ project, branch, r }) => {
              const isStopping = isStoppingIn(stops, branch.workspaceId, r.dir)
              return (
                <Badge key={`${branch.workspaceId}:${r.dir}`} tone={isStopping ? 'danger' : 'success'}>
                  {isStopping ? 'Stopping: ' : 'Running: '}
                  {`${project.name} · ${branch.label} · ${runningName(r)}`}
                </Badge>
              )
            })}
          </Row>
          <Button
            tone={allStopping ? 'danger' : 'success'}
            variant="outline"
            size="sm"
            icon="stop"
            onPress={() => stop()}
          >
            {allStopping ? 'Stopping…' : running.length > 1 ? 'Stop all' : 'Stop'}
          </Button>
        </Row>
      )}

      {current.projects.length === 0 ? (
        <EmptyState icon="folder" title="No front project open in Orca." />
      ) : (
        <Stack gap="sm">
          <Input
            type="search"
            label="Search projects"
            labelHidden
            placeholder="Search a project"
            value={text}
            onChange={(next) => {
              set(query, next)
              set(searchOpened, {})
            }}
          />
          {shown.length === 0 ? (
            <Text muted>{`No project matches "${text.trim()}".`}</Text>
          ) : (
            shown.map((project) => projectSection(project, current.focused, isOpen, toggle, stops))
          )}
        </Stack>
      )}
    </Stack>
  )
}
