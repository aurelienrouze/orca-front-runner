// The right-sidebar panel: the focused worktree's front projects, each a collapsible list of its
// package.json scripts; one press runs a script. No build step: Orca compiles the JSX on load.
import {
  atom,
  Badge,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Heading,
  List,
  ListItem,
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

/** What the worker last reported; null until it answers. */
const state = atom<FrontRunnerState | null>(null)
/** The failure of the last request, shown until the next one succeeds. */
const failure = atom<string | null>(null)
/** Sections the person opened or closed, by package folder; per worktree. */
const opened = atom<Record<string, boolean>>('opened', {}, { persist: 'workspace' })

async function ask(request: () => Promise<FrontRunnerState>): Promise<void> {
  try {
    set(state, await request())
    set(failure, null)
  } catch (error) {
    set(failure, error instanceof Error ? error.message : String(error))
  }
}

const refresh = () => ask(() => plugin.request('state.get'))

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
function section(pkg: Package, open: boolean, running: FrontRunnerState['running'], withManager: boolean) {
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
        <List label={`Scripts of ${pkg.name}`}>
          {pkg.scripts.map((script) => (
            <ListItem
              key={script.name}
              icon="play"
              title={script.name}
              description={script.command}
              current={running !== null && running.script === script.name && running.relDir === pkg.relDir}
              onPress={() => ask(() => plugin.request('script.run', { dir: pkg.dir, script: script.name }))}
            />
          ))}
        </List>
      )}
    </Collapsible>
  )
}

export default function Panel() {
  const current = read(state)
  const error = read(failure)
  const choices = read(opened)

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
  /** Open by default: the project whose server runs, or the only one. */
  const openByDefault = (pkg: Package) =>
    packages.length === 1 || (running !== null && running.relDir === pkg.relDir)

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

      {running === null ? null : (
        <Row justify="between">
          <Badge tone="success">
            Running: {running.relDir === '.' ? running.script : `${running.script} (${running.relDir})`}
          </Badge>
          <Button
            tone="danger"
            variant="outline"
            size="sm"
            icon="stop"
            onPress={() => ask(() => plugin.request('script.stop'))}
          >
            Stop
          </Button>
        </Row>
      )}

      {packages.length === 0 ? null : (
        <Stack gap="sm">
          {packages.map((pkg) =>
            section(pkg, choices[pkg.dir] ?? openByDefault(pkg), running, current.packageManager === null)
          )}
        </Stack>
      )}

      <Text muted size="xs" truncate>
        {current.workspace.path}
      </Text>
    </Stack>
  )
}
