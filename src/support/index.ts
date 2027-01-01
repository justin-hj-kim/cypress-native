import type { GeoLocation, HideKey, LaunchOptions, Orientation, SwipeDirection } from '../driver/types'
import { describe, describeArguments, matches, methodName, type Locator, type Match, type TextOptions } from '../locator'
import { TOTP_TASK, type ElementAction, type Request } from '../protocol'
import type { TotpOptions } from '../totp'
import { connect, requireFresh, send, startPolling, stopPolling } from './client'
import { parseKeys } from './keys'
import { toCameraPicture } from './picture'
import { currentElement, layoutSize, markTouch, mirroredElements, nodeOf, targetOf } from './mirror'

type Role = 'button' | 'textbox' | 'checkbox' | 'switch' | 'radio' | 'img' | 'slider' | 'progressbar' | 'combobox' |
  'list' | 'grid' | 'heading'
type Element = Cypress.Chainable<JQuery<HTMLElement>>
type Timeout = { timeout?: number }
/** autoSwipe: false leaves the page where it is, whatever the plugin options say. */
type FindOptions = Timeout & { autoSwipe?: boolean }
/** force: true touches the element even if something covers it. */
type ActOptions = Timeout & { autoSwipe?: boolean; force?: boolean }
/** loadTimeout: how long the end of the list may take to load more, in milliseconds. */
type SwipeUntilOptions = Timeout & { loadTimeout?: number }
type SwipeOptions = { distance?: number; durationMs?: number }
/** The element to swipe to, described like the cy.mobile.getBy commands do. */
export type SwipeTarget = { exact?: boolean } &
  ({ text: Match } | { testId: string } | { label: Match } | { placeholder: Match } | { role: Role; name?: Match })
type Located = JQuery<HTMLElement> & { mobileLocator?: Locator }

export interface MobileCommands {
  /** Starts the app, or the one set as "appId" in the plugin options. */
  launchApp(appId?: string, options?: LaunchOptions): Cypress.Chainable<void>
  launchApp(options: LaunchOptions): Cypress.Chainable<void>
  /** Installs an .apk file, or updates the app and keeps its data. The path is relative to the project. */
  installApp(path: string): Cypress.Chainable<void>
  /** Removes the app, or the one set as "appId" in the plugin options. Never just whichever app is showing. */
  uninstallApp(appId?: string): Cypress.Chainable<void>
  /** Closes the app, or the one set as "appId" in the plugin options. Never just whichever app is showing. */
  terminateApp(appId?: string): Cypress.Chainable<void>
  /** Opens a link or deep link on the device. */
  openUrl(url: string): Cypress.Chainable<void>
  getByTestId(testId: string, options?: FindOptions): Element
  /** Matches part of the text, like cy.contains(). Pass { exact: true } for the whole text. */
  getByText(text: Match, options?: TextOptions & FindOptions): Element
  getByLabel(label: Match, options?: TextOptions & FindOptions): Element
  getByPlaceholder(placeholder: Match, options?: TextOptions & FindOptions): Element
  getByRole(role: Role, options?: { name?: Match } & TextOptions & FindOptions): Element
  /**
   * Swipes the main list or page. The direction is the way the finger moves: "up" shows what is further down.
   * `distance` is the part of the list to move by, 0 to 1.
   */
  swipe(direction: SwipeDirection, options?: SwipeOptions): Cypress.Chainable<void>
  /** Swipes the main list or page until the element can be touched, or the list ends. Yields the element. */
  swipeUntil(direction: SwipeDirection, target: SwipeTarget, options?: SwipeUntilOptions): Element
  /** Turns the device. Each test starts in portrait again. */
  rotate(orientation: Orientation): Cypress.Chainable<void>
  /** Tells apps that the device is there, until the next test. Works for apps that may use the location. */
  setLocation(location: GeoLocation): Cypress.Chainable<void>
  /**
   * Puts a file on the device for the app to pick: photos and videos with the camera's, anything else in Downloads.
   * The path is relative to the project. The next test starts without it.
   */
  addFile(path: string): Cypress.Chainable<void>
  /** Shows a picture from your project to the back camera, such as a QR code. Emulators only. */
  setCamera(path: string): Cypress.Chainable<void>
  /** Cuts the device off from every network, or connects it again with `false`. The next test starts online. */
  setOffline(isOffline?: boolean): Cypress.Chainable<void>
  /** Gives the device a fingerprint, for apps that let people sign in with one. The next test starts without it. */
  addFingerprint(): Cypress.Chainable<void>
  /** Waits until an app asks for a fingerprint, then touches the sensor. `{ match: false }` is a finger it doesn't know. */
  touchFingerprint(options?: { match?: boolean; timeout?: number }): Cypress.Chainable<void>
  /** Opens the list of notifications, to find and tap them like anything else. */
  openNotifications(): Cypress.Chainable<void>
  /** Yields the code that an authenticator app would show for this secret. */
  totp(secret: string, options?: TotpOptions): Cypress.Chainable<string>
  back(): Cypress.Chainable<void>
  home(): Cypress.Chainable<void>
  /** Presses back to hide the keyboard, if it is showing. Pass another `key` for apps where that does not work. */
  hideKeyboard(options?: { key?: HideKey }): Cypress.Chainable<void>
  /** Saves a full-size picture of the device in the screenshots folder. */
  screenshot(name: string): Cypress.Chainable<void>
}

declare global {
  namespace Cypress {
    interface Chainable<Subject = any> {
      /** Commands for the native app on the connected device. */
      mobile: MobileCommands
      /** Taps an element on the device. .click() does the same. */
      tap(options?: ActOptions): Chainable<JQuery<HTMLElement>>
      /** Two quick taps on the same spot, for example to like or zoom a photo. .dblclick() does the same. */
      doubleTap(options?: ActOptions): Chainable<JQuery<HTMLElement>>
      longPress(options?: ActOptions & { durationMs?: number }): Chainable<JQuery<HTMLElement>>
      /** Swipes across this element, for example a row of cards ("left") or a list inside a page. */
      swipe(direction: SwipeDirection, options?: ActOptions & SwipeOptions): Chainable<JQuery<HTMLElement>>
      /** Swipes this list until the element inside it can be touched, or the list ends. Yields that element. */
      swipeUntil(direction: SwipeDirection, target: SwipeTarget, options?: SwipeUntilOptions): Chainable<JQuery<HTMLElement>>
      /** Copies all of the element's text to the device's clipboard. */
      copy(options?: { timeout?: number }): Chainable<JQuery<HTMLElement>>
      /** Pastes the device's clipboard into a text field, after what it already holds. */
      paste(options?: { timeout?: number }): Chainable<JQuery<HTMLElement>>
      mobileFind(locator: unknown, options?: { timeout?: number }): Chainable<JQuery<HTMLElement>>
      mobileSeek(locator: unknown, options?: FindOptions): Chainable<void>
      mobileSwipeUntil($within: unknown, direction: SwipeDirection, locator: unknown, options?: SwipeUntilOptions): Chainable<void>
      mobileTotp(secret: string, options?: TotpOptions): Chainable<string>
      mobileRequest(name: string, message: string, request: unknown): Chainable<void>
    }
  }
}

const DEVICE_REQUEST_TIMEOUT = 60_000
/** Enough for an emulator to start and an app to install. */
const LAUNCH_TIMEOUT = 330_000
const SWIPE_DISTANCE = 0.7
const CLOSED_KEYBOARD = '(may have only closed the keyboard. If so, call cy.mobile.hideKeyboard() before it)'
const ANSWER_MARGIN = 10_000
/** Allowed per key, on top of that. A device types about 30 a second. */
const KEY_MS = 150
/** More than any search may take, since the plugin decides when to stop. */
const SEARCH_TIMEOUT = 330_000
const SWIPE_UNTIL_TIMEOUT = 60_000

/** Changes with every test, retry and rerun. */
let currentTest = 'first'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// ---- Finding elements ----

function find(locator: Locator): Located {
  const found = mirroredElements().filter((element) => matches(nodeOf(element)!, locator))
  const $found = Cypress.$(found) as unknown as Located
  $found.mobileLocator = locator
  // Cypress uses this in "Expected to find element: ..." messages.
  Object.assign($found, { selector: describe(locator) })
  return $found
}

Cypress.Commands.addQuery('mobileFind', function (locator: unknown, options: Timeout = {}) {
  const wanted = locator as Locator
  invocationStack()
  const log = Cypress.log({ name: methodName(wanted), message: describeArguments(wanted), type: 'parent' })
  if (options.timeout !== undefined) this.set('timeout', options.timeout)
  startPolling()
  const startedAt = performance.now()
  return () => {
    requireFresh(startedAt)
    const $found = find(wanted)
    log?.set({
      $el: $found,
      consoleProps: () => ({ Found: $found.length, Elements: $found.toArray().map((element) => nodeOf(element)) }),
    } as Partial<Cypress.LogConfig>)
    return $found
  }
})

// ---- Swiping to elements ----

/** What the assertions right after the query being prepared for expect. */
function expectations(): { absent: boolean; visible: boolean } {
  const query = (cy as any).state('current').get('next')
  const asked: unknown[][] = []
  for (let next = query?.get('next'); next && next.get('chainerId') === query.get('chainerId'); next = next.get('next')) {
    if (next.get('type') === 'assertion') asked.push(next.get('args'))
    else if (!next.get('query')) break
  }
  return {
    // A function may well expect nothing to be there, so do not go and look for it.
    absent: asked.some(([what, value]) => typeof what === 'function' || /^not\.(exist|be\.visible)$/.test(String(what)) ||
      (/^have\.length$/.test(String(what)) && value === 0)),
    visible: asked.some(([what]) => what === 'be.visible'),
  }
}

/** Runs before a query. Usually the element is there and this ends at once. Otherwise it may swipe to it. */
Cypress.Commands.add('mobileSeek', (value: unknown, { timeout = Cypress.config('defaultCommandTimeout') }: FindOptions = {}) => {
  const locator = value as Locator
  const { absent, visible } = expectations()
  if (absent) return
  const stack = invocationStack()
  const seek = async (): Promise<void> => {
    const startedAt = performance.now()
    const first = await send({ op: 'find', locator, visible, timeout })
    if (first.status !== 'ok' || first.next !== 'swipe') return // The query reports what is wrong.
    const log = Cypress.log({ name: 'swipe', message: `to find ${describe(locator)}`, autoEnd: false, type: 'parent' } as Partial<Cypress.LogConfig>)
    const remaining = Math.max(0, timeout - (performance.now() - startedAt))
    const response = await send({ op: 'search', locator, timeout: remaining })
    if (response.status === 'error') throw failure(response.message, log, stack)
    log.snapshot().end()
  }
  cy.wrap(seek(), { log: false, timeout: timeout + SEARCH_TIMEOUT })
})

Cypress.Commands.add('mobileSwipeUntil', (
  $within: unknown, direction: SwipeDirection, value: unknown, { timeout = SWIPE_UNTIL_TIMEOUT, loadTimeout }: SwipeUntilOptions = {},
) => {
  const locator = value as Locator
  const stack = invocationStack()
  const $list = $within ? requireMirrored($within, 'swipeUntil') : undefined
  const log = Cypress.log({
    name: 'swipeUntil', message: `${direction}, ${describe(locator)}`, autoEnd: false, type: $list ? 'child' : 'parent',
  } as Partial<Cypress.LogConfig>)
  if ($list && $list.length !== 1) throw failure(`cy.swipeUntil() needs exactly one list, but got ${$list.length}.`, log, stack)
  const run = async (): Promise<void> => {
    const within = $list && targetOf(nodeOf($list[0])!)
    const response = await send({ op: 'swipeUntil', within, direction, locator, timeout, loadTimeout })
    if (response.status === 'error') throw failure(response.message, log, stack)
    if (response.status === 'gone') throw failure('cy.swipeUntil() lost the list: it is no longer on the screen.', log, stack)
    startPolling()
    log.snapshot().end()
  }
  cy.wrap(run(), { log: false, timeout: timeout + SEARCH_TIMEOUT })
})

function toLocator(target: SwipeTarget): Locator {
  const { exact } = target
  if ('testId' in target) return { by: 'testId', value: target.testId }
  if ('role' in target) return { by: 'role', value: target.role, name: target.name, exact }
  if ('text' in target) return { by: 'text', value: target.text, exact }
  if ('label' in target) return { by: 'label', value: target.label, exact }
  if ('placeholder' in target) return { by: 'placeholder', value: target.placeholder, exact }
  throw misuse("swipeUntil() needs an element to look for, such as { text: 'Order 30' } or { testId: 'order-30' }.")
}

function swipeUntil($within: unknown, direction: SwipeDirection, target: SwipeTarget, options?: SwipeUntilOptions): Element {
  const locator = toLocator(target ?? {})
  cy.mobileSwipeUntil($within, direction, locator, options)
  return cy.mobileFind(locator)
}

// ---- Acting on elements ----

const urlIn = (stack = '') => /https?:\/\/[^\s)]+?(?=:\d+:\d+)/.exec(stack)?.[0]
const OWN_BUNDLE = urlIn(new Error().stack)

/** Where the test called us. Skips our own frames, so code frames show the test and not this package. */
function invocationStack(): string | undefined {
  const current = (cy as any).state?.('current')
  const stack = current?.get?.('userInvocationStack') as string | undefined
  if (!stack || !OWN_BUNDLE) return stack
  const lines = stack.split('\n').filter((line) => !line.includes(OWN_BUNDLE))
  if (!urlIn(lines.join('\n'))) return stack
  current.set('userInvocationStack', lines.join('\n')) // Cypress uses this for its own errors.
  return lines.join('\n')
}

function misuse(message: string): Error {
  const error = new Error(message)
  const stack = invocationStack()
  if (stack) error.stack = `Error: ${message}\n${stack}`
  return error
}

/** Points a failure at the line in the test and at our own row in the command log, not at internals. */
function failure(message: string, log: Cypress.Log, stack?: string): Error {
  const error = new Error(message)
  if (stack) error.stack = `Error: ${message}\n${stack}`
  return Object.assign(error, { onFail: (reported: Error) => (log as any).error(reported) })
}

function act(
  $subject: Located, name: string, message: string, action: ElementAction, options: ActOptions = {},
): Cypress.Chainable<JQuery<HTMLElement>> {
  const timeout = options.timeout ?? Cypress.config('defaultCommandTimeout')
  const stack = invocationStack()
  const what = $subject.mobileLocator ? describe($subject.mobileLocator) : 'the element'
  const log = Cypress.log({ name, message, $el: $subject, autoEnd: false, type: 'child' } as Partial<Cypress.LogConfig>)
  if ($subject.length !== 1) {
    throw failure(`cy.${name}() needs exactly one element, but ${what} matched ${$subject.length}. ` +
      'Make it more specific, or pick one with .first() or .eq().', log, stack)
  }

  const run = async (): Promise<JQuery<HTMLElement>> => {
    const deadline = performance.now() + timeout
    let element = $subject[0]
    const { bounds: [x, y, width, height] } = nodeOf(element)!
    const removeMark = markTouch([x + width / 2, y + height / 2])
    log.snapshot('before')
    removeMark()
    for (;;) {
      const remaining = Math.max(0, deadline - performance.now())
      const response = await send({
        op: 'act', target: targetOf(nodeOf(element)!), action, timeout: remaining, autoSwipe: options.autoSwipe, force: options.force,
      })
      if (response.status === 'ok') {
        if (response.closedKeyboard) log.set('message', [message, CLOSED_KEYBOARD].filter(Boolean).join(' '))
        log.snapshot('after').end()
        return Cypress.$(currentElement(element)) as unknown as JQuery<HTMLElement>
      }
      const fail = (reason: string) =>
        failure(`cy.${name}() could not act on ${what} within ${timeout} ms: ${reason}.`, log, stack)
      if (response.status === 'error') throw fail(response.message)

      // The screen changed since the query ran. Look again, as Cypress does for a re-rendered page.
      const $again = $subject.mobileLocator && find($subject.mobileLocator)
      if ($again?.length === 1) element = $again[0]
      if (performance.now() >= deadline) throw fail('it is no longer on the screen, or keeps changing')
      if ($again?.length !== 1) {
        await pause(50)
        await send({ op: 'observe' })
      }
    }
  }
  const keys = action.kind === 'type' ? action.keys.reduce((sum, key) => sum + ('text' in key ? key.text.length : 1), 0) : 0
  return cy.wrap(run(), { log: false, timeout: timeout + ANSWER_MARGIN + keys * KEY_MS })
}

const isMirrored = ($subject: unknown): $subject is Located => !!nodeOf(($subject as JQuery | undefined)?.[0])

function requireMirrored($subject: unknown, name: string): Located {
  if (isMirrored($subject)) return $subject
  throw misuse(`cy.${name}() works on elements found with cy.mobile, such as cy.mobile.getByText().`)
}

Cypress.Commands.add('tap', { prevSubject: true }, ($subject, options) =>
  act(requireMirrored($subject, 'tap'), 'tap', '', { kind: 'tap' }, options))

Cypress.Commands.add('doubleTap', { prevSubject: true }, ($subject, options) =>
  act(requireMirrored($subject, 'doubleTap'), 'doubleTap', '', { kind: 'doubleTap' }, options))

Cypress.Commands.add('longPress', { prevSubject: true }, ($subject, { durationMs = 800, ...options } = {}) =>
  act(requireMirrored($subject, 'longPress'), 'longPress', '', { kind: 'longPress', durationMs }, options))

Cypress.Commands.add('swipe', { prevSubject: true }, ($subject, direction, { distance = SWIPE_DISTANCE, durationMs, ...options } = {}) =>
  act(requireMirrored($subject, 'swipe'), 'swipe', direction, { kind: 'swipe', direction, distance, durationMs }, options))

Cypress.Commands.add('swipeUntil', { prevSubject: true }, ($subject, direction, target, options) =>
  swipeUntil($subject, direction, target, options))

Cypress.Commands.add('copy', { prevSubject: true }, ($subject, options) =>
  act(requireMirrored($subject, 'copy'), 'copy', '', { kind: 'copy' }, options))

Cypress.Commands.add('paste', { prevSubject: true }, ($subject, options) =>
  act(requireMirrored($subject, 'paste'), 'paste', '', { kind: 'paste' }, options))

// The built-in commands keep working on web pages, and drive the device for elements that mirror it.
const overwrite = Cypress.Commands.overwrite as unknown as (
  name: string, fn: (original: (...args: unknown[]) => unknown, $subject: unknown, ...args: any[]) => unknown) => void

overwrite('click', (original, $subject, ...args) => {
  if (!isMirrored($subject)) return original($subject, ...args)
  return act($subject, 'click', '', { kind: 'tap' }, args.find((arg) => typeof arg === 'object'))
})

overwrite('dblclick', (original, $subject, ...args) => {
  if (!isMirrored($subject)) return original($subject, ...args)
  return act($subject, 'dblclick', '', { kind: 'doubleTap' }, args.find((arg) => typeof arg === 'object'))
})

overwrite('type', (original, $subject, text: string, options: Timeout & { parseSpecialCharSequences?: boolean } = {}) => {
  if (!isMirrored($subject)) return original($subject, text, options)
  const isPassword = nodeOf($subject[0])!.password
  const keys = parseKeys(String(text), options.parseSpecialCharSequences !== false)
  return act($subject, 'type', isPassword ? '•'.repeat(8) : String(text), { kind: 'type', keys }, options)
})

overwrite('clear', (original, $subject, options) => {
  if (!isMirrored($subject)) return original($subject, options)
  return act($subject, 'clear', '', { kind: 'clear' }, options)
})

for (const [name, wanted] of [['check', true], ['uncheck', false]] as const) {
  overwrite(name, (original, $subject, ...args) => {
    if (!isMirrored($subject)) return original($subject, ...args)
    if (nodeOf($subject[0])!.checked === wanted) return cy.wrap($subject, { log: false })
    return act($subject, name, '', { kind: 'tap' }, args.find((arg) => typeof arg === 'object'))
  })
}

// Left alone, these would act on the mirror and pass without touching the device.
const INSTEAD: Record<string, string> = {
  scrollIntoView: ' Actions swipe to the element by themselves. To swipe further, use .swipe() or .swipeUntil().',
  scrollTo: ' Use .swipe() or .swipeUntil().',
}
for (const name of ['rightclick', 'trigger', 'select', 'selectFile', 'focus', 'blur', 'submit', 'scrollIntoView', 'scrollTo']) {
  overwrite(name, (original, $subject, ...args) => {
    if (!isMirrored($subject)) return original($subject, ...args)
    throw misuse(`cy.${name}() is not supported on device elements yet.${INSTEAD[name] ?? ''}`)
  })
}

// ---- Commands for the whole device ----

Cypress.Commands.add('mobileRequest', (name: string, message: string, request: unknown) => {
  const timeout = /^(launch|install|uninstall)App$/.test(name) ? LAUNCH_TIMEOUT : DEVICE_REQUEST_TIMEOUT
  const stack = invocationStack()
  const log = Cypress.log({ name, message, autoEnd: false, type: 'parent' } as Partial<Cypress.LogConfig>)
  const body = request as Request
  if (body.op === 'setCamera') {
    cy.readFile(message, 'base64', { log: false }).then(async (file) => {
      body.picture = await toCameraPicture(file, message).catch((error) => { throw failure(`cy.mobile.${name}() failed: ${error.message}.`, log, stack) })
    })
  }
  connect().then({ timeout }, async () => {
    const response = await send(body)
    if (response.status === 'error') throw failure(`cy.mobile.${name}() failed: ${response.message}`, log, stack)
    startPolling()
    if (response.status === 'ok' && response.cleared) log.set('message', [message, 'with clean data'].filter(Boolean).join(', '))
    if (response.status === 'ok' && response.path) log.set('consoleProps', () => ({ Saved: response.path }))
  }).then(() => {
    const size = layoutSize()
    if (size && (Cypress.config('viewportWidth') !== size.width || Cypress.config('viewportHeight') !== size.height)) {
      cy.viewport(size.width, size.height, { log: false })
    }
  }).then(() => { log.snapshot().end() })
})

Cypress.Commands.add('mobileTotp', (secret: string, options?: TotpOptions) => {
  const stack = invocationStack()
  const log = Cypress.log({ name: 'totp', message: '', autoEnd: false, type: 'parent' } as Partial<Cypress.LogConfig>)
  const timeout = (options?.period ?? 30) * 1000 + ANSWER_MARGIN
  return cy.task<{ code?: string; error?: string }>(TOTP_TASK, { secret: String(secret ?? ''), options }, { log: false, timeout })
    .then(({ code, error }) => {
      if (!code) throw failure(`cy.mobile.totp() failed: ${error}.`, log, stack)
      log.set('message', code).end()
      return cy.wrap(code, { log: false })
    })
})

const request = (name: string, message: string, body: Request) =>
  cy.mobileRequest(name, message, { ...body, isolate: Cypress.config('testIsolation') ? currentTest : undefined })
function locate(locator: Locator, { timeout, autoSwipe }: FindOptions = {}): Element {
  if (autoSwipe !== false) cy.mobileSeek(locator, { timeout })
  return cy.mobileFind(locator, { timeout })
}

const mobile: MobileCommands = {
  launchApp(first?: string | LaunchOptions, second?: LaunchOptions) {
    const appId = typeof first === 'string' ? first : undefined
    const options = typeof first === 'object' ? first : second
    return request('launchApp', appId ?? '', { op: 'launchApp', appId, options })
  },
  installApp: (path) => request('installApp', path, { op: 'installApp', path }),
  uninstallApp: (appId) => request('uninstallApp', appId ?? '', { op: 'uninstallApp', appId }),
  terminateApp: (appId) => request('terminateApp', appId ?? '', { op: 'terminateApp', appId }),
  openUrl: (url) => request('openUrl', url, { op: 'openUrl', url }),
  getByTestId: (value, options) => locate({ by: 'testId', value }, options),
  getByText: (value, options) => locate({ by: 'text', value, exact: options?.exact }, options),
  getByLabel: (value, options) => locate({ by: 'label', value, exact: options?.exact }, options),
  getByPlaceholder: (value, options) => locate({ by: 'placeholder', value, exact: options?.exact }, options),
  getByRole: (value, options) => locate({ by: 'role', value, name: options?.name, exact: options?.exact }, options),
  swipe: (direction, { distance = SWIPE_DISTANCE, durationMs } = {}) =>
    request('swipe', direction, { op: 'swipe', direction, distance, durationMs }),
  swipeUntil: (direction, target, options) => swipeUntil(undefined, direction, target, options),
  rotate: (orientation) => request('rotate', orientation, { op: 'rotate', orientation }),
  setLocation: (location) => request('setLocation', `${location?.latitude}, ${location?.longitude}`, { op: 'setLocation', location: location ?? {} }),
  addFile: (path) => request('addFile', path, { op: 'addFile', path }),
  setOffline: (isOffline = true) => request('setOffline', String(isOffline), { op: 'setOffline', isOffline }),
  addFingerprint: () => request('addFingerprint', '', { op: 'addFingerprint' }),
  touchFingerprint: ({ match = true, timeout = Cypress.config('defaultCommandTimeout') } = {}) =>
    request('touchFingerprint', match ? '' : 'wrong finger', { op: 'touchFingerprint', isMatch: match, timeout }),
  openNotifications: () => request('openNotifications', '', { op: 'openNotifications' }),
  setCamera: (path) => request('setCamera', path, { op: 'setCamera', picture: '' }),
  totp: (secret, options) => cy.mobileTotp(secret, options),
  back: () => request('back', '', { op: 'back' }),
  home: () => request('home', '', { op: 'home' }),
  hideKeyboard: ({ key } = {}) => request('hideKeyboard', key ?? '', { op: 'hideKeyboard', key }),
  screenshot: (name) => request('screenshot', name, { op: 'screenshot', name }),
}

Object.defineProperty(cy, 'mobile', { configurable: true, value: mobile })
Cypress.on('test:before:run', () => { currentTest = `${Date.now()}-${Math.random()}` })
Cypress.on('test:after:run', stopPolling)
