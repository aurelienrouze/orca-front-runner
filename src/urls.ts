// Finds the address a dev server prints once it is ready, such as Vite's
// "➜  Local:   http://localhost:5173/". Pure: no Orca API, unit-tested on real server output.
import { stripAnsi } from './prompts'

/** An http(s) URL with a host and a port. */
const URL_PATTERN = /\bhttps?:\/\/(\[[0-9a-f:]+\]|[a-z0-9.-]+):(\d{2,5})(\/[^\s'"<>)\]]*)?/gi

/** Hosts that are this machine: only these are opened, never a link a script happens to print. */
function isLocalHost(host: string): boolean {
  const h = host.toLowerCase()
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '0.0.0.0' ||
    h === '[::]' ||
    h === '[::1]' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
  )
}

/**
 * The first local address in the output, preferring a line marked "Local" (Vite, Next.js,
 * Nuxt, Astro). `0.0.0.0` and `[::]` (listen on every interface) become `localhost`, which a
 * browser can open. Null when the server has not printed one yet.
 */
export function findServerUrl(lines: readonly string[]): string | null {
  const found: { url: string; local: boolean }[] = []
  for (const raw of lines) {
    const line = stripAnsi(raw)
    for (const match of line.matchAll(URL_PATTERN)) {
      const [, host = '', port = '', path = '/'] = match
      if (!isLocalHost(host)) continue
      const scheme = match[0].toLowerCase().startsWith('https') ? 'https' : 'http'
      const name = host === '0.0.0.0' || host === '[::]' ? 'localhost' : host
      found.push({ url: `${scheme}://${name}:${port}${path}`, local: /\blocal\b/i.test(line) })
    }
  }
  return (found.find((f) => f.local) ?? found[0])?.url ?? null
}
