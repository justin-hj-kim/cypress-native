import type { LaunchOptions } from '../driver/types'
import type { ElementAction, Request, SwipeDirection } from '../protocol'
import { connect, requireFresh, send, startPolling, stopPolling } from './client'
import { parseKeys } from './keys'
import { describe, describeArguments, matches, methodName, type Locator, type Match, type TextOptions } from './locator'
import { layoutSize, markTouch, mirroredElements, nodeOf, targetOf } from './mirror'

type Role = 'button' | 'textbox' | 'checkbox' | 'switch' | 'radio' | 'img' | 'slider' | 'progressbar' | 'combobox' |
  'list' | 'grid' | 'heading'
type Element = Cypress.Chainable<JQuery<HTMLElement>>
type Timeout = { timeout?: number }
type Located = JQuery<HTMLElement> & { mobileLocator?: Locator }

export interface MobileCommands {
  /** Starts the app, or the one set as "appId" in the plugin options. */
  launchApp(appId?: string, options?: LaunchOptions): Cypress.Chainable<void>
  launchApp(options: LaunchOptions): Cypress.Chainable<void>
  installApp(path: string): Cypress.Chainable<void>
  terminateApp(appId?: string): Cypress.Chainable<void>
  /** Opens a link or deep link on the device. */
  openUrl(url: string): Cypress.Chainable<void>
  getByTestId(testId: string, options?: Timeout): Element
  /** Matches part of the text, like cy.contains(). Pass { exact: true } for the whole text. */
  getByText(text: Match, options?: TextOptions & Timeout): Element
  getByLabel(label: Match, options?: TextOptions & Timeout): Element
  getByPlaceholder(placeholder: Match, options?: TextOptions & Timeout): Element
  getByRole(role: Role, options?: { name?: Match } & TextOptions & Timeout): Element
  /** The way the finger moves: "up" scrolls further down a list. `distance` is 0 to 1. */
  swipe(direction: SwipeDirection, options?: { distance?: number; durationMs?: number }): Cypress.Chainable<void>
  back(): Cypress.Chainable<void>
  home(): Cypress.Chainable<void>
  hideKeyboard(): Cypress.Chainable<void>
  /** Saves a full-size picture of the device in the screenshots folder. */
  screenshot(name: string): Cypress.Chainable<void>
}

declare global {
  namespace Cypress {
    interface Chainable<Subject = any> {
      /** Commands for the native app on the connected device. */
      mobile: MobileCommands
      /** Taps an element on the device. .click() does the same. */
      tap(options?: { timeout?: number }): Chainable<JQuery<HTMLElement>>
      longPress(options?: { timeout?: number; durationMs?: number }): Chainable<JQuery<HTMLElement>>
      mobileFind(locator: unknown, options?: { timeout?: number }): Chainable<JQuery<HTMLElement>>
      mobileRequest(name: string, message: string, request: unknown): Chainable<void>
    }
  }
}

const DEVICE_REQUEST_TIMEOUT = 60_000
/** Enough for an emulator to start and an app to install. */
const LAUNCH_TIMEOUT = 330_000
const ANSWER_MARGIN = 10_000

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
  $subject: Located, name: string, message: string, action: ElementAction, options: Timeout = {},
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
      const response = await send({ op: 'act', target: targetOf(nodeOf(element)!), action, timeout: remaining })
      if (response.status === 'ok') {
        log.snapshot('after').end()
        return Cypress.$(element) as unknown as JQuery<HTMLElement>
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
  return cy.wrap(run(), { log: false, timeout: timeout + ANSWER_MARGIN })
}

const isMirrored = ($subject: unknown): $subject is Located => !!nodeOf(($subject as JQuery | undefined)?.[0])

function requireMirrored($subject: unknown, name: string): Located {
  if (isMirrored($subject)) return $subject
  throw misuse(`cy.${name}() works on elements found with cy.mobile, such as cy.mobile.getByText().`)
}

Cypress.Commands.add('tap', { prevSubject: true }, ($subject, options) =>
  act(requireMirrored($subject, 'tap'), 'tap', '', { kind: 'tap' }, options))

Cypress.Commands.add('longPress', { prevSubject: true }, ($subject, { durationMs = 800, ...options } = {}) =>
  act(requireMirrored($subject, 'longPress'), 'longPress', '', { kind: 'longPress', durationMs }, options))

// The built-in commands keep working on web pages, and drive the device for elements that mirror it.
const overwrite = Cypress.Commands.overwrite as unknown as (
  name: string, fn: (original: (...args: unknown[]) => unknown, $subject: unknown, ...args: any[]) => unknown) => void

overwrite('click', (original, $subject, ...args) => {
  if (!isMirrored($subject)) return original($subject, ...args)
  return act($subject, 'click', '', { kind: 'tap' }, args.find((arg) => typeof arg === 'object'))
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
for (const name of ['dblclick', 'rightclick', 'trigger', 'select', 'selectFile', 'focus', 'blur', 'submit', 'scrollIntoView', 'scrollTo']) {
  overwrite(name, (original, $subject, ...args) => {
    if (!isMirrored($subject)) return original($subject, ...args)
    throw misuse(`cy.${name}() is not supported on device elements yet.`)
  })
}

// ---- Commands for the whole device ----

Cypress.Commands.add('mobileRequest', (name: string, message: string, request: unknown) => {
  const timeout = /^(launch|install)App$/.test(name) ? LAUNCH_TIMEOUT : DEVICE_REQUEST_TIMEOUT
  const stack = invocationStack()
  const log = Cypress.log({ name, message, autoEnd: false, type: 'parent' } as Partial<Cypress.LogConfig>)
  connect().then({ timeout }, async () => {
    const response = await send(request as Request)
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

const request = (name: string, message: string, body: Request) => cy.mobileRequest(name, message, body)
const locate = (locator: Locator, options?: Timeout) => cy.mobileFind(locator, { timeout: options?.timeout })

const mobile: MobileCommands = {
  launchApp(first?: string | LaunchOptions, second?: LaunchOptions) {
    const appId = typeof first === 'string' ? first : undefined
    const options = typeof first === 'object' ? first : second
    const isolate = Cypress.config('testIsolation') ? currentTest : undefined
    return request('launchApp', appId ?? '', { op: 'launchApp', appId, options, isolate })
  },
  installApp: (path) => request('installApp', path, { op: 'installApp', path }),
  terminateApp: (appId) => request('terminateApp', appId ?? '', { op: 'terminateApp', appId }),
  openUrl: (url) => request('openUrl', url, { op: 'openUrl', url }),
  getByTestId: (value, options) => locate({ by: 'testId', value }, options),
  getByText: (value, options) => locate({ by: 'text', value, exact: options?.exact }, options),
  getByLabel: (value, options) => locate({ by: 'label', value, exact: options?.exact }, options),
  getByPlaceholder: (value, options) => locate({ by: 'placeholder', value, exact: options?.exact }, options),
  getByRole: (value, options) => locate({ by: 'role', value, name: options?.name, exact: options?.exact }, options),
  swipe: (direction, { distance = 0.6, durationMs } = {}) =>
    request('swipe', direction, { op: 'swipe', direction, distance, durationMs }),
  back: () => request('back', '', { op: 'back' }),
  home: () => request('home', '', { op: 'home' }),
  hideKeyboard: () => request('hideKeyboard', '', { op: 'hideKeyboard' }),
  screenshot: (name) => request('screenshot', name, { op: 'screenshot', name }),
}

Object.defineProperty(cy, 'mobile', { configurable: true, value: mobile })
Cypress.on('test:before:run', () => { currentTest = `${Date.now()}-${Math.random()}` })
Cypress.on('test:after:run', stopPolling)
