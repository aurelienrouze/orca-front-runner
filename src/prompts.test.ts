// The prompts dev servers and package managers print at launch.
import { assert, test } from 'orca/testing'
import { isYesNoPrompt, lastLine, stripAnsi } from './prompts'

test('recognises the yes/no prompts of common tools', () => {
  for (const line of [
    // Angular CLI (inquirer)
    '? Port 4200 is already in use.\nWould you like to use a different port? (Y/n)',
    '? Would you like to share pseudonymous usage data about this project with the Angular Team (y/N)',
    // Create React App
    'Would you like to run the app on another port instead? › (Y/n)',
    // npx / npm exec
    'Ok to proceed? (y)',
    // Generic shells and scripts
    'Continue? [y/N]',
    'Overwrite existing files? [Y/n]: ',
    'Proceed (yes/no)?',
    'Install dependencies? (yes/no) '
  ]) {
    assert.ok(isYesNoPrompt(line.split('\n').pop() as string), line)
  }
})

test('ignores ordinary output and questions that are not yes/no', () => {
  for (const line of [
    '  VITE v8.4.3  ready in 312 ms',
    '  ➜  Local:   http://localhost:5173/',
    '? Which stylesheet format would you like to use? (Use arrow keys)',
    'Enter a project name: (my-app)',
    'yarn run v1.22.22',
    'Answered (Y/n) earlier, now compiling'
  ]) {
    assert.equal(isYesNoPrompt(line), false, line)
  }
})

test('reads through colour codes', () => {
  const coloured = '\x1b[32m?\x1b[39m \x1b[1mPort 4200 is already in use.\x1b[22m \x1b[2m(Y/n)\x1b[22m '
  assert.equal(stripAnsi(coloured), '? Port 4200 is already in use. (Y/n) ')
  assert.ok(isYesNoPrompt(coloured))
})

test('lastLine skips trailing blank lines', () => {
  assert.equal(lastLine(['compiling…', 'Use another port? (Y/n)', '', '   ']), 'Use another port? (Y/n)')
  assert.equal(lastLine([]), '')
})
