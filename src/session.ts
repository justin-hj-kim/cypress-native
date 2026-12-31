import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Bounds, MobileDriver, MobileNode, ObserveOptions, Permissions, Snapshot } from './driver/types'
import type { ElementAction, Request, Response, SwipeDirection, Target } from './protocol'

const POLL_MS = 40
const FOCUS_RETRY_MS = 700
/** How long the keyboard may take to appear after a field takes focus, and to go away. */
const KEYBOARD_MS = 1_500
/**
 * How long an element has to stay put before it is touched. Web content inside an app reports its first position
 * before it has finished laying out, and corrects it up to 0.3 seconds later without anything moving on screen.
 */
const STILL_MS = 400
/** How long to let the screen settle after an action. Endless animations just use all of it. */
const SETTLE_MS = 1_000

export interface SessionOptions {
  driver: MobileDriver
  /** Default app for launchApp() and terminateApp(). */
  appId?: string
  /** Installed once, before the first launch. */
  apk?: string
  permissions?: Permissions
  projectRoot: string
  screenshotsFolder: string
}

/** Runs requests from the spec against a device, waiting for elements to be ready first. */
export class Session {
  private connecting?: Promise<void>
  private installed = false
  /** Where each element is and since when. Every look at the screen counts, so most taps need no extra wait. */
  private positions = new Map<string, { bounds: string; since: number }>()
  private isolated = { test: '', apps: new Set<string>() }

  constructor(private readonly options: SessionOptions) {}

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
        return this.act(request.target, request.action, request.timeout, signal)
      case 'launchApp': {
        const appId = this.appId(request.appId)
        if (this.options.apk && !this.installed) {
          if (this.options.appId) await driver.terminateApp(this.options.appId)
          await driver.installApp(resolve(this.options.projectRoot, this.options.apk))
          this.installed = true
        }
        const isFirst = this.startsClean(appId, request.isolate)
        const clearState = request.options?.clearState ?? isFirst
        await driver.launchApp(appId, { permissions: this.options.permissions, ...request.options, clearState })
        return { ...(await this.settled()), cleared: clearState }
      }
      case 'installApp':
        await driver.installApp(resolve(this.options.projectRoot, request.path))
        return this.settled()
      case 'terminateApp':
        await driver.terminateApp(this.appId(request.appId))
        return this.settled()
      case 'openUrl':
        await driver.openUrl(request.url)
        return this.settled()
      case 'swipe': {
        const { screen } = await driver.observe()
        const [from, to] = swipePath(screen.width, screen.height, request.direction, request.distance)
        await driver.swipe(from, to, request.durationMs)
        return this.settled()
      }
      case 'back':
        await driver.back()
        return this.settled()
      case 'home':
        await driver.home()
        return this.settled()
      case 'hideKeyboard':
        await this.hideKeyboard()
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
    return { status: 'ok', snapshot: await this.observe({ image: true, idleTimeout: SETTLE_MS }) }
  }

  private async act(
    target: Target, action: ElementAction, timeout: number, signal?: AbortSignal,
  ): Promise<Response> {
    const { driver } = this.options
    const deadline = Date.now() + timeout
    const ready = await this.waitUntilReady(target, deadline, signal)
    if ('status' in ready) return ready
    const { point, node } = ready

    if (action.kind === 'tap') await driver.tap(...point)
    if (action.kind === 'longPress') await driver.tap(...point, action.durationMs)
    if (action.kind === 'type' || action.kind === 'clear') {
      if (!node.focused) await this.focus(target, point, deadline)
      if (action.kind === 'clear') await driver.setText('')
      else {
        for (const key of action.keys) {
          if ('text' in key) await driver.typeText(key.text)
          else await driver.pressKey(key.special)
        }
      }
    }
    return { ...(await this.settled()), point }
  }

  /** Waits until the element is visible, enabled, still, and not under the keyboard. */
  private async waitUntilReady(target: Target, deadline: number, signal?: AbortSignal):
  Promise<{ point: [number, number]; node: MobileNode } | (Response & { status: 'gone' | 'error' })> {
    let problem = ''
    for (;;) {
      const snapshot = await this.observe()
      signal?.throwIfAborted()
      const node = findById(snapshot.roots, target.id)
      if (!node || !isSame(node, target)) return { status: 'gone', snapshot }
      const point = visibleCenter(node.bounds, snapshot)
      if (!node.visible || !point) problem = 'it is not visible on the screen'
      else if (!node.enabled) problem = 'it is disabled'
      else if (snapshot.keyboard && contains(snapshot.keyboard, point)) {
        problem = 'the on-screen keyboard covers it. Call cy.mobile.hideKeyboard() first'
      } else if (Date.now() - this.positions.get(node.id)!.since < STILL_MS) problem = 'it is still moving'
      else return { point, node }
      if (Date.now() >= deadline) return { status: 'error', message: problem }
      await sleep(POLL_MS)
    }
  }

  /** Taps the field until it has focus. A tap that lands elsewhere is repeated where the field is now. */
  private async focus(target: Target, point: [number, number], deadline: number): Promise<void> {
    for (;;) {
      await this.options.driver.tap(...point)
      const retryAt = Date.now() + FOCUS_RETRY_MS
      while (Date.now() < retryAt) {
        if (findById((await this.observe()).roots, target.id)?.focused) return
        await sleep(POLL_MS)
      }
      const ready = await this.waitUntilReady(target, deadline)
      if ('status' in ready || Date.now() >= deadline) {
        throw new Error('it did not take focus when tapped, so it may not be a text field')
      }
      point = ready.point
    }
  }

  private async hideKeyboard(): Promise<void> {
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
    await this.options.driver.back()
    await showing(false)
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

function findById(nodes: MobileNode[], id: string): MobileNode | undefined {
  for (const node of nodes) {
    const found = node.id === id ? node : findById(node.children, id)
    if (found) return found
  }
  return undefined
}

function hasFocusedField(nodes: MobileNode[]): boolean {
  return nodes.some((node) => (node.focused && node.role === 'textbox') || hasFocusedField(node.children))
}

/** Lists reuse the same native view for different rows, so a matching id alone is not enough. */
function isSame(node: MobileNode, target: Target): boolean {
  if (node.testId !== target.testId) return false
  return target.editable || (node.text === target.text && node.label === target.label)
}

function visibleCenter([x, y, width, height]: Bounds, { screen }: Snapshot): [number, number] | undefined {
  const left = Math.max(x, 0), right = Math.min(x + width, screen.width)
  const top = Math.max(y, 0), bottom = Math.min(y + height, screen.height)
  return right > left && bottom > top ? [(left + right) / 2, (top + bottom) / 2] : undefined
}

function contains([x, y, width, height]: Bounds, [px, py]: [number, number]): boolean {
  return px >= x && px < x + width && py >= y && py < y + height
}

/** Swipes through the middle of the screen, staying clear of the system gesture areas at its edges. */
export function swipePath(width: number, height: number, direction: SwipeDirection, distance: number):
[[number, number], [number, number]] {
  const x = width / 2, y = height / 2
  const dx = (width * 0.8 * distance) / 2, dy = (height * 0.7 * distance) / 2
  switch (direction) {
    case 'up': return [[x, y + dy], [x, y - dy]]
    case 'down': return [[x, y - dy], [x, y + dy]]
    case 'left': return [[x + dx, y], [x - dx, y]]
    case 'right': return [[x - dx, y], [x + dx, y]]
  }
}
