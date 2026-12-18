// Opens a dev server's page: in a tab of Orca's built-in browser in the same worktree, through
// the `orca` command line (not a plugin API, so it may change), or in the system's default
// browser when that fails. Node only; tests replace `opener.open`.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type Opened = 'orca' | 'system'

function run(file: string, args: readonly string[], timeoutMs = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    // No shell: the URL and path reach the program as arguments, never as shell text.
    execFile(file, [...args], { timeout: timeoutMs, windowsHide: true }, (error) =>
      error === null ? resolve() : reject(error)
    )
  })
}

/**
 * The `orca` command line: the one Orca ships beside the program running this worker
 * (`<Orca>/resources/bin`, or `Contents/Resources/bin` on macOS), else `orca` on PATH.
 */
function orcaCli(): string {
  const exe = process.platform === 'win32' ? 'orca.exe' : 'orca'
  const base = dirname(process.execPath)
  for (const dir of [join(base, 'resources', 'bin'), join(base, '..', 'Resources', 'bin')]) {
    if (existsSync(join(dir, exe))) return join(dir, exe)
  }
  return 'orca'
}

/** `orca tab create`: a browser tab in the worktree at `worktreePath`, shown in that worktree. */
async function openInOrca(url: string, worktreePath: string): Promise<void> {
  await run(orcaCli(), ['tab', 'create', '--url', url, '--worktree', `path:${worktreePath}`, '--focus', '--json'])
}

/** The default browser: `rundll32` on Windows (no shell, so `&` in a URL stays text), `open`, `xdg-open`. */
async function openInSystem(url: string, platform: string): Promise<void> {
  if (platform === 'win32') await run('rundll32', ['url.dll,FileProtocolHandler', url])
  else if (platform === 'darwin') await run('open', [url])
  else await run('xdg-open', [url])
}

export const opener = {
  async open(url: string, worktreePath: string, platform: string, log: (m: string) => void): Promise<Opened> {
    try {
      await openInOrca(url, worktreePath)
      return 'orca'
    } catch (error) {
      log(`orca tab create failed, opening the default browser: ${String(error)}`)
      await openInSystem(url, platform)
      return 'system'
    }
  }
}
