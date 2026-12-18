// The "ready" output of common dev servers.
import { assert, test } from 'orca/testing'
import { findServerUrl } from './urls'

test('Vite: the Local line, not the Network one', () => {
  assert.equal(
    findServerUrl([
      '  VITE v8.4.3  ready in 312 ms',
      '',
      '  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m',
      '  ➜  Network: http://192.168.1.20:5173/'
    ]),
    'http://localhost:5173/'
  )
})

test('Angular, Next.js, Nuxt and Create React App', () => {
  assert.equal(
    findServerUrl(['** Angular Live Development Server is listening on localhost:4200, open your browser on http://localhost:4200/ **']),
    'http://localhost:4200/'
  )
  assert.equal(findServerUrl(['  ▲ Next.js 15.1.0', '  - Local:        http://localhost:3000']), 'http://localhost:3000/')
  assert.equal(findServerUrl(['  ➜ Local:    http://0.0.0.0:3000/']), 'http://localhost:3000/')
  assert.equal(
    findServerUrl(['You can now view my-app in the browser.', '  Local:            http://localhost:3001', '  On Your Network:  http://10.0.0.5:3001']),
    'http://localhost:3001/'
  )
})

test('keeps the path and https, and reads 127.0.0.1 and [::1]', () => {
  assert.equal(findServerUrl(['Local: https://localhost:8443/app/']), 'https://localhost:8443/app/')
  assert.equal(findServerUrl(['Serving at http://127.0.0.1:8080']), 'http://127.0.0.1:8080/')
  assert.equal(findServerUrl(['listening on http://[::1]:5000/']), 'http://[::1]:5000/')
})

test('ignores remote links and output without an address', () => {
  assert.equal(findServerUrl(['See https://vitejs.dev:443/guide for help']), null)
  assert.equal(findServerUrl(['Docs: https://angular.dev/cli']), null)
  assert.equal(findServerUrl(['compiling…', 'yarn run v1.22.22']), null)
  assert.equal(findServerUrl([]), null)
})
