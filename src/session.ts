import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Bounds, MobileDriver, MobileNode, Snapshot } from './driver/types'
import type { ElementAction, Request, Response, SwipeDirection, Target } from './protocol'

const POLL_MS = 40
const FOCUS_RETRY_MS = 700
/** How long to let the screen settle after an action. Endless animations just use all of it. */
const SETTLE_MS = 1_000

export interface SessionOptions {
  driver: MobileDriver
  /** Default app for launchApp() and terminateApp(). */
  appId?: string
  /** Installed once, before the first launch. */
  apk?: string
  projectRoot: string
  screenshotsFolder: string
}

/** Runs requests from the spec against a device, waiting for elements to be ready first. */
export class Session {
  private connecting?: Promise<void>
  private installed = false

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

  private async dispatch(request: Request, signal?: AbortSignal): Promise<Response> {
    const { driver } = this.options
    switch (request.op) {
      case 'observe':
        return { status: 'ok', snapshot: await driver.observe({ ...request, image: true }) }
      case 'act':
        return this.act(request.target, request.action, request.timeout, signal)
      case 'launchApp':
        if (this.options.apk && !this.installed) {
          if (this.options.appId) await driver.terminateApp(this.options.appId)
          await driver.installApp(resolve(this.options.projectRoot, this.options.apk))
          this.installed = true
        }
        await driver.launchApp(this.appId(request.appId), request.options)
        return this.settled()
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
        if ((await driver.observe()).keyboard) await driver.back()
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
    return { status: 'ok', snapshot: await this.options.driver.observe({ image: true, idleTimeout: SETTLE_MS }) }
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
    let previous: string | undefined
    let problem = ''
    for (;;) {
      const snapshot = await this.options.driver.observe()
      signal?.throwIfAborted()
      const node = findById(snapshot.roots, target.id)
      if (!node || !isSame(node, target)) return { status: 'gone', snapshot }
      const point = visibleCenter(node.bounds, snapshot)
      const bounds = node.bounds.join()
      if (!node.visible || !point) problem = 'it is not visible on the screen'
      else if (!node.enabled) problem = 'it is disabled'
      else if (snapshot.keyboard && contains(snapshot.keyboard, point)) {
        problem = 'the on-screen keyboard covers it. Call cy.mobile.hideKeyboard() first'
      } else if (bounds !== previous) problem = 'it is still moving'
      else return { point, node }
      previous = bounds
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
        if (findById((await this.options.driver.observe()).roots, target.id)?.focused) return
        await sleep(POLL_MS)
      }
      const ready = await this.waitUntilReady(target, deadline)
      if ('status' in ready || Date.now() >= deadline) {
        throw new Error('it did not take focus when tapped, so it may not be a text field')
      }
      point = ready.point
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

function findById(nodes: MobileNode[], id: string): MobileNode | undefined {
  for (const node of nodes) {
    const found = node.id === id ? node : findById(node.children, id)
    if (found) return found
  }
  return undefined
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
