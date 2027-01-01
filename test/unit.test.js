const { describe, it } = require('node:test')
const { readFileSync } = require('node:fs')
const { EventEmitter } = require('node:events')
const assert = require('node:assert/strict')
const { freshTotp, totp } = require('../dist/totp')
const { Session } = require('../dist/session')
const { coverAt, findLane, mainSwipeable, pathTo } = require('../dist/geometry')
const { encode, decode } = require('../dist/protocol')
const { startServer } = require('../dist/server')
const { shellQuote } = require('../dist/android/adb')
const { AndroidDriver } = require('../dist/android/android-driver')
const { toMobileNode, toMobileTree } = require('../dist/android/nodes')
const { TrafficWatch } = require('../dist/traffic')
const { parseNetwork } = require('../dist/android/network')
const { languageTag } = require('../dist/language')
const { abovePicture, recording, startPose } = require('../dist/android/virtual-room')
const { permissionCommands } = require('../dist/android/permissions')
const { matches, describe: describeLocator } = require('../dist/locator')
const { parseKeys } = require('../dist/support/keys')

// Many of these wait for real, so they run side by side.
const tests = []
const test = (...args) => tests.push(args)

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
    connect: record('connect'), tap: record('tap'), doubleTap: record('doubleTap'), typeText: record('typeText'), moveCursorToEnd: record('moveCursorToEnd'), setText: record('setText'),
    pressKey: record('pressKey'), swipe: record('swipe'), back: record('back'),
    hideKeyboard: record('hideKeyboard'), rotate: record('rotate'), uninstallApp: record('uninstallApp'),
    reveal: async (id) => { calls.push(['reveal', id]); return false },
    copyText: record('copyText'), paste: record('paste'),
    launchApp: record('launchApp'), installApp: record('installApp'), terminateApp: record('terminateApp'), disconnect: record('disconnect'),
    setLocation: record('setLocation'), addFile: record('addFile'), removeAddedFiles: record('removeAddedFiles'), setCamera: record('setCamera'), setOffline: record('setOffline'),
    addFingerprint: record('addFingerprint'), removeFingerprint: record('removeFingerprint'), touchFingerprint: record('touchFingerprint'),
    openNotifications: record('openNotifications'), closeNotifications: record('closeNotifications'),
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
const tap = (n, timeout = 1500) => ({ op: 'act', target: target(n), action: { kind: 'tap' }, timeout })
const taps = (driver) => driver.calls.filter(([name]) => name === 'tap')

test('taps the middle of an element once it stops moving', async () => {
  const moving = node({ bounds: [100, 500, 200, 100] })
  const driver = fakeDriver([{ roots: [moving] }, { roots: [node()] }, { roots: [node()] }])
  assert.equal((await session(driver).handle(tap(node()))).status, 'ok')
  assert.deepEqual(taps(driver), [['tap', 200, 150]])
})

test('does not trust a first position that is corrected a moment later', async () => {
  // Measured in a real app: web content reported a calendar day one row too low for its first 0.3 seconds.
  const start = Date.now()
  const driver = fakeDriver([], { observe: async () => ({
    hash: 'x', screen: { width: 1000, height: 2000, scale: 2 },
    roots: [node({ bounds: [100, Date.now() - start < 300 ? 600 : 500, 100, 100] })],
  }) })
  assert.equal((await session(driver).handle(tap(node()))).status, 'ok')
  assert.deepEqual(taps(driver), [['tap', 150, 550]])
})

test('starts an app clean once per test, unless told otherwise', async () => {
  const driver = fakeDriver([{ roots: [] }])
  const subject = session(driver, { appId: 'com.a', permissions: 'deny' })
  const launch = (isolate, options, appId) => subject.handle({ op: 'launchApp', isolate, options, appId })
  await launch('test 1'); await launch('test 1'); await launch('test 1', undefined, 'com.b')
  await launch('test 2'); await launch('test 3', { clearState: false }); await launch(undefined)
  await launch('test 4', { permissions: 'ask' })
  const launches = driver.calls.filter(([name]) => name === 'launchApp')
  assert.deepEqual(launches.map(([, , options]) => options.clearState), [true, false, true, true, false, false, true])
  assert.deepEqual(launches.map(([, , options]) => options.permissions), [...Array(6).fill('deny'), 'ask'])
})

test('turns the device back for the next test, and reinstalls an app that a test removed', async () => {
  const driver = fakeDriver([{ roots: [] }])
  const subject = session(driver, { appId: 'com.a', apk: 'a.apk', projectRoot: '/p' })
  await subject.handle({ op: 'launchApp', isolate: '1' })
  await subject.handle({ op: 'rotate', orientation: 'landscape' })
  await subject.handle({ op: 'launchApp', isolate: '1' }) // Reopening the app in the same test keeps it turned.
  await subject.handle({ op: 'uninstallApp' })
  await subject.handle({ op: 'launchApp', isolate: '2' })
  await subject.handle({ op: 'launchApp', isolate: '3' })
  assert.deepEqual(driver.calls.filter(([name]) => name === 'rotate').map(([, way]) => way), ['landscape', undefined])
  assert.equal(driver.calls.filter(([name]) => name === 'installApp').length, 2)
})

test('answers permission alerts, touching only what has to change', () => {
  const dump = `    User 0:
      runtime permissions:
        android.permission.POST_NOTIFICATIONS: granted=false, flags=[ USER_SET|USER_FIXED|USER_SENSITIVE_WHEN_DENIED]
        android.permission.CAMERA: granted=true, flags=[ USER_SENSITIVE_WHEN_GRANTED]
        android.permission.ACCESS_LOCAL_NETWORK: granted=true, flags=[ REVOKE_WHEN_REQUESTED]
      enabledComponents:
        something: granted=false, flags=[ ]
`
  const commands = (permissions, fresh = true) => permissionCommands('com.a', dump, permissions, fresh)
    .map((c) => c.replace(/'com.a' 'android.permission.(\w+)'/, '$1'))
  assert.deepEqual(commands('allow'), ['pm clear-permission-flags POST_NOTIFICATIONS user-fixed', 'pm grant POST_NOTIFICATIONS'])
  assert.deepEqual(commands('deny'), ['pm revoke CAMERA', 'pm set-permission-flags CAMERA user-set user-fixed'])
  assert.deepEqual(commands('ask'), ['pm clear-permission-flags POST_NOTIFICATIONS user-set user-fixed', 'pm revoke CAMERA'])
  assert.deepEqual(commands('ask', false), [])
  assert.deepEqual(commands({ notifications: 'deny', camera: 'allow' }), [])

  // After an update that asks for more, Android can leave the new ones out of the second list.
  const updated = `
    requested permissions:
      android.permission.CAMERA
      android.permission.ACCESS_FINE_LOCATION
      android.permission.INTERNET
    install permissions:
      android.permission.INTERNET: granted=true
    User 0:
      runtime permissions:
        android.permission.CAMERA: granted=true, flags=[ ]
`
  assert.deepEqual(permissionCommands('com.a', updated, 'allow', true),
    ["pm grant 'com.a' 'android.permission.ACCESS_FINE_LOCATION' 2>/dev/null || true"])
})

test('hideKeyboard waits for a keyboard that is on its way, and never leaves the screen by mistake', async () => {
  const focused = [node({ role: 'textbox', focused: true })]
  const keyboard = [0, 1200, 1000, 800]
  const hide = async (screens) => {
    const driver = fakeDriver(screens)
    assert.equal((await session(driver).handle({ op: 'hideKeyboard' })).status, 'ok')
    return driver.calls.filter(([name]) => name === 'hideKeyboard').length
  }
  assert.equal(await hide([{ roots: focused }, { roots: focused }, { roots: focused, keyboard }, { roots: focused }]), 1)
  assert.equal(await hide([{ roots: [node()] }]), 0)
  assert.equal(await hide([{ roots: focused }]), 0)
  const stubborn = await session(fakeDriver([{ roots: focused, keyboard }])).handle({ op: 'hideKeyboard' })
  assert.match(stubborn.message, /kept the keyboard open/)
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
  ['under the keyboard', { roots: [node()], keyboard: [0, 90, 1000, 1910] }, /keyboard covers it/],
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

test('taps a field once, and waits for it to take focus', async () => {
  const keyboard = [0, 1200, 1000, 800]
  const field = node({ id: 'field', role: 'textbox' })
  const other = node({ id: 'other', bounds: [100, 300, 200, 100], focused: true })
  /** `then` shows after the tap, and the field has focus `ms` after it. */
  const run = async (before, then, ms) => {
    const taps = []
    const driver = fakeDriver([], { tap: async () => { taps.push(Date.now()) }, observe: async () => {
      const hasFocus = taps.length && Date.now() - taps[0] >= ms
      const screen = hasFocus ? { roots: [{ ...field, focused: true }], keyboard } : taps.length ? then : before
      return { hash: 'x', screen: { width: 1000, height: 2000, scale: 2 }, ...screen }
    } })
    const request = { op: 'act', target: target(field), action: { kind: 'type', keys: [{ text: 'hi' }] }, timeout: 2000 }
    const { status, message } = await session(driver).handle(request)
    assert.equal(taps.length, 1)
    if (status === 'ok') assert.deepEqual(driver.calls.map(([name]) => name).slice(-2), ['moveCursorToEnd', 'typeText'])
    return message
  }
  const still = { roots: [field] }
  assert.equal(await run(still, still, 0), undefined)
  assert.equal(await run(still, still, 1400), undefined) // Slow.
  assert.equal(await run({ ...still, keyboard }, still, 1400), undefined) // Slow, and the keyboard closes meanwhile.
  assert.match(await run(still, { roots: [field, other] }, 9999), /did not take focus/)
  assert.match(await run(still, { roots: [node({ id: 'search page' })] }, 9999), /opens another screen/)
  assert.match(await run({ ...still, keyboard }, still, 9999), /hideKeyboard/)
})

test('copies from a text field that only allows it with focus', async () => {
  const [field, focused] = [false, true].map((focused) => node({ role: 'textbox', text: 'hi', focused }))
  const run = async (start, copyText) => {
    let isTapped = false
    const driver = fakeDriver([], { tap: async () => { isTapped = true }, copyText: async () => copyText(isTapped),
      observe: async () => ({ hash: 'x', screen: { width: 1000, height: 2000, scale: 2 }, roots: [isTapped ? focused : start] }) })
    const { status } = await session(driver).handle({ op: 'act', target: target(start), action: { kind: 'copy' }, timeout: 2000 })
    return { status, isTapped }
  }
  assert.deepEqual(await run(field, (isTapped) => { if (!isTapped) throw new Error('refused') }), { status: 'ok', isTapped: true })
  assert.deepEqual(await run(field, () => {}), { status: 'ok', isTapped: false })
  assert.deepEqual(await run(focused, () => { throw new Error('refused') }), { status: 'error', isTapped: false })
})

test('says when a tap only closed the keyboard, and never taps again', async () => {
  const keyboard = [0, 1200, 1000, 800]
  const row = (text, y, more) => node({ id: text, text, bounds: [0, y, 1000, 100], ...more })
  const rows = [row('Tips', 300), row('Import', 400)]
  const run = async (...after) => {
    let tappedAt = 0
    let tapped = 0
    const driver = fakeDriver([], { tap: async () => { tappedAt = Date.now(); tapped++ }, observe: async () => {
      const [, screen] = tappedAt ? after.findLast(([ms]) => Date.now() - tappedAt >= ms) : [0, { roots: rows, keyboard }]
      return { hash: 'x', screen: { width: 1000, height: 2000, scale: 2 }, ...screen }
    } })
    const response = await session(driver).handle(tap(rows[0]))
    assert.equal(response.status, 'ok')
    await new Promise((done) => setTimeout(done, 200))
    assert.equal(tapped, 1) // It only looks again. A second tap could undo or repeat what a slow app is still doing.
    return !!response.closedKeyboard
  }
  const same = { roots: rows, keyboard }
  assert.equal(await run([0, same], [100, { roots: rows }]), true)
  assert.equal(await run([0, { roots: [...rows, row('Privacy', 1500)] }]), true) // It was behind the keyboard.
  assert.equal(await run([0, { roots: [row('Tips', 100), row('Read me', 500)] }]), false) // Opened something.
  assert.equal(await run([0, { roots: rows }], [200, { roots: [row('Welcome', 100)] }]), false) // The same, but slowly.
  assert.equal(await run([0, { roots: [...rows, row('Menu', 600)] }]), false)
  assert.equal(await run([0, { roots: [{ ...rows[0], checked: true }, rows[1]] }]), false)
  assert.equal(await run([0, same]), false) // The keyboard stays.
  // On a slower device or app, the note can be missing or mistaken. It is only text, and nothing is done about it.
  assert.equal(await run([0, same], [900, { roots: rows }]), false)
  assert.equal(await run([0, { roots: rows }], [900, { roots: [row('Welcome', 100)] }]), true)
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

test('never reads the screen while an app is being closed', async () => {
  const events = []
  const step = (name, result) => async () => {
    events.push(`${name} starts`)
    await new Promise((resolve) => setTimeout(resolve, 20))
    events.push(`${name} ends`)
    return result
  }
  const driver = new AndroidDriver()
  driver.helper = { call: step('read', { hash: '', windows: [], screen: [100, 200, 160] }) }
  driver.adb = { shell: step('close', '') }
  await Promise.all([driver.observe(), driver.terminateApp('app'), driver.observe()])
  assert.deepEqual(events, ['read starts', 'read ends', 'close starts', 'close ends', 'read starts', 'read ends'])

  driver.adb.shell = async () => { throw new Error('device went away') }
  await assert.rejects(driver.terminateApp('app'), /device went away/)
  await driver.observe() // A failed close does not block reading for good.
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

// ---- Swiping ----

const text = (id, value, bounds) => node({ id, text: value, bounds })
/** A list of 100 px rows behind a header (0-200) and a footer (1700-2000), as a real app would report it. */
function shop({ rows = 40, offset = 0, header = 1, extra = [], inner, bars = true, listLayer = 0 } = {}) {
  const max = rows * 100 - 2000 + 500
  const children = Array.from({ length: rows }, (_, i) => text(`row-${i + 1}`, `Row ${i + 1}`, [0, 200 + i * 100 - offset, 1000, 100]))
    .filter(({ bounds: [, y] }) => y > -100 && y < 2000) // Only what shows exists, as in a real list.
  if (inner) children.push(inner)
  const list = node({ id: 'list', testId: 'rows', bounds: [0, 0, 1000, 2000], layer: listLayer, children,
    swipes: [offset < max && 'up', offset > 0 && 'down'].filter(Boolean) })
  const bar = (id, y, height) => node({ id, testId: id, clickable: true, layer: header, bounds: [0, y, 1000, height] })
  return { hash: `${offset}`, screen: { width: 1000, height: 2000, scale: 2 },
    roots: [node({ id: 'root', bounds: [0, 0, 1000, 2000], children: [...(bars ? [bar('header', 0, 200), bar('footer', 1700, 300)] : []), list, ...extra] })] }
}
/** Moves like a list does. Swipes that start on the header or footer do nothing. */
function shopDriver(options = {}) {
  const state = { offset: options.offset ?? 0, rows: options.rows ?? 40 }
  const max = () => state.rows * 100 - 1500
  const driver = fakeDriver([], {
    swipe: async (from, to) => {
      driver.calls.push(['swipe', from, to])
      if (options.bars !== false && (from[1] < 200 || from[1] >= 1700)) return
      state.offset = Math.min(max(), Math.max(0, state.offset + Math.round((from[1] - to[1]) * 0.97)))
      options.onSwipe?.(state)
    },
    observe: async () => shop({ ...options, ...state }),
  })
  return { driver, state }
}
const byText = (value) => ({ by: 'text', value, exact: true })

test('a swipe starts where nothing covers the list, and not inside a list within it', () => {
  const inner = node({ id: 'inner', bounds: [0, 1000, 1000, 750], swipes: ['up'] })
  const screen = shop({ inner })
  const list = pathTo(screen.roots, 'list')
  assert.equal(mainSwipeable(screen, 'up').at(-1).id, 'list')
  const lane = findLane(screen, 'up', list)
  assert.ok(lane.start[1] < 1000 && lane.start[1] > 900, `started at ${lane.start}`)
  assert.ok(lane.from >= 190 && lane.to <= 1720)
  assert.ok(findLane(screen, 'down', list).start[1] < 260)
  // The very edge is the system's: 36 dp at the sides, 48 dp at the top and bottom, however small the screen is.
  assert.ok(findLane(screen, 'left', list).start[0] <= 1000 - 72)
  const small = { ...screen, screen: { width: 1000, height: 700, scale: 2 } }
  assert.ok(findLane(small, 'up', list).start[1] <= 700 - 96)
})

test('the main list is the one a finger would land on', () => {
  const pager = (...children) => node({ id: 'pager', bounds: [0, 0, 1000, 1900], swipes: ['up'], children })
  const feed = node({ id: 'feed', bounds: [0, 300, 1000, 1600], swipes: ['up'] })
  const reviews = node({ id: 'reviews', bounds: [0, 300, 1000, 500], swipes: ['up'] })
  const tip = node({ id: 'tip', bounds: [500, 200, 400, 300], text: 'New!' })
  const main = (roots, focusedRoot) =>
    mainSwipeable({ hash: '', screen: { width: 1000, height: 2000, scale: 2 }, roots, focusedRoot }, 'up')?.at(-1).id
  assert.equal(main([pager(feed)]), 'feed')
  assert.equal(main([pager(reviews)]), 'pager')
  assert.equal(main([pager({ ...feed, swipes: ['down'] })]), 'pager') // At its end, the rest of the page moves.
  assert.equal(main([pager(feed), tip], 'pager'), 'feed')
  assert.equal(main([pager(feed), tip], 'tip'), undefined) // A dialog. Swiping behind it could close it.
})

test('the main list is one that can be seen, not a closed menu behind the page', () => {
  const list = (id, layer, bounds, swipes) => node({ id, layer, bounds, swipes })
  const main = (children) => mainSwipeable({ hash: '', screen: { width: 1000, height: 2000, scale: 2 },
    roots: [node({ id: 'root', bounds: [0, 0, 1000, 2000], children })] }, 'up')?.at(-1).id
  const menu = list('menu', 1, [0, 0, 600, 2000], ['up'])
  const title = node({ id: 'title', layer: 2, bounds: [0, 0, 1000, 200], text: 'Search' })
  const results = list('results', 2, [0, 300, 1000, 1700], [])
  assert.equal(main([menu, title, results]), undefined) // It shows through a gap of 100 pixels.
  assert.equal(main([menu, title, { ...results, swipes: ['up'] }]), 'results')
  assert.equal(main([menu]), 'menu')
  // A sheet in front of the page, in the same window.
  const page = list('page', 1, [0, 0, 1000, 2000], ['up'])
  assert.equal(main([page, list('sheet', 2, [0, 800, 1000, 1200], ['up'])]), 'sheet')
  assert.equal(main([page, list('small', 2, [0, 1600, 1000, 400], ['up'])]), 'page')
})

test('a web page does not keep focus while another field has it', () => {
  const el = (id, className, more, children = []) => ({ id, class: className, package: 'app', bounds: [0, 0, 10, 10], children, ...more })
  const read = (native, hasKeyboard, screenFocused) => {
    const web = el('web', 'android.webkit.WebView', {}, [el('editor', 'android.widget.EditText', { editable: true, focused: true })])
    const title = el('title', 'android.widget.EditText', { editable: true, ...(native && { focused: true }) })
    const root = toMobileTree(el('root', 'android.view.ViewGroup', screenFocused ? { focused: true } : {}, [title, web]), hasKeyboard)
    const [{ focused: titleFocused }, { children: [{ focused, maybeFocused }] }] = root.children
    return { titleFocused, focused, maybeFocused }
  }
  assert.deepEqual(read(true, true), { titleFocused: true, focused: false, maybeFocused: false })
  assert.deepEqual(read(false, true), { titleFocused: false, focused: true, maybeFocused: false })
  assert.deepEqual(read(false, false), { titleFocused: false, focused: false, maybeFocused: true }) // Tapped, to be sure.
  assert.deepEqual(read(false, true, true), { titleFocused: false, focused: true, maybeFocused: false }) // It holds the page.
})

test('knows what is in front, and does not guess when the platform does not say', () => {
  const at = (screen, id, point) => coverAt(screen, pathTo(screen.roots, id), point)?.id
  assert.equal(at(shop(), 'row-16', [500, 1750]), 'footer')
  assert.equal(at(shop(), 'row-5', [500, 650]), undefined)
  assert.equal(at(shop({ header: 0 }), 'row-16', [500, 1750]), undefined)
})

test('moves an element out from under the footer before tapping it', async () => {
  const { driver, state } = shopDriver()
  const response = await session(driver).handle(tap(text('row-16', 'Row 16'), 6000))
  assert.equal(response.status, 'ok')
  assert.ok(state.offset > 0)
  const [[, , y]] = taps(driver)
  assert.ok(y > 200 && y < 1700, `tapped at ${y}`)
})

test('leaves a covered element alone when swiping is off, and says what covers it', async () => {
  const covered = { ...tap(text('row-16', 'Row 16'), 600) }
  for (const [options, request] of [[{ autoSwipe: false }, covered], [{}, { ...covered, autoSwipe: false }]]) {
    const { driver } = shopDriver()
    assert.match((await session(driver, options).handle(request)).message, /"footer" covers it/)
    assert.equal(driver.calls.length, 1) // Connected, and nothing else.
  }
  const { driver } = shopDriver()
  assert.equal((await session(driver).handle({ ...covered, force: true })).status, 'ok')
  assert.deepEqual(taps(driver), [['tap', 500, 1750]])
})

test('searches a list to its end and back without skipping a row, then stops', async () => {
  for (const [wanted, offset] of [['Row 40', 0], ['Row 1', 2000], ['Row 23', 0]]) {
    const { driver } = shopDriver({ offset })
    const response = await session(driver).handle({ op: 'search', locator: byText(wanted), timeout: 0 })
    assert.equal(response.status, 'ok', response.message)
  }
  const { driver } = shopDriver({ offset: 1000 })
  const missing = await session(driver).handle({ op: 'search', locator: byText('Row 99'), timeout: 0 })
  assert.match(missing.message, /getByText\('Row 99', \{ exact: true \}\) did not turn up. Swiped "rows" all the way up and down until it ended: \d swipes, 40 different texts/)
})

test('does not stop at a sliver of a row that could slip away again', async () => {
  const { driver, state } = shopDriver({ bars: false, offset: -180 }) // Rows start at 380, so row 17 at 1980 of 2000.
  const response = await session(driver).handle({ op: 'search', locator: byText('Row 17'), timeout: 0 })
  assert.equal(response.status, 'ok')
  const y = 200 + 16 * 100 - state.offset
  assert.ok(y > 100 && y < 1900, `ended at ${y}`)
})

test('an endless list is searched for a limited time', async () => {
  const { driver } = shopDriver({ onSwipe: (state) => { state.rows += 20 } })
  const started = Date.now()
  const response = await session(driver, { autoSwipe: { timeout: 300 } })
    .handle({ op: 'search', locator: byText('Never'), timeout: 0 })
  assert.match(response.message, /Stopped after 0.3 seconds of swiping "rows", which had not ended yet/)
  assert.ok(Date.now() - started < 1000)
})

test('running out of time while a list may be loading is not reported as its end', async () => {
  const { driver } = shopDriver({ offset: 2500 })
  const response = await session(driver).handle({ op: 'swipeUntil', direction: 'up', locator: byText('Never'), timeout: 300 })
  assert.match(response.message, /Stopped after 0.3 seconds/)
})

test('only swipes for something missing once the screen is quiet, and not while it is loading', async () => {
  const find = async (driver, options) => {
    const started = Date.now()
    const response = await session(driver, options).handle({ op: 'find', locator: byText('Row 30'), visible: false, timeout: 1500 })
    return [response.next, Date.now() - started]
  }
  const [next, waited] = await find(shopDriver().driver)
  assert.equal(next, 'swipe')
  assert.ok(waited >= 1000 && waited < 1400)
  const spinner = node({ id: 'spinner', role: 'progressbar', bounds: [450, 900, 100, 100] })
  assert.equal((await find(shopDriver({ extra: [spinner] }).driver))[0], undefined)
  const [off, atOnce] = await find(shopDriver().driver, { autoSwipe: false })
  assert.ok(off === undefined && atOnce < 100)
})

test('swipeUntil goes one way only and ends with the element clear of the footer', async () => {
  const until = (driver, direction, value) => session(driver).handle({ op: 'swipeUntil', direction, locator: byText(value), timeout: 5000 })
  const { driver, state } = shopDriver()
  assert.equal((await until(driver, 'up', 'Row 30')).status, 'ok')
  const y = 200 + 29 * 100 - state.offset + 50
  assert.ok(y > 200 && y < 1700, `ended at ${y}`)
  assert.match((await until(driver, 'up', 'Row 1')).message, /Swiped "rows" up until it ended/)
})

test('in web content, moves a row that something overlaps to the middle before tapping it', async () => {
  const web = { header: undefined, listLayer: undefined }
  // shop() would fill in a default for undefined, so take the numbers away afterwards, as web content does.
  const { driver, state } = shopDriver(web)
  const { observe } = driver
  driver.observe = async () => {
    const screen = await observe()
    for (const child of screen.roots[0].children) delete child.layer
    return screen
  }
  assert.equal((await session(driver).handle(tap(text('row-16', 'Row 16'), 6000))).status, 'ok')
  assert.ok(state.offset > 0)
  assert.ok(taps(driver)[0][2] > 200 && taps(driver)[0][2] < 1700, `tapped at ${taps(driver)[0]}`)
  // The footer itself always has rows under it. It is tapped all the same, after one try to get it clear.
  const footer = node({ id: 'footer', testId: 'footer' })
  assert.equal((await session(driver).handle(tap(footer, 6000))).status, 'ok')
  assert.deepEqual(taps(driver)[1], ['tap', 500, 1850])
})

/** A list at its end, whose app asks a server for more and gets it after `delay` ms. */
function loadingShop({ delay, asks = true }) {
  const askedAt = Date.now()
  const { driver, state } = shopDriver({ offset: 2500 })
  const { observe } = driver
  const isAnswered = () => Date.now() - askedAt >= delay
  driver.observe = () => { if (isAnswered()) state.rows = 60; return observe() }
  let looks = 0
  driver.traffic = async () => {
    const hasAsked = asks && looks++ > 0
    return { appId: 'com.a', sentBytes: hasAsked ? 400 : 0, sentPackets: hasAsked ? 3 : 0,
      receivedBytes: hasAsked && isAnswered() ? 900 : 52, receivedPackets: hasAsked && isAnswered() ? 3 : 1 }
  }
  return driver
}
const row50 = { op: 'swipeUntil', direction: 'up', locator: byText('Row 50'), timeout: 20000 }

test('waits for a list that does not fill the screen yet, and so cannot be swiped', async () => {
  const startedAt = Date.now()
  const answers = () => Math.floor((Date.now() - startedAt) / 2800) // Each brings 10 rows, and the app asks for more at once.
  const { driver, state } = shopDriver()
  const { observe } = driver
  driver.observe = async () => {
    state.rows = Math.min(60, 10 * answers())
    const snapshot = await observe()
    if (state.rows < 30) snapshot.roots.forEach(function still(n) { delete n.swipes; n.children.forEach(still) })
    return snapshot
  }
  let looks = 0
  driver.traffic = async () => {
    const asked = looks++ ? answers() + 1 : 0
    return { appId: 'com.a', sentBytes: 400 * asked, sentPackets: 3 * asked, receivedBytes: 900 * answers(), receivedPackets: 3 * answers() }
  }
  assert.equal((await session(driver).handle({ ...row50, locator: byText('Row 25') })).status, 'ok')
})

test('waits at the end of a list for as long as the app waits for a server', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('and goes on once there is more', async () => {
      assert.equal((await session(loadingShop({ delay: 3000 })).handle(row50)).status, 'ok')
    }),
    t.test('but not when it asked for nothing', async () => {
      const response = await session(loadingShop({ delay: 3000, asks: false })).handle(row50)
      assert.match(response.message, /Nothing more loaded within 1\.\d seconds of the end. If it needs longer, set loadTimeout/)
    }),
    t.test('or for as long as the test says', async () => {
      const slow = () => loadingShop({ delay: 3000, asks: false })
      assert.equal((await session(slow()).handle({ ...row50, loadTimeout: 5000 })).status, 'ok')
      assert.equal((await session(slow(), { loadTimeout: 5000 }).handle(row50)).status, 'ok')
      assert.match((await session(loadingShop({ delay: 3000 })).handle({ ...row50, loadTimeout: 500 })).message, /within 0\.\d seconds/)
    }),
  ])
})

test('every example in the docs is one of the tests', () => {
  const read = (path) => readFileSync(`${__dirname}/../${path}`, 'utf8')
  const spec = read('cypress/e2e/examples.cy.js')
  const examples = [...read('docs/examples.md').matchAll(/```js\n([\s\S]*?)\n```/g)].map(([, code]) => code)
    .filter((code) => !code.startsWith('// cypress.config.js'))
  for (const example of examples) assert.ok(spec.includes(example), `Not in examples.cy.js:\n${example}`)
  assert.equal(examples.length, spec.match(/^(it|beforeEach)\(/gm).length)
})

test('takes a space that keeps words on one line for a space', () => {
  for (const space of [' ', '\u00a0', '\u202f']) {
    const title = node({ text: `Bienvenue${space}!` })
    for (const value of ['Bienvenue !', 'Bienvenue\u00a0!', /^Bienvenue !$/, /^Bienvenue\s!$/]) {
      assert.ok(matches(title, { by: 'text', value, exact: true }), `${JSON.stringify(title.text)} ${value}`)
    }
    assert.ok(!matches(title, { by: 'text', value: 'Bienvenue!' }))
  }
  assert.ok(matches(node({ text: 'Bienvenue\u00a0!' }), { by: 'text', value: /\u00a0/ }))
})

test('text patterns survive the trip to the plugin', () => {
  assert.deepEqual(decode(encode({ value: /a"b\/c/gi, other: [1, null] })), { value: /a"b\/c/gi, other: [1, null] })
})

test('makes the codes that RFC 6238 lists', () => {
  const secret = (length) => { // The RFC's secret, "12345678901234567890…", as authenticator apps write it.
    const bits = Array.from('1234567890'.repeat(7).slice(0, length), (c) => c.charCodeAt(0).toString(2).padStart(8, '0')).join('')
    return bits.match(/.{1,5}/g).map((five) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(five.padEnd(5, '0'), 2)]).join('')
  }
  const codes = {
    59: ['94287082', '46119246', '90693936'],
    1111111109: ['07081804', '68084774', '25091201'],
    20000000000: ['65353130', '77737706', '47863826'],
  }
  for (const [seconds, expected] of Object.entries(codes)) {
    const made = [['SHA1', 20], ['SHA256', 32], ['SHA512', 64]].map(([algorithm, length]) =>
      totp(secret(length), { digits: 8, algorithm }, seconds * 1000).code)
    assert.deepEqual(made, expected)
  }
  assert.equal(totp(secret(20), {}, 59_000).code, '287082')
  assert.equal(totp('gezd gnbv-GY3TQOJQ GEZDGNBVGY3TQOJQ==', {}, 59_000).code, '287082') // As people copy them.
  assert.equal(totp(secret(20), {}, 59_000).msLeft, 1000)
  assert.equal(totp(secret(20), { period: 60 }, 59_000).msLeft, 1000)
  assert.throws(() => totp('SECRET-018', {}), (error) => /not valid/.test(error.message) && !/018/.test(error.message))
  assert.throws(() => totp('', {}), /not valid/)
  assert.throws(() => totp('12345678901234567890', {}), /base32-encoded first/) // The RFC's own secret, not encoded.
  assert.throws(() => totp('ABCD', { digits: 3 }), /digits/)
})

test('waits for the next code when this one is about to expire', async () => {
  const startedAt = Date.now()
  const code = await freshTotp('GEZDGNBVGY3TQOJQ', { period: 2, minSecondsLeft: 1.9 })
  const { code: now, msLeft } = totp('GEZDGNBVGY3TQOJQ', { period: 2 })
  assert.equal(code, now)
  assert.ok(msLeft > 1700 && Date.now() - startedAt < 2100)
  await assert.rejects(freshTotp('GEZDGNBVGY3TQOJQ', { minSecondsLeft: 30 }), /minSecondsLeft/)
})

test('takes back a location and files when the next test starts', async () => {
  const driver = fakeDriver([{ roots: [node()] }])
  const subject = session(driver, { appId: 'com.example', projectRoot: __dirname })
  const paris = { latitude: 48.8584, longitude: 2.2945 }
  const names = () => driver.calls.splice(0).map(([name, value]) => (name === 'setLocation' ? `${name} ${!!value}` : name))
  await subject.handle({ op: 'launchApp', isolate: 'one' })
  await subject.handle({ op: 'setLocation', location: paris, isolate: 'one' })
  await subject.handle({ op: 'addFile', path: 'unit.test.js', isolate: 'one' })
  await subject.handle({ op: 'launchApp', isolate: 'one' })
  assert.deepEqual(names(), ['connect', 'launchApp', 'setLocation true', 'addFile', 'launchApp'])
  await subject.handle({ op: 'setLocation', location: paris, isolate: 'two' }) // Before the test launches its app.
  await subject.handle({ op: 'launchApp', isolate: 'two' })
  assert.deepEqual(names(), ['setLocation false', 'removeAddedFiles', 'setLocation true', 'launchApp'])
})

test('explains a location or file that cannot be used', async () => {
  const say = async (request, extra) => (await session(fakeDriver([{ roots: [] }], extra)).handle(request)).message
  assert.match(await say({ op: 'setLocation', location: { latitude: 91, longitude: 0 } }), /latitude from -90 to 90/)
  assert.match(await say({ op: 'setLocation', location: {} }), /latitude/)
  assert.match(await say({ op: 'addFile', path: 'missing.png' }), /no file at \/project\/missing\.png/)
  assert.match(await say({ op: 'setLocation', location: { latitude: 1, longitude: 1 } }, { setLocation: undefined }), /does not support/)
})

test('reads Flutter the way it looks: labels are text, and names belong to the field or button inside', () => {
  let id = 0
  const el = (name, extra = {}, children = []) =>
    ({ id: String(id++), class: `android.${name}`, package: 'p', bounds: [0, 0, 900, 200], children, ...extra })
  const field = (extra) => el('widget.EditText', { editable: true, clickable: true, bounds: [40, 90, 800, 50], ...extra })
  const read = (child, isFlutter = true) => {
    const all = []
    const visit = (node) => { all.push(node); node.children.forEach(visit) }
    visit(toMobileTree(el('widget.FrameLayout', { layer: 1 }, [child]), false, isFlutter))
    return all.slice(1).map(({ role, testId, text, label, placeholder }) => ({ role, testId, text, label, placeholder }))
  }
  const none = { role: undefined, testId: undefined, text: undefined, label: undefined, placeholder: undefined }
  assert.deepEqual(read(el('view.View', { label: 'Welcome' })), [{ ...none, text: 'Welcome', label: 'Welcome' }])
  assert.deepEqual(read(el('view.View', { label: 'Welcome' }), false), [{ ...none, label: 'Welcome' }])

  const wrapped = el('view.View', { clickable: true, resourceId: 'email', label: 'Email' }, [field({ text: 'a@b.c' }), el('view.View', { clickable: true })])
  assert.deepEqual(read(wrapped).slice(0, 2), [{ ...none, role: 'button' }, { ...none, role: 'textbox', testId: 'email', label: 'Email', text: 'a@b.c' }])
  assert.deepEqual(read(field({ hint: 'Digits', bounds: [0, 0, 900, 200] })), [{ ...none, role: 'textbox', placeholder: 'Digits' }])
  assert.deepEqual(read({ ...field({ hint: 'Digits' }), children: [field({ resourceId: 'digits', text: '6' })] }),
    [none, { ...none, role: 'textbox', testId: 'digits', text: '6', placeholder: 'Digits' }])

  const tooltip = el('view.View', { label: 'Favorites' }, [el('widget.Button', { clickable: true })])
  assert.deepEqual(read(tooltip), [none, { ...none, role: 'button', text: 'Favorites', label: 'Favorites' }])
  // The names of a form with two fields, of a card with a button in it, and of a list stay where they are.
  const form = el('view.View', { resourceId: 'form', label: 'Sign in' }, [field(), field()])
  assert.deepEqual(read(form).map((node) => node.testId), ['form', undefined, undefined])
  const card = el('view.View', { label: 'Milk', clickable: true }, [el('widget.Button', { clickable: true })])
  assert.deepEqual(read(card).map((node) => node.label), ['Milk', undefined])
  const list = el('widget.ScrollView', { label: 'Search', swipes: ['up'] }, [field()])
  assert.deepEqual(read(list).map((node) => node.label), ['Search', undefined])
  // A web page inside the app is described like any other web page.
  assert.deepEqual(read(el('webkit.WebView', {}, [el('view.View', { label: 'Logo' })])).at(-1), { ...none, label: 'Logo' })
})

test('does not try to move a button out from under the layer that closes its dialog', async () => {
  const dialog = node({ id: 'dialog', bounds: [0, 600, 1000, 800], swipes: ['up', 'down'], children: [node({ id: 'ok', label: 'OK', clickable: true, bounds: [100, 900, 800, 100] })] })
  const barrier = node({ id: 'barrier', label: 'Dismiss', clickable: true, bounds: [0, 0, 1000, 2000] })
  const driver = fakeDriver([{ roots: [node({ id: 'root', bounds: [0, 0, 1000, 2000], children: [dialog, barrier] })] }])
  assert.equal((await session(driver).handle(tap(node({ id: 'ok', label: 'OK' })))).status, 'ok')
  assert.deepEqual(driver.calls.map(([name]) => name).filter((name) => name !== 'connect'), ['tap'])
})

test('types into a field that its own keyboard hides, then brings it into view, without a second tap', async () => {
  const field = (y, extra) => node({ id: 'field', role: 'textbox', text: '30', bounds: [100, y, 800, 100], ...extra })
  const page = (height, children) => ({ roots: [node({ id: 'page', swipes: ['up'], bounds: [0, 0, 1000, height], children })] })
  const keyboard = [0, 1200, 1000, 800]
  const target = { id: 'field', text: '30', editable: true }
  const run = async (hidden, action = { kind: 'type', keys: [{ text: 'a' }] }) => {
    const driver = fakeDriver([], {
      observe: async () => {
        const did = (name) => driver.calls.some(([call]) => call === name)
        const now = !did('tap') ? page(2000, [field(1700)]) : !did('swipe') ? hidden : { ...page(1200, [field(500, { focused: true })]), keyboard }
        return { hash: String(Math.random()), screen: { width: 1000, height: 2000, scale: 2 }, ...now }
      },
    })
    const { status } = await session(driver).handle({ op: 'act', action, target, timeout: 2500 })
    const keys = driver.calls.slice(1).map(([name, value]) => (name === 'pressKey' ? value : name))
    return [status, keys.join()]
  }
  const covered = { ...page(1200, []), keyboard }
  assert.deepEqual(await run(covered), ['ok', 'tap,end,typeText,swipe'])
  assert.deepEqual(await run(covered, { kind: 'clear' }), ['ok', 'tap,end,backspace,backspace,swipe'])
  assert.deepEqual(await run(covered, { kind: 'paste' }), ['ok', 'tap,end,paste,swipe'])
  // The app moved it up by itself.
  assert.deepEqual(await run({ ...page(1200, [field(900, { focused: true })]), keyboard }), ['ok', 'tap,moveCursorToEnd,typeText'])
  // The tap opened a screen with a field of its own, or another screen, or no keyboard at all.
  assert.deepEqual(await run({ ...page(1200, [node({ id: 'search', role: 'textbox', focused: true })]), keyboard }), ['error', 'tap'])
  assert.deepEqual(await run({ roots: [node({ id: 'other', swipes: ['up'] })], keyboard }), ['error', 'tap'])
  assert.deepEqual(await run(page(2000, [])), ['error', 'tap'])
})

test('does not trust a Flutter field that says it has focus without a keyboard', async () => {
  const read = (hasKeyboard) => toMobileTree({
    id: '1', class: 'android.widget.EditText', package: 'p', bounds: [0, 0, 900, 100], editable: true, focused: true,
  }, hasKeyboard, true)
  assert.deepEqual([read(true).focused, read(true).maybeFocused], [true, undefined])
  assert.deepEqual([read(false).focused, read(false).maybeFocused], [false, true])

  // So it is tapped, and typing waits for the keyboard.
  const claims = node({ role: 'textbox', maybeFocused: true })
  const screens = [...Array(8)].map(() => ({ roots: [claims] }))
  let keyboardAtTyping
  const driver = fakeDriver([], {
    observe: async () => {
      const isOpen = driver.calls.some(([name]) => name === 'tap') && screens.pop() === undefined
      return { hash: String(Math.random()), screen: { width: 1000, height: 2000, scale: 2 }, keyboard: (keyboardAtTyping = isOpen) ? [0, 1200, 1000, 800] : undefined, roots: [isOpen ? node({ role: 'textbox', focused: true }) : claims] }
    },
    typeText: async () => { driver.calls.push(['typeText', keyboardAtTyping]) },
  })
  await session(driver).handle({ op: 'act', action: { kind: 'type', keys: [{ text: 'a' }] }, target: { id: '1-a', editable: true }, timeout: 2500 })
  assert.deepEqual(driver.calls.filter(([name]) => name === 'typeText'), [['typeText', true]])
})

test('shows the camera a picture until the next test, where the device can', async () => {
  const driver = fakeDriver([{ roots: [node()] }])
  const subject = session(driver)
  const picture = Buffer.from('a picture')
  await subject.handle({ op: 'setCamera', picture: picture.toString('base64'), isolate: 'one' })
  await subject.handle({ op: 'back', isolate: 'one' })
  await subject.handle({ op: 'back', isolate: 'two' })
  assert.deepEqual(driver.calls.slice(1), [['setCamera', picture], ['back'], ['setCamera'], ['back']])
  const without = session(fakeDriver([{ roots: [node()] }], { setCamera: undefined }))
  assert.match((await without.handle({ op: 'setCamera', picture: '' })).message, /does not support it/)
})

test('sees a request after connections that carried nothing', async () => {
  // Sent and received, in bytes and packets, as an app did that opened three connections and then asked for a page.
  const counts = [[0, 0, 0, 0], [140, 3, 84, 2], [280, 6, 168, 4], [396, 8, 434, 6], [536, 11, 518, 8], [857, 14, 602, 10], [897, 15, 766, 11], [1118, 16, 806, 12]]
  const driver = { traffic: async () => {
    const [sentBytes, sentPackets, receivedBytes, receivedPackets] = counts.shift()
    return { appId: 'com.a', sentBytes, sentPackets, receivedBytes, receivedPackets }
  } }
  const watch = new TrafficWatch(driver)
  const waiting = []
  while (counts.length) { await watch.look(); waiting.push(watch.isWaiting) }
  assert.deepEqual(waiting, [false, false, false, false, false, true, false, true])
})

test('goes offline until the next test, where the device can', async () => {
  const driver = fakeDriver([{ roots: [node()] }])
  const subject = session(driver)
  await subject.handle({ op: 'setOffline', isOffline: true, isolate: 'one' })
  await subject.handle({ op: 'back', isolate: 'two' })
  assert.deepEqual(driver.calls.slice(1), [['setOffline', true], ['setOffline', false], ['back']])
  const without = session(fakeDriver([{ roots: [node()] }], { setOffline: undefined }))
  assert.match((await without.handle({ op: 'setOffline', isOffline: true })).message, /does not support it/)
})

test('does not go offline on a device that is connected over the network', async () => {
  for (const serial of ['192.168.1.20:5555', 'adb-R58M123-abcdef._adb-tls-connect._tcp']) {
    const driver = new AndroidDriver()
    const commands = []
    driver.adb = { serial, shell: async (command) => { commands.push(command); return '' } }
    await assert.rejects(driver.setOffline(true), /cut it off from Cypress too/)
    await driver.setOffline(false)
    assert.deepEqual(commands, [])
  }
})

test('takes the fingerprint away and closes the notifications for the next test, where the device can', async () => {
  const driver = fakeDriver([{ roots: [node()] }])
  const subject = session(driver)
  await subject.handle({ op: 'addFingerprint', isolate: 'one' })
  await subject.handle({ op: 'touchFingerprint', isMatch: false, timeout: 900, isolate: 'one' })
  await subject.handle({ op: 'openNotifications', isolate: 'one' })
  await subject.handle({ op: 'back', isolate: 'two' })
  assert.deepEqual(driver.calls.slice(1, 4), [['addFingerprint'], ['touchFingerprint', false, 900], ['openNotifications']])
  assert.deepEqual(driver.calls.slice(4).map(([name]) => name).sort(), ['back', 'closeNotifications', 'removeFingerprint'])
  for (const op of ['addFingerprint', 'touchFingerprint', 'openNotifications']) {
    const without = session(fakeDriver([{ roots: [node()] }], { [op]: undefined }))
    assert.match((await without.handle({ op })).message, /does not support it/)
  }
})

test('never simulates a fingerprint on a device that has a real one, because that would delete it', async () => {
  const fingerprints = (serial, count) => {
    const driver = new AndroidDriver()
    const calls = []
    driver.helper = { call: async (op, args) => { calls.push(args ? [op, args.match] : op); return op === 'fingerprints' ? count : true } }
    driver.adb = {
      serial, run: async (args) => { calls.push(args.slice(1).join(' ')); return 'OK' },
      shell: async () => 'Current operation: {[40] a.FingerprintAuthenticationClient, owner=app}, State: 2',
    }
    return { driver, calls }
  }
  const phone = fingerprints('R58M123', 1)
  await assert.rejects(phone.driver.addFingerprint(), /real fingerprint on it, which a simulated one would delete/)
  await phone.driver.removeFingerprint() // What the next test does first.
  assert.deepEqual(phone.calls, ['fingerprints'])

  const emulator = fingerprints('emulator-5554', 1)
  await assert.rejects(emulator.driver.touchFingerprint(true, 0), /Call cy.mobile.addFingerprint\(\) first/)
  await emulator.driver.addFingerprint()
  await emulator.driver.touchFingerprint(true, 0)
  await emulator.driver.touchFingerprint(false, 0)
  await emulator.driver.removeFingerprint()
  assert.deepEqual(emulator.calls, ['fingerprints', 'finger touch 1', 'finger remove', 'finger touch 9', 'finger remove'])

  const old = fingerprints('R58M123', 0)
  old.driver.helper.call = async (op) => { if (op === 'fingerprints') return 0; throw new Error('needs Android 12') }
  await assert.rejects(old.driver.addFingerprint(), /needs Android 12/)
  await old.driver.removeFingerprint() // Does not fail the next test too.

  const empty = fingerprints('R58M123', 0)
  await empty.driver.addFingerprint()
  await empty.driver.touchFingerprint(true, 0)
  await empty.driver.removeFingerprint()
  assert.deepEqual(empty.calls, ['fingerprints', 'addFingerprint', ['touchFingerprint', true], 'removeFingerprint'])
})

test('reads which network apps use', () => {
  const line = (state) => `Active default network: 103\n  NetworkAgentInfo{network{103}  ni{WIFI CONNECTED extra: } Score(Policies : EVER_VALIDATED${state} ; KeepConnected : 0)`
  assert.deepEqual(parseNetwork(line('&IS_VALIDATED')), { type: 'WIFI', isValidated: true })
  assert.deepEqual(parseNetwork(line('')), { type: 'WIFI', isValidated: false }) // It was once, but is not now.
  assert.equal(parseNetwork('Active default network: none'), undefined)
  assert.throws(() => parseNetwork(''), /does not say/)
})

test('starts apps in the language of the launch, then of the plugin, then of the device', async () => {
  const launched = async (options, ...launches) => {
    const driver = fakeDriver([{ roots: [node()] }])
    const subject = session(driver, { appId: 'app', ...options })
    for (const [isolate, launch] of launches) await subject.handle({ op: 'launchApp', options: launch, isolate })
    return driver.calls.filter(([name]) => name === 'launchApp').map(([, , { language }]) => language)
  }
  assert.deepEqual(await launched({}, ['one', { language: 'pt-br' }], ['one'], ['two', { clearState: false }], ['two']), ['pt-BR', undefined, '', undefined])
  assert.deepEqual(await launched({ language: 'fr' }, ['one'], ['one'], ['one', { language: 'de' }], ['two']), ['fr', undefined, 'de', 'fr'])
  assert.deepEqual(await launched({}, ['one'], ['two']), [undefined, undefined]) // Leaves a language that people chose themselves.
})

test('says when a language does not exist', () => {
  assert.deepEqual(['fr', 'pt-br', 'zh-hant', 'zh-Hans-CN', 'en-XA'].map(languageTag), ['fr', 'pt-BR', 'zh-Hant', 'zh-Hans-CN', 'en-XA'])
  for (const wrong of ['french', 'xx-YY', 'fr_FR', 'nonsense', '-', 'und']) assert.throws(() => languageTag(wrong), /is not a language/, wrong)
})

test('leaves the camera of a real device alone, also afterwards', async () => {
  const driver = new AndroidDriver()
  const console = []
  driver.adb = { serial: 'R58M123', shell: async () => '', run: async (args) => { console.push(args); return 'OK' } }
  await assert.rejects(driver.setCamera(Buffer.from('a picture')), /only works on emulators/)
  await driver.setCamera() // What the next test does first.
  assert.deepEqual(console, [])
})

test('sends the camera picture again when an app opens the camera, until it is taken away', async () => {
  const driver = new AndroidDriver()
  const log = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill() {} })
  const sent = []
  driver.observe = async () => ({})
  driver.adb = {
    serial: 'emulator-5554', spawnShell: () => log, shell: async (command) => command.startsWith('cat') ? 'acceleration = 0:9.8:0' : '',
    run: async (args) => { if (args[1] === 'virtualscene-image') sent.push(args[3] ? 'picture' : 'nothing'); return 'OK' },
  }
  const open = () => log.stdout.emit('data', Buffer.from('I CameraService: CameraService::connect call (PID 1 "app", camera ID 10)'))
  await driver.setCamera(Buffer.from('a picture'))
  log.stdout.emit('data', Buffer.from('I CameraService: something else'))
  assert.deepEqual(sent, ['picture'])
  open()
  await new Promise((resolve) => setTimeout(resolve, 1400))
  assert.deepEqual(sent, ['picture', 'picture', 'picture'])
  open()
  await driver.setCamera()
  await new Promise((resolve) => setTimeout(resolve, 1400))
  assert.deepEqual(sent.slice(3), ['nothing'])
})

test('moves the camera of the emulator with a recording in its own format', () => {
  // As in the recordings that come with the emulator: length, version, then type, value now and value to go to.
  const bytes = recording({ position: [1, 2, 3], rotation: [0, 0, 0] })
  assert.equal(bytes.readUInt32BE(0), bytes.length - 4)
  const one = '0a0c0000803f0000004000004040'
  assert.equal(bytes.toString('hex', 4, 6 + 2 + 2 + 2 + 16 + 16), `0802125c1222080012` + `0e${one}1a0e${one}`)
  assert.equal(bytes.toString('hex').slice(-40), '12120806' + '12060a0400507d44' + '1a060a0400507d44')

  // It turns with the screen and stays above the same spot.
  const [upright, turned] = [abovePicture(0), abovePicture(1)]
  assert.equal(turned.rotation[2] - upright.rotation[2], 90)
  assert.equal(turned.position[1], upright.position[1])
  const distance = ({ position: [x, , z] }) => Math.hypot(x + 2.205, z - 3.949).toFixed(6)
  assert.equal(distance(turned), distance(upright))
})

test('puts the emulator back the way it was held', () => {
  const rotation = (answer) => startPose(answer).rotation.map((degrees) => Math.round(degrees * 100) / 100 + 0)
  assert.deepEqual(rotation('acceleration = 0:9.77631:0.812349\nOK'), [-4.75, 0, 0])
  assert.deepEqual(rotation('acceleration = -9.81:0:0\nOK'), [0, 0, -90])
  assert.deepEqual(rotation('acceleration = 0:0:9.81\nOK'), [0, 0, 0]) // It lay on its back, so there is no telling.
  assert.deepEqual(rotation(''), [0, 0, 0])
})

describe('cypress-native', { concurrency: 12 }, () => tests.forEach((args) => it(...args)))
