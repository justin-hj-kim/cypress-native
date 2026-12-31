const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Session, swipePath } = require('../dist/session')
const { startServer } = require('../dist/server')
const { shellQuote } = require('../dist/android/adb')
const { toMobileNode } = require('../dist/android/nodes')
const { matches, describe: describeLocator } = require('../dist/support/locator')
const { parseKeys } = require('../dist/support/keys')

const node = (overrides = {}) => ({
  id: '1-a', nativeType: 'x', enabled: true, visible: true, focused: false, password: false,
  bounds: [100, 100, 200, 100], children: [], ...overrides,
})

/** A driver that shows each given screen in turn, then keeps showing the last one. */
function fakeDriver(screens, extra = {}) {
  const calls = []
  let index = 0
  const record = (name) => async (...args) => { calls.push([name, ...args]) }
  return {
    calls,
    connect: record('connect'), tap: record('tap'), typeText: record('typeText'), setText: record('setText'),
    pressKey: record('pressKey'), swipe: record('swipe'), back: record('back'),
    launchApp: record('launchApp'), installApp: record('installApp'), terminateApp: record('terminateApp'), disconnect: record('disconnect'),
    screenshot: async () => Buffer.from('png'),
    observe: async () => {
      const screen = screens[Math.min(index++, screens.length - 1)]
      return { hash: String(index), screen: { width: 1000, height: 2000, scale: 2 }, ...screen }
    },
    ...extra,
  }
}
const session = (driver, options = {}) =>
  new Session({ driver, projectRoot: '/project', screenshotsFolder: '/tmp/cypress-native-unit', ...options })
const target = (n) => ({ id: n.id, testId: n.testId, text: n.text, label: n.label, editable: n.role === 'textbox' })
const tap = (n, timeout = 300) => ({ op: 'act', target: target(n), action: { kind: 'tap' }, timeout })
const taps = (driver) => driver.calls.filter(([name]) => name === 'tap')

test('taps the middle of an element once it stops moving', async () => {
  const moving = node({ bounds: [100, 500, 200, 100] })
  const driver = fakeDriver([{ roots: [moving] }, { roots: [node()] }, { roots: [node()] }])
  assert.equal((await session(driver).handle(tap(node()))).status, 'ok')
  assert.deepEqual(taps(driver), [['tap', 200, 150]])
})

test('waits for a disabled element, then taps', async () => {
  const off = { roots: [node({ enabled: false })] }
  const driver = fakeDriver([off, off, { roots: [node()] }])
  assert.equal((await session(driver).handle(tap(node()))).status, 'ok')
  assert.equal(taps(driver).length, 1)
})

for (const [name, screen, reason] of [
  ['disabled', { roots: [node({ enabled: false })] }, /disabled/],
  ['hidden', { roots: [node({ visible: false })] }, /not visible/],
  ['off-screen', { roots: [node({ bounds: [0, 3000, 100, 100] })] }, /not visible/],
  ['under the keyboard', { roots: [node()], keyboard: [0, 120, 1000, 1880] }, /keyboard covers it/],
]) {
  test(`never taps an element that is ${name}`, async () => {
    const driver = fakeDriver([screen])
    const response = await session(driver).handle(tap(screen.roots[0], 100))
    assert.equal(response.status, 'error')
    assert.match(response.message, reason)
    assert.equal(taps(driver).length, 0)
  })
}

test('refuses a reused list row that now shows something else', async () => {
  const driver = fakeDriver([{ roots: [node({ text: 'Order 9' })] }])
  assert.equal((await session(driver).handle(tap(node({ text: 'Order 1' })))).status, 'gone')
  assert.equal(taps(driver).length, 0)
})

test('taps a field again when the first tap focused something else', async () => {
  const field = node({ role: 'textbox' })
  const focused = { roots: [node({ role: 'textbox', focused: true })] }
  let tapped = 0
  const driver = fakeDriver([], {
    tap: async () => { tapped += 1 },
    observe: async () => ({
      hash: 'x', screen: { width: 1000, height: 2000, scale: 2 }, ...(tapped >= 2 ? focused : { roots: [field] }),
    }),
  })
  const response = await session(driver).handle(
    { op: 'act', target: target(field), action: { kind: 'type', keys: [{ text: 'hi' }] }, timeout: 3000 })
  assert.equal(response.status, 'ok')
  assert.equal(tapped, 2)
  assert.deepEqual(driver.calls.filter(([name]) => name === 'typeText'), [['typeText', 'hi']])
})

test('installs the app once and reports a missing app id', async () => {
  const driver = fakeDriver([{ roots: [node()] }])
  const subject = session(driver, { appId: 'com.example', apk: 'app.apk' })
  await subject.handle({ op: 'launchApp' })
  await subject.handle({ op: 'launchApp' })
  assert.deepEqual(driver.calls.filter(([name]) => name === 'installApp'), [['installApp', '/project/app.apk']])
  assert.match((await session(driver).handle({ op: 'launchApp' })).message, /No app id/)
})

test('a rerun waits for the launch before it, and requests from a closed page are dropped', async () => {
  let running = 0, overlapped = false, installs = 0
  const busy = async () => { overlapped ||= ++running > 1; await new Promise((r) => setTimeout(r, 20)); running-- }
  const driver = fakeDriver([{ roots: [] }], {
    installApp: async () => { installs++; await busy() }, launchApp: busy, terminateApp: busy })
  const subject = session(driver, { appId: 'com.example', apk: 'app.apk' })
  const closed = new AbortController()
  const answers = [subject.handle({ op: 'launchApp' }), subject.handle({ op: 'back' }, closed.signal), subject.handle({ op: 'launchApp' })]
  closed.abort()
  assert.deepEqual((await Promise.all(answers)).map((r) => r.status), ['ok', 'error', 'ok'])
  assert.equal(overlapped, false)
  assert.equal(installs, 1)
  assert.equal(driver.calls.filter(([name]) => name === 'back').length, 0)
})

test('keeps screenshots inside the screenshots folder', async () => {
  const response = await session(fakeDriver([{ roots: [] }])).handle({ op: 'screenshot', name: '../../escape' })
  assert.match(response.message, /outside the screenshots folder/)
})

test('the bridge refuses callers without the token', async () => {
  const { connection, server } = await startServer(async () => ({ status: 'error', message: 'reached' }))
  const post = (token) => fetch(connection.url, { method: 'POST', body: '{}', headers: { authorization: `Bearer ${token}` } })
  assert.equal((await post('wrong')).status, 403)
  assert.equal((await fetch(connection.url)).status, 403)
  assert.equal((await post(connection.token)).status, 200)
  server.close()
})

test('device shell arguments cannot run extra commands', () => {
  assert.equal(shellQuote(`a'; rm -rf /`), `'a'\\''; rm -rf /'`)
})

test('maps Android elements to roles and test ids', () => {
  const android = (overrides) => toMobileNode({ id: '1', class: 'android.view.View', package: 'p', bounds: [0, 0, 9, 9], ...overrides })
  assert.equal(android({ class: 'android.widget.EditText', editable: true }).role, 'textbox')
  assert.equal(android({ clickable: true }).role, 'button')
  assert.equal(android({}).role, undefined)
  assert.equal(android({ resourceId: 'com.example.app:id/email' }).testId, 'email')
  assert.equal(android({ resourceId: 'compose-tag' }).testId, 'compose-tag')
  assert.equal(android({ bounds: [0, 0, 0, 0] }).visible, false)
})

test('locators match text, patterns and accessible names', () => {
  const button = node({ role: 'button', children: [node({ text: 'Save' })] })
  assert.ok(matches(button, { by: 'role', value: 'button', name: 'Save' }))
  assert.ok(!matches(button, { by: 'role', value: 'button', name: 'Cancel' }))
  assert.ok(matches(node({ text: 'Order 10' }), { by: 'text', value: 'Order 1' }))
  assert.ok(!matches(node({ text: 'Order 10' }), { by: 'text', value: 'Order 1', exact: true }))
  const pattern = { by: 'text', value: /order/gi }
  assert.ok(matches(node({ text: 'Order' }), pattern) && matches(node({ text: 'Order' }), pattern))
  assert.equal(describeLocator({ by: 'role', value: 'button', name: 'Save' }), "getByRole('button', { name: 'Save' })")
})

test('parses special keys the way cy.type() does', () => {
  assert.deepEqual(parseKeys('hi{enter}'), [{ text: 'hi' }, { special: 'enter' }])
  assert.deepEqual(parseKeys('a{{}b'), [{ text: 'a{b' }])
  assert.deepEqual(parseKeys('{enter}', false), [{ text: '{enter}' }])
  assert.throws(() => parseKeys('{ctrl}'), /does not support \{ctrl\}/)
})

test('swipes stay on the screen', () => {
  for (const direction of ['up', 'down', 'left', 'right']) {
    for (const [x, y] of swipePath(1000, 2000, direction, 1)) assert.ok(x > 50 && x < 950 && y > 100 && y < 1900)
  }
})
