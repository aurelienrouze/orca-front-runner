// The right-sidebar panel: every script of the focused worktree's package.json, one press to run.
// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Callout,
  EmptyState,
  Heading,
  List,
  ListItem,
  on,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Text,
  type FrontRunnerState,
  type PanelContext
} from 'orca'

/** What the worker last reported; null until it answers. */
const state = atom<FrontRunnerState | null>(null)
/** The failure of the last request, shown until the next one succeeds. */
const failure = atom<string | null>(null)
/** The package picked in a monorepo, by folder; per workspace so each worktree keeps its own. */
const pickedDir = atom<string | null>('pickedDir', null, { persist: 'workspace' })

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

export default function Panel() {
  const current = read(state)
  const error = read(failure)
  const picked = read(pickedDir)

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

  const packages = current.packages
  const selected = packages.find((p) => p.dir === picked) ?? packages[0]
  const running = current.running

  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>Front Runner</Heading>
        {current.packageManager === null ? null : <Badge>{current.packageManager}</Badge>}
      </Row>

      {error === null ? null : (
        <Callout tone="danger" title="Could not run">
          {error}
        </Callout>
      )}
      {current.error === null ? null : <Callout tone="warning">{current.error}</Callout>}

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

      {selected === undefined ? (
        current.error === null ? (
          <EmptyState icon="file" title="No scripts" description="This worktree has no package.json scripts." />
        ) : null
      ) : (
        <Stack gap="sm">
          {packages.length > 1 ? (
            <Select
              label="Package"
              value={selected.dir}
              options={packages.map((p) => ({
                value: p.dir,
                label: p.relDir === '.' ? `${p.name} (root)` : `${p.name} (${p.relDir})`
              }))}
              onChange={(dir) => set(pickedDir, dir)}
            />
          ) : null}
          <List label="Scripts">
            {selected.scripts.map((script) => (
              <ListItem
                key={script.name}
                icon="play"
                title={script.name}
                description={script.command}
                current={running !== null && running.script === script.name && running.relDir === selected.relDir}
                onPress={() => ask(() => plugin.request('script.run', { dir: selected.dir, script: script.name }))}
              />
            ))}
          </List>
        </Stack>
      )}

      <Text muted size="xs" truncate>
        {current.workspace.path}
      </Text>
    </Stack>
  )
}
