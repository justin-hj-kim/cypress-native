import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { HideKey, MobileDriver, MobileNode, ObserveOptions, Permissions, Snapshot, SwipeDirection } from './driver/types'
import {
  center, contains, coverAt, didNothing, last, mainSwipeable, mayBeCovered, paths, pathTo, uncoveredPoint, visibleBounds, type Path, type Point,
} from './geometry'
import { describe, matches, type Locator } from './locator'
import type { Request, Response, Target } from './protocol'
import { isInView, MAX_NUDGES, nameOf, Swiper, type SearchResult } from './swiper'

const POLL_MS = 40
const NO_FOCUS = 'it did not take focus when tapped, so it may not be a text field. ' +
  'If it opens another screen to type in, tap it and type into the field there. If it is slow, give the command a longer timeout'
const ONLY_CLOSED = 'The tap closed the keyboard, so cy.mobile.hideKeyboard() before it may help'
/** How long the keyboard may take to appear after a field takes focus, and to go away. */
const KEYBOARD_MS = 1_500
/** How long it may take to go away after a touch that closes it. Measured: up to 0.05 seconds. */
const CLOSING_MS = 300
/** How long an app may take to show what else a touch did, once the keyboard is gone. */
const REACT_MS = 300
/**
 * How long an element has to stay put before it is touched. Web content inside an app reports its first position
 * before it has finished laying out, and corrects it up to 0.3 seconds later without anything moving on screen.
 */
const STILL_MS = 400
/** How long to let the screen settle after an action. Endless animations just use all of it. */
const SETTLE_MS = 1_000
/**
 * How long an element has to be missing from a screen that does not change before swiping for it. Something that is
 * still loading should not make the page move.
 */
const QUIET_MS = 1_000
const SEARCH_MS = 20_000

export interface SessionOptions {
  driver: MobileDriver
  /** Default app for launchApp() and terminateApp(). */
  appId?: string
  /** Installed once, before the first launch. */
  apk?: string
  permissions?: Permissions
  autoSwipe?: boolean | { timeout: number }
  /** How long the end of a list may take to load more. */
  loadTimeout?: number
  hideKeyboardKey?: HideKey
  projectRoot: string
  screenshotsFolder: string
}

/** Where to touch an element, and the screen that this was read from. */
interface Ready { point: Point; node: MobileNode; snapshot: Snapshot }

/** Runs requests from the spec against a device, waiting for elements to be ready first. */
export class Session {
  private connecting?: Promise<void>
  private installed = false
  /** Where each element is and since when. Every look at the screen counts, so most taps need no extra wait. */
  private positions = new Map<string, { bounds: string; since: number }>()
  private rotated = false
  private isolated = { test: '', apps: new Set<string>() }

  private readonly swiper: Swiper

  constructor(private readonly options: SessionOptions) {
    this.swiper = new Swiper(options.driver, (how) => this.observe(how))
  }

  private queue: Promise<unknown> = Promise.resolve()

  /** `signal` aborts when the page that asked has gone, for example because the user pressed rerun. */
  async handle(request: Request, signal?: AbortSignal): Promise<Response> {
    try {
      await (this.connecting ??= this.options.driver.connect())
    } catch (error) {
      this.connecting = undefined // So the next test can try again.
      return { status: 'error', message: (error as Error).message }
    }
    try {
      if (request.op === 'observe') return await this.dispatch(request, signal)
      // One action at a time. A rerun can arrive while the previous run is still installing or launching.
      const turn = this.queue.then(() => {
        signal?.throwIfAborted()
        return this.dispatch(request, signal)
      })
      this.queue = turn.catch(() => {})
      return await turn
    } catch (error) {
      return { status: 'error', message: (error as Error).message }
    }
  }

  async close(): Promise<void> {
    if (this.connecting) await this.options.driver.disconnect()
    this.connecting = undefined
  }

  private async observe(options?: ObserveOptions): Promise<Snapshot> {
    const snapshot = await this.options.driver.observe(options)
    const now = Date.now()
    const positions: typeof this.positions = new Map()
    const visit = (node: MobileNode) => {
      const bounds = node.bounds.join()
      const known = this.positions.get(node.id)
      positions.set(node.id, known?.bounds === bounds ? known : { bounds, since: now })
      node.children.forEach(visit)
    }
    snapshot.roots.forEach(visit)
    this.positions = positions
    return snapshot
  }

  /** True for the first launch of an app in each test, like Cypress clearing the page and cookies between tests. */
  private startsClean(appId: string, test?: string): boolean {
    if (!test) return false
    if (this.isolated.test !== test) this.isolated = { test, apps: new Set() }
    if (this.isolated.apps.has(appId)) return false
    this.isolated.apps.add(appId)
    return true
  }

  private async dispatch(request: Request, signal?: AbortSignal): Promise<Response> {
    const { driver } = this.options
    switch (request.op) {
      case 'observe':
        return { status: 'ok', snapshot: await this.observe({ ...request, image: true }) }
      case 'act':
        return this.act(request, signal)
      case 'find':
        return this.find(request, signal)
      case 'search':
        return this.search(request, signal)
      case 'swipeUntil':
        return this.swipeUntil(request, signal)
      case 'launchApp': {
        const appId = this.appId(request.appId)
        if (this.options.apk && !this.installed) {
          if (this.options.appId) await driver.terminateApp(this.options.appId)
          await driver.installApp(resolve(this.options.projectRoot, this.options.apk))
          this.installed = true
        }
        void this.swiper.traffic.look(appId)
        const isFirst = this.startsClean(appId, request.isolate)
        if (isFirst && this.rotated) {
          await driver.rotate()
          this.rotated = false
        }
        const clearState = request.options?.clearState ?? isFirst
        // A relaunch keeps what the user answered, unless the test says what this launch should do.
        const askAgain = clearState || !!request.options?.permissions
        await driver.launchApp(appId, { permissions: this.options.permissions, ...request.options, clearState, askAgain })
        return { ...(await this.settled()), cleared: clearState }
      }
      case 'installApp':
        await driver.installApp(resolve(this.options.projectRoot, request.path))
        return this.settled()
      case 'uninstallApp': {
        const appId = this.appId(request.appId)
        await driver.uninstallApp(appId)
        if (appId === this.options.appId) this.installed = false // The next launch installs "apk" again.
        return this.settled()
      }
      case 'terminateApp':
        await driver.terminateApp(this.appId(request.appId))
        return this.settled()
      case 'openUrl':
        await driver.openUrl(request.url)
        return this.settled()
      case 'swipe':
        await this.swiper.swipe(request.direction, request.distance, request.durationMs)
        return this.settled()
      case 'rotate':
        await driver.rotate(request.orientation)
        this.rotated = true
        return this.settled()
      case 'back':
        await driver.back()
        return this.settled()
      case 'home':
        await driver.home()
        return this.settled()
      case 'hideKeyboard':
        await this.hideKeyboard(request.key ?? this.options.hideKeyboardKey)
        return this.settled()
      case 'screenshot':
        return { ...(await this.settled()), path: await this.saveScreenshot(request.name) }
    }
  }

  private appId(requested?: string): string {
    const id = requested ?? this.options.appId
    if (!id) throw new Error('No app id. Pass one to the command, or set "appId" in the plugin options.')
    return id
  }

  private async settled(): Promise<Response & { status: 'ok' }> {
    const snapshot = await this.observe({ image: true, idleTimeout: SETTLE_MS })
    void this.swiper.traffic.look()
    return { status: 'ok', snapshot }
  }

  private async act(
    request: Request & { op: 'act' }, signal?: AbortSignal,
  ): Promise<Response> {
    const { driver } = this.options
    const { action } = request
    const deadline = Date.now() + request.timeout
    const ready = await this.waitUntilReady(request, deadline, signal)
    if ('status' in ready) return ready
    const { point, node, snapshot: before } = ready

    if (action.kind === 'tap') await driver.tap(...point)
    if (action.kind === 'doubleTap') await driver.doubleTap(...point)
    if (action.kind === 'longPress') await driver.tap(...point, action.durationMs)
    if (action.kind === 'swipe') await this.swiper.swipe(action.direction, action.distance, action.durationMs, node.id)
    if (action.kind === 'copy') {
      await driver.copyText(node.id).catch(async (error) => {
        // Some text fields only allow copying while they have focus.
        if (node.role !== 'textbox' || node.focused) throw error
        await this.focus(request, ready, deadline)
        await driver.copyText(node.id)
      })
    }
    if (action.kind === 'type' || action.kind === 'clear' || action.kind === 'paste') {
      if (!node.focused) {
        await this.focus(request, ready, deadline)
        // The tap left the cursor in the middle of whatever text was there.
        if (action.kind !== 'clear') await driver.moveCursorToEnd()
      }
      if (action.kind === 'clear') await driver.setText('')
      else if (action.kind === 'paste') await driver.paste()
      else {
        for (const key of action.keys) {
          if ('text' in key) await driver.typeText(key.text)
          else await driver.pressKey(key.special)
        }
      }
    }
    const response = await this.settled()
    const isTouch = action.kind === 'tap' || action.kind === 'doubleTap' || action.kind === 'longPress'
    if (!isTouch || !before.keyboard) return { ...response, point }
    return { ...(await this.explainTouch(before, response)), point }
  }

  /**
   * Tells when a touch only closed the keyboard. Lists in React Native apps use the first tap for that alone, and the
   * test then fails later, on something that never opened. Costs no time if the touch did anything that can be seen.
   */
  private async explainTouch(before: Snapshot, response: Response & { status: 'ok' }): Promise<Response & { status: 'ok' }> {
    const deadline = Date.now() + CLOSING_MS
    let { snapshot } = response
    while (snapshot.keyboard && didNothing(before, snapshot) && Date.now() < deadline) {
      await sleep(POLL_MS)
      snapshot = await this.observe()
    }
    if (snapshot === response.snapshot && !didNothing(before, snapshot)) return response
    if (!snapshot.keyboard && didNothing(before, snapshot)) await sleep(REACT_MS) // The app may only be slow to react.
    const settled = await this.settled()
    return { ...settled, closedKeyboard: !settled.snapshot.keyboard && didNothing(before, settled.snapshot) }
  }

  /** Waits until the element is enabled, still and touchable, and swipes it into view if it is not. */
  private async waitUntilReady(
    { target, action, force, autoSwipe }: Request & { op: 'act' }, deadline: number, signal?: AbortSignal,
  ): Promise<Ready | (Response & { status: 'gone' | 'error' })> {
    const canSwipe = this.searchMs > 0 && autoSwipe !== false
    const tried = {}
    let isCentered = false
    for (;;) {
      const snapshot = await this.observe()
      signal?.throwIfAborted()
      const path = pathTo(snapshot.roots, target.id)
      if (!path || !isSame(last(path), target)) return { status: 'gone', snapshot }
      const node = last(path)
      const isStill = Date.now() - this.positions.get(node.id)!.since >= STILL_MS
      const { point, problem } = this.touchPoint(snapshot, path, force || action.kind === 'swipe')
      const isLate = Date.now() >= deadline
      if (!problem && node.enabled && isStill) {
        if (force || action.kind === 'swipe' || !mayBeCovered(snapshot, path, point)) return { point, node, snapshot }
        // Fixed bars are at the edges, so the middle of the page is where nothing covers it.
        if (!isCentered && canSwipe && !isLate) {
          isCentered = true
          if (await this.swiper.bringCloser(snapshot, path, { reveal: true })) {
            await this.observe({ idleTimeout: SETTLE_MS })
            continue
          }
        }
        return { point: uncoveredPoint(snapshot, path, true) ?? point, node, snapshot }
      }
      if (problem && isStill && canSwipe && !isLate) {
        if (await this.swiper.bringCloser(snapshot, path, tried)) {
          await this.observe({ idleTimeout: SETTLE_MS })
          continue
        }
        const elsewhere = uncoveredPoint(snapshot, path)
        if (elsewhere && node.enabled) return { point: elsewhere, node, snapshot }
      }
      if (isLate) {
        return { status: 'error', message: problem ?? (node.enabled ? 'it is still moving' : 'it is disabled') }
      }
      await sleep(POLL_MS)
    }
  }

  /** The middle of what shows of an element, or why it cannot be touched there. */
  private touchPoint(snapshot: Snapshot, path: Path, force?: boolean): { point: Point; problem?: string } {
    const bounds = last(path).visible ? visibleBounds(path, snapshot) : undefined
    if (!bounds) return { point: [0, 0], problem: `it is not visible on the screen${snapshot.keyboard
      ? '. The keyboard is open and may have pushed it off. Try cy.mobile.hideKeyboard() first' : ''}` }
    const point = center(bounds)
    if (force) return { point }
    if (snapshot.keyboard && contains(snapshot.keyboard, point)) {
      return { point, problem: 'the on-screen keyboard covers it. Call cy.mobile.hideKeyboard() first' }
    }
    const cover = coverAt(snapshot, path, point)
    return { point, problem: cover && `${nameOf(cover)} covers it. Pass { force: true } to touch that spot anyway` }
  }

  // ---- Swiping to an element ----

  /** 0 when swiping by itself is turned off. */
  private get searchMs(): number {
    const { autoSwipe = true } = this.options
    if (typeof autoSwipe === 'object') return autoSwipe.timeout
    return autoSwipe ? SEARCH_MS : 0
  }

  private async find({ locator, visible, timeout, since }: Request & { op: 'find' }, signal?: AbortSignal): Promise<Response> {
    const deadline = Date.now() + timeout
    let hash = ''
    let quietSince = Date.now()
    for (;;) {
      const snapshot = await this.observe({ image: true, since: hash || since })
      signal?.throwIfAborted()
      const now = Date.now()
      if (snapshot.hash !== hash) quietSince = now
      hash = snapshot.hash
      if (!this.searchMs || isFound(snapshot, locator, visible) || now >= deadline) return { status: 'ok', snapshot }
      const isQuiet = now - quietSince >= QUIET_MS && !isLoading(snapshot)
      const exists = isFound(snapshot, locator, false)
      if (isQuiet && (exists || mainSwipeable(snapshot, 'up'))) return { status: 'ok', snapshot, next: 'swipe' }
      await sleep(POLL_MS)
    }
  }

  private async search({ locator, timeout }: Request & { op: 'search' }, signal?: AbortSignal): Promise<Response> {
    const startedAt = Date.now()
    const result = await this.swiper.search({
      matches: (node) => matches(node, locator), directions: ['up', 'down'], loadTimeout: this.options.loadTimeout,
      deadline: startedAt + this.searchMs, signal,
    })
    // The test may allow more time than swiping took, for example for a slow server.
    let isThere = result.found
    while (!isThere && Date.now() < startedAt + timeout) {
      isThere = isFound(await this.observe(), locator, false)
      signal?.throwIfAborted()
      await sleep(POLL_MS)
    }
    if (!isThere) return { status: 'error', message: explain(locator, result, this.searchMs) }
    await this.bringIntoView(locator, signal)
    return { ...(await this.settled()), swipes: result.swipes }
  }

  /** So that it stays there for the assertion or action that follows. */
  private async bringIntoView(locator: Locator, signal?: AbortSignal): Promise<void> {
    const tried = {}
    for (let i = 0; i < MAX_NUDGES; i++) {
      const snapshot = await this.observe({ idleTimeout: SETTLE_MS })
      signal?.throwIfAborted()
      const found = findAll(snapshot, locator)
      if (!found.length || found.some((path) => isInView(snapshot, path))) return
      const nearest = found.find((path) => last(path).visible) ?? found[0]
      if (!await this.swiper.bringCloser(snapshot, nearest, tried)) return
    }
  }

  private async swipeUntil(
    { within, direction, locator, timeout, loadTimeout = this.options.loadTimeout }: Request & { op: 'swipeUntil' }, signal?: AbortSignal,
  ): Promise<Response> {
    if (within) {
      const snapshot = await this.observe()
      const path = pathTo(snapshot.roots, within.id)
      if (!path || !isSame(last(path), within)) return { status: 'gone', snapshot }
    }
    const result = await this.swiper.search({
      matches: (node) => matches(node, locator), directions: [direction], within: within?.id, untilTouchable: true,
      loadTimeout, deadline: Date.now() + timeout, signal,
    })
    if (!result.found) return { status: 'error', message: explain(locator, result, timeout, direction) }
    return { ...(await this.settled()), swipes: result.swipes }
  }

  /**
   * Taps the field once and waits until it has focus. Never taps again: Android has handed the tap to the app by then,
   * so a field without focus is slow, or no text field. A second tap could open something twice.
   */
  private async focus(request: Request & { op: 'act' }, { point, snapshot: before }: Ready, deadline: number): Promise<void> {
    await this.options.driver.tap(...point)
    for (;;) {
      const snapshot = await this.observe()
      const path = pathTo(snapshot.roots, request.target.id)
      if (path && (last(path).focused || last(path).maybeFocused)) return
      if (Date.now() >= deadline) throw new Error(before.keyboard && !snapshot.keyboard ? `${NO_FOCUS}. ${ONLY_CLOSED}` : NO_FOCUS)
      await sleep(POLL_MS)
    }
  }

  private async hideKeyboard(key: HideKey = 'back'): Promise<void> {
    const showing = async (wanted: boolean): Promise<boolean> => {
      const deadline = Date.now() + KEYBOARD_MS
      for (;;) {
        const { keyboard, roots } = await this.observe()
        if (!!keyboard === wanted) return true
        // Without a focused field no keyboard is on its way. Pressing back would leave the screen.
        if ((wanted && !hasFocusedField(roots)) || Date.now() >= deadline) return false
        await sleep(POLL_MS)
      }
    }
    if (!(await showing(true))) return
    await this.options.driver.hideKeyboard(key)
    if (!(await showing(false))) {
      throw new Error(`the app kept the keyboard open after "${key}". Try another key: { key: 'back' | 'escape' | 'enter' }`)
    }
  }

  private async saveScreenshot(name: string): Promise<string> {
    const folder = resolve(this.options.screenshotsFolder)
    const path = resolve(folder, `${name}.png`)
    if (!path.startsWith(folder + sep)) throw new Error('A screenshot name cannot point outside the screenshots folder')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, await this.options.driver.screenshot())
    return path
  }
}

function findAll(snapshot: Snapshot, locator: Locator): Path[] {
  return [...paths(snapshot.roots)].filter((path) => matches(last(path), locator))
}

function isFound(snapshot: Snapshot, locator: Locator, mustBeVisible: boolean): boolean {
  return findAll(snapshot, locator).some((path) => !mustBeVisible || last(path).visible)
}

function isLoading(snapshot: Snapshot): boolean {
  return [...paths(snapshot.roots)].some((path) => last(path).role === 'progressbar' && last(path).visible)
}

function explain(locator: Locator, result: SearchResult, limit: number, direction?: SwipeDirection): string {
  const { swipes, seen, where, others, ranOutOfTime, waitedMs } = result
  if (!where) return `${describe(locator)} is not there, and nothing on this screen can be swiped`
  const how = ranOutOfTime
    ? `Stopped after ${limit / 1000} seconds of swiping ${where}, which had not ended yet`
    : `Swiped ${where} ${direction ?? 'all the way up and down'} until it ended`
  const rest = others.length ? `. Not looked into: ${others.join(', ')}. Use .swipeUntil() on it to do so` : ''
  const wait = waitedMs === undefined || ranOutOfTime ? ''
    : `. Nothing more loaded within ${(waitedMs / 1000).toFixed(1)} seconds of the end. If it needs longer, set loadTimeout`
  return `${describe(locator)} did not turn up. ${how}: ${swipes} swipes, ${seen} different texts${wait}${rest}`
}

function hasFocusedField(nodes: MobileNode[]): boolean {
  return nodes.some((node) => ((node.focused || node.maybeFocused) && node.role === 'textbox') || hasFocusedField(node.children))
}

/** Lists reuse the same native view for different rows, so a matching id alone is not enough. */
function isSame(node: MobileNode, target: Target): boolean {
  if (node.testId !== target.testId) return false
  return target.editable || (node.text === target.text && node.label === target.label)
}
