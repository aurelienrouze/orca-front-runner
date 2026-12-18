// Reads a worktree's package.json files and builds the command that runs one of their scripts.
// Pure Node (node:fs, node:path): no Orca API here, so it is unit-tested on real temp folders.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm'

export type Script = { name: string; command: string }

/** One folder with a package.json that has at least one script. */
export type ScriptPackage = {
  /** Absolute folder. */
  dir: string
  /** Folder relative to the worktree root, `.` for the root itself. */
  relDir: string
  /** package.json `name`, or the folder name when it has none. */
  name: string
  /** In the order package.json lists them. */
  scripts: Script[]
}

export type Project = {
  root: string
  packageManager: PackageManager
  packages: ScriptPackage[]
}

type PackageJson = {
  name?: unknown
  scripts?: unknown
  workspaces?: unknown
  packageManager?: unknown
}

export function readPackageJson(dir: string): PackageJson | null {
  const file = join(dir, 'package.json')
  if (!existsSync(file)) return null
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as PackageJson)
      : null
  } catch {
    return null
  }
}

/** Every entry of `scripts` whose command is a string, in file order. */
export function listScripts(pkg: PackageJson): Script[] {
  const scripts = pkg.scripts
  if (scripts === null || typeof scripts !== 'object' || Array.isArray(scripts)) return []
  return Object.entries(scripts as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([name, command]) => ({ name, command }))
}

const LOCKFILES: readonly [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm']
]

/**
 * The `packageManager` field first (it is an explicit declaration, as Corepack reads it), then
 * the lockfile in the order pnpm, yarn, bun, npm, then npm.
 */
export function detectPackageManager(root: string, rootPkg: PackageJson | null): PackageManager {
  const declared = rootPkg?.packageManager
  if (typeof declared === 'string') {
    const name = declared.split('@')[0]?.trim()
    if (name === 'pnpm' || name === 'yarn' || name === 'bun' || name === 'npm') return name
  }
  for (const [file, manager] of LOCKFILES) {
    if (existsSync(join(root, file))) return manager
  }
  return 'npm'
}

/** Patterns from package.json `workspaces` (array or `{ packages }`) or pnpm-workspace.yaml. */
export function workspacePatterns(root: string, rootPkg: PackageJson | null): string[] {
  const fromPkg = rootPkg?.workspaces
  const list = Array.isArray(fromPkg)
    ? fromPkg
    : fromPkg !== null && typeof fromPkg === 'object'
      ? (fromPkg as { packages?: unknown }).packages
      : undefined
  if (Array.isArray(list)) return list.filter((p): p is string => typeof p === 'string')

  const yamlFile = join(root, 'pnpm-workspace.yaml')
  if (!existsSync(yamlFile)) return []
  return parsePnpmWorkspacePackages(readFileSync(yamlFile, 'utf8'))
}

/** The `packages:` list of pnpm-workspace.yaml; only the block-list form pnpm documents. */
export function parsePnpmWorkspacePackages(yaml: string): string[] {
  const patterns: string[] = []
  let inPackages = false
  for (const rawLine of yaml.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, '')
    if (/^packages\s*:/.test(line)) {
      inPackages = true
      continue
    }
    if (!inPackages) continue
    if (/^\S/.test(line)) break // next top-level key
    const item = /^\s*-\s*(.+?)\s*$/.exec(line)
    if (item?.[1]) patterns.push(item[1].replace(/^(['"])(.*)\1$/, '$2'))
  }
  return patterns
}

const SKIP_DIRS = new Set(['node_modules', '.git'])

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !SKIP_DIRS.has(d.name) && !d.name.startsWith('.'))
      .map((d) => join(dir, d.name))
  } catch {
    return []
  }
}

/** Folders a workspace pattern names: literal segments, `*` (one level) and `**` (any depth). */
function expandPattern(root: string, pattern: string): string[] {
  const segments = pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').split('/')
  let dirs = [root]
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    const next: string[] = []
    for (const dir of dirs) {
      if (segment === '**') {
        const stack = [dir]
        while (stack.length > 0) {
          const current = stack.pop() as string
          next.push(current)
          stack.push(...subdirs(current))
        }
      } else if (segment.includes('*')) {
        const re = new RegExp(
          '^' + segment.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'
        )
        next.push(...subdirs(dir).filter((d) => re.test(d.slice(dir.length + 1))))
      } else {
        const candidate = join(dir, segment)
        if (existsSync(candidate) && statSync(candidate).isDirectory()) next.push(candidate)
      }
    }
    dirs = next
  }
  return dirs
}

/** Workspace package folders, in pattern order, without duplicates or `!` exclusions. */
export function findWorkspaceDirs(root: string, rootPkg: PackageJson | null): string[] {
  const patterns = workspacePatterns(root, rootPkg)
  const excluded = new Set(
    patterns
      .filter((p) => p.startsWith('!'))
      .flatMap((p) => expandPattern(root, p.slice(1)))
  )
  const seen = new Set<string>()
  const dirs: string[] = []
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) continue
    for (const dir of expandPattern(root, pattern)) {
      if (dir === root || excluded.has(dir) || seen.has(dir)) continue
      if (!existsSync(join(dir, 'package.json'))) continue
      seen.add(dir)
      dirs.push(dir)
    }
  }
  return dirs
}

function toPackage(root: string, dir: string, pkg: PackageJson): ScriptPackage {
  const relDir = relative(root, dir).split(sep).join('/') || '.'
  const name = typeof pkg.name === 'string' && pkg.name !== '' ? pkg.name : relDir === '.' ? 'root' : relDir
  return { dir, relDir, name, scripts: listScripts(pkg) }
}

/**
 * The root package when it has scripts. When the root has neither a `dev` nor a `start`
 * script, the workspace packages that have scripts are listed after it, so a monorepo whose
 * front app lives in `apps/web` still shows that app's scripts.
 */
export function discoverProject(root: string): Project | null {
  const rootPkg = readPackageJson(root)
  if (rootPkg === null) return null
  const packages: ScriptPackage[] = []
  const rootPackage = toPackage(root, root, rootPkg)
  if (rootPackage.scripts.length > 0) packages.push(rootPackage)

  const rootHasServer = rootPackage.scripts.some((s) => s.name === 'dev' || s.name === 'start')
  if (!rootHasServer) {
    for (const dir of findWorkspaceDirs(root, rootPkg)) {
      const pkg = readPackageJson(dir)
      if (pkg === null) continue
      const found = toPackage(root, dir, pkg)
      if (found.scripts.length > 0) packages.push(found)
    }
  }
  return { root, packageManager: detectPackageManager(root, rootPkg), packages }
}

/** Whether `dir` is `root` or inside it. */
export function isInside(root: string, dir: string): boolean {
  const rel = relative(resolve(root), resolve(dir))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Dependencies are missing when the root (where the lockfile is) has no node_modules. */
export function needsInstall(root: string): boolean {
  return !existsSync(join(root, 'node_modules'))
}

export type Platform = 'win32' | 'darwin' | 'linux' | string

function quotePath(path: string, platform: Platform): string {
  // Windows shells (PowerShell, Git Bash, cmd) all read a double-quoted path; Windows paths
  // cannot contain `"`. POSIX shells: escape what a double quote leaves special.
  return platform === 'win32' ? `"${path}"` : `"${path.replace(/(["\\$`])/g, '\\$1')}"`
}

function quoteScript(name: string, platform: Platform): string {
  if (/^[\w:.@/+-]+$/.test(name)) return name
  return platform === 'win32' ? `"${name}"` : `'${name.replace(/'/g, `'\\''`)}'`
}

export type RunCommandInput = {
  packageManager: PackageManager
  root: string
  dir: string
  script: string
  install: boolean
  platform: Platform
}

/**
 * One line for the terminal: `cd` into the package and run the script, installing first (from
 * the root, where the lockfile is) when node_modules is missing. Steps are joined with `;` on
 * Windows, where Windows PowerShell 5.1 has no `&&`, and with `&&` elsewhere.
 */
export function buildRunCommand(input: RunCommandInput): string {
  const { packageManager: pm, root, dir, script, install, platform } = input
  const join = platform === 'win32' ? '; ' : ' && '
  const steps: string[] = []
  if (install) {
    steps.push(`cd ${quotePath(root, platform)}`, `${pm} install`)
    if (resolve(dir) !== resolve(root)) steps.push(`cd ${quotePath(dir, platform)}`)
  } else {
    steps.push(`cd ${quotePath(dir, platform)}`)
  }
  steps.push(`${pm} run ${quoteScript(script, platform)}`)
  return steps.join(join)
}
