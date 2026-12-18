// Recognises the yes/no questions dev servers and package managers ask at launch, so the worker
// can answer them. Pure: no Orca API, unit-tested on the prompts these tools print.

/**
 * A yes/no choice at the end of a line, the way prompt libraries print it:
 * `(Y/n)`, `(y/N)`, `[y/n]`, `(yes/no)`, npx's `(y)`, optionally after `›` or `»`.
 */
const CHOICE = /(?:\(\s*(?:y(?:es)?\s*\/\s*n(?:o)?|y)\s*\)|\[\s*y(?:es)?\s*\/\s*n(?:o)?\s*\])\s*[:?›»>]?\s*$/i

/** Terminal colour and cursor codes, which prompt libraries wrap around their text. */
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '')
}

/** Whether `line` ends with a yes/no question waiting for an answer. */
export function isYesNoPrompt(line: string): boolean {
  return CHOICE.test(stripAnsi(line).trimEnd())
}

/** The last line that is not blank, without colour codes; '' when there is none. */
export function lastLine(lines: readonly string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = stripAnsi(lines[i] ?? '').trimEnd()
    if (line.trim() !== '') return line
  }
  return ''
}
