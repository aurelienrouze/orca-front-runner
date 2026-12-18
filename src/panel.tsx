// The right-sidebar panel: the focused worktree's front projects, each a collapsible list of its
// package.json scripts; one press runs a script. Each project runs in its own terminal, so the
// projects of a monorepo run side by side. No build step: Orca compiles the JSX on load.
import {
  atom,
  Badge,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  on,
  plugin,
  read,
  Row,
  set,
  Spinner,
  Stack,
  Text,
  update,
  type FrontRunnerState,
  type PanelContext
} from 'orca'

type Package = FrontRunnerState['packages'][number]
type Running = FrontRunnerState['running'][number]
type Script = Package['scripts'][number]

/** What the worker last reported; null until it answers. */
const state = atom<FrontRunnerState | null>(null)
/** The failure of the last request, shown until the next one succeeds. */
const failure = atom<string | null>(null)
/** Sections the person opened or closed, by package folder; per worktree. */
const opened = atom<Record<string, boolean>>('opened', {}, { persist: 'workspace' })
/**
 * Projects from a stop press until the worker answers, by folder; `*` while every project
 * stops. Their running script turns red meanwhile.
 */
const stopping = atom<Record<string, true>>({})

async function ask(request: () => Promise<FrontRunnerState>): Promise<void> {
  try {
    set(state, await request())
    set(failure, null)
  } catch (error) {
    set(failure, error instanceof Error ? error.message : String(error))
  }
}

const refresh = () => ask(() => plugin.request('state.get'))

const ALL = '*'

/** Stops the project in `dir`, or every project when `dir` is undefined. */
async function stop(dir?: string): Promise<void> {
  const key = dir ?? ALL
  if (read(stopping)[key] !== undefined) return
  update(stopping, (all) => ({ ...all, [key]: true as const }))
  try {
    await ask(() => plugin.request('script.stop', dir === undefined ? {} : { dir }))
  } finally {
    update(stopping, (all) => {
      const { [key]: _done, ...rest } = all
      return rest
    })
  }
}

const run = (pkg: Package, script: string) =>
  ask(() => plugin.request('script.run', { dir: pkg.dir, script }))

const runningIn = (running: readonly Running[], pkg: Package) => running.find((r) => r.dir === pkg.dir)

const isStoppingDir = (all: Record<string, true>, dir: string) =>
  all[dir] !== undefined || all[ALL] !== undefined

const runningName = (r: Running) => (r.relDir === '.' ? r.script : `${r.script} (${r.relDir})`)

/** The package's scripts in file order, one row each. */
function scriptList(pkg: Package, running: Running | undefined, isStopping: boolean) {
  return (
    <Stack gap="xs">
      {pkg.scripts.map((script) => scriptRow(pkg, script, running, isStopping))}
    </Stack>
  )
}

/**
 * The script's name and command, then ▶ and ■ side by side, always shown. ▶ runs it (restarts
 * it when it runs) and is always green; ■ stops it and is disabled while it does not run. The
 * running script is green; it turns red while it stops.
 */
function scriptRow(pkg: Package, script: Script, running: Running | undefined, isStopping: boolean) {
  const isRunning = running !== undefined && running.script === script.name
  const tone = !isRunning ? undefined : isStopping ? 'danger' : 'success'
  // Button labels name the project outside the root: two projects often both have `dev`.
  const who = pkg.relDir === '.' ? script.name : `${script.name} (${pkg.relDir})`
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
      <Row gap="xs">
        <IconButton
          icon="play"
          tone={tone ?? 'success'}
          variant={isRunning ? 'outline' : 'ghost'}
          label={isRunning ? `Restart ${who}` : `Run ${who}`}
          // Not disabled while it stops, which would grey out the red: the press is ignored.
          onPress={() => (isRunning && isStopping ? undefined : run(pkg, script.name))}
        />
        <IconButton
          icon="stop"
          tone={tone}
          variant={isRunning ? 'outline' : 'ghost'}
          label={isRunning && isStopping ? `Stopping ${who}` : `Stop ${who}`}
          disabled={!isRunning}
          onPress={() => stop(pkg.dir)}
        />
      </Row>
    </Row>
  )
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('state.changed', () => void refresh()))
  // Another worktree focused, or a terminal closed by hand: list again.
  ctx.subscriptions.push(on('workspace.changed', () => void refresh()))
  void refresh()
}

/** `web (apps/web) · Vite`, plus the package manager when the projects do not share one. */
function sectionTitle(pkg: Package, withManager: boolean): string {
  const where = pkg.relDir === '.' ? `${pkg.name} (root)` : `${pkg.name} (${pkg.relDir})`
  return [where, pkg.tech, withManager ? pkg.packageManager : null].filter((part) => part !== null).join(' · ')
}

/** A plain function, not a component: Orca draws only its own catalog components. */
function section(
  pkg: Package,
  open: boolean,
  running: Running | undefined,
  withManager: boolean,
  isStopping: boolean
) {
  return (
    <Collapsible
      key={pkg.dir}
      title={sectionTitle(pkg, withManager)}
      open={open}
      onChange={(next) => update(opened, (all) => ({ ...all, [pkg.dir]: next }))}
    >
      {pkg.scripts.length === 0 ? (
        <Text muted>No scripts in package.json.</Text>
      ) : (
        scriptList(pkg, running, isStopping)
      )}
    </Collapsible>
  )
}

export default function Panel() {
  const current = read(state)
  const error = read(failure)
  const choices = read(opened)
  const stops = read(stopping)

  if (current === null) {
    return error === null ? (
      <Spinner label="Reading package.json" />
    ) : (
      <Callout tone="danger" title="Front Runner">
        {error}
      </Callout>
    )
  }
  if (current.workspace === null) {
    return <EmptyState icon="folder" title="No worktree focused" description="Open a worktree to see its scripts." />
  }

  const { packages, running } = current
  /** Open by default: projects that run a script, or the only one. */
  const openByDefault = (pkg: Package) => packages.length === 1 || runningIn(running, pkg) !== undefined
  const allStopping = stops[ALL] !== undefined

  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Front Runner</Heading>
        {current.packageManager === null || packages.length === 0 ? null : <Badge>{current.packageManager}</Badge>}
      </Row>

      {error === null ? null : (
        <Callout tone="danger" title="Could not run">
          {error}
        </Callout>
      )}
      {current.error === null ? null : <Callout tone="warning">{current.error}</Callout>}

      {current.empty === 'no-package-json' ? (
        <EmptyState icon="file" title="No package.json detected." />
      ) : current.empty === 'no-front' ? (
        <EmptyState icon="file" title="No front tech detected, so no scripts are shown." />
      ) : null}

      {running.length === 0 ? null : (
        <Row justify="between" align="center" gap="sm">
          <Row gap="xs" wrap>
            {running.map((r) => {
              const isStopping = isStoppingDir(stops, r.dir)
              return (
                <Badge key={r.dir} tone={isStopping ? 'danger' : 'success'}>
                  {isStopping ? 'Stopping: ' : 'Running: '}
                  {runningName(r)}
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

      {packages.length === 0 ? null : (
        <Stack gap="sm">
          {packages.map((pkg) =>
            section(
              pkg,
              choices[pkg.dir] ?? openByDefault(pkg),
              runningIn(running, pkg),
              current.packageManager === null,
              isStoppingDir(stops, pkg.dir)
            )
          )}
        </Stack>
      )}

      <Text muted size="xs" truncate>
        {current.workspace.path}
      </Text>
    </Stack>
  )
}
