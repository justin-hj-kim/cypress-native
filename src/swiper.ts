import { setTimeout as sleep } from 'node:timers/promises'
import type { MobileDriver, MobileNode, ObserveOptions, Snapshot, SwipeDirection } from './driver/types'
import {
  center, contains, coverAt, findLane, isListInView, isVertical, last, mainSwipeable, opposite, paths, pathTo, visibleBounds, type Path, type Point,
} from './geometry'
import { TrafficWatch } from './traffic'

/**
 * How much of the uncovered part one swipe moves while searching. Swipes land up to 5% short and never too far, so
 * the rest always stays on screen and no row can be skipped.
 */
const SEARCH_STEP = 0.8
const SWIPE_MS = 300
/** The finger covers this much before an app takes it for a swipe. Shorter moves do nothing. */
const SHORTEST_DP = 24
const SETTLE_MS = 1_000
/** How long the end of a list may take to load more: without any sign of it, */
const LOAD_MS = 1_000
/** on a platform that does not tell whether the app is waiting for a server, */
const LOAD_UNKNOWN_MS = 3_000
/** and with a spinner or a request that has no answer yet. */
const LOADING_MS = 10_000
/** An answer needs a moment to show, and another request may follow it. */
const ANSWERED_MS = 2_000
/** Web content reports where an element went up to 0.3 seconds after it moved. Until then it seems not to have. */
const REVEALED_MS = 400
/** How long to wait for a list to show up at all. */
const LIST_MS = 4_000
const POLL_MS = 60
export const MAX_NUDGES = 4

export interface Search {
  matches: (node: MobileNode) => boolean
  /** Tried in this order. */
  directions: SwipeDirection[]
  /** The list to search. By default, the main one on the screen. */
  within?: string
  /** Go on until the element can be touched. Otherwise, until it exists. */
  untilTouchable?: boolean
  /** How long the end may take to load more. By default, as long as it seems to be loading. */
  loadTimeout?: number
  deadline: number
  signal?: AbortSignal
}

export interface SearchResult {
  found: boolean
  swipes: number
  seen: number
  where?: string
  ranOutOfTime: boolean
  others: string[]
  /** How long the end of the list was given to load more. */
  waitedMs?: number
}

export class Swiper {
  readonly traffic: TrafficWatch

  constructor(
    private readonly driver: MobileDriver,
    private readonly observe: (options?: ObserveOptions) => Promise<Snapshot>,
  ) {
    this.traffic = new TrafficWatch(driver)
  }

  /** Swipes an element, or the main list or page. `distance` is a part of what is uncovered, 0 to 1. */
  async swipe(direction: SwipeDirection, distance: number, durationMs?: number, within?: string): Promise<void> {
    const snapshot = await this.observe()
    const path = within ? pathTo(snapshot.roots, within) : mainSwipeable(snapshot, direction)
    if (!await this.drag(snapshot, direction, distance, path, durationMs)) throw new Error('something covers it completely')
  }

  /** False if there is nowhere to put the finger. */
  private async drag(
    snapshot: Snapshot, direction: SwipeDirection, distance: number, path?: Path, durationMs = SWIPE_MS, pixels?: number,
  ): Promise<boolean> {
    const lane = findLane(snapshot, direction, path)
    if (!lane) return false
    const { width, height, scale } = snapshot.screen
    const vertical = isVertical(direction)
    const length = Math.max(pixels ?? (lane.to - lane.from) * distance, SHORTEST_DP * scale)
    const axis = vertical ? 1 : 0
    const end: Point = [...lane.start]
    end[axis] += direction === 'up' || direction === 'left' ? -length : length
    // Only the start decides what moves, so the finger may end on top of a header.
    const limit = (vertical ? height : width)
    end[axis] = Math.min(limit * 0.97, Math.max(limit * 0.03, end[axis]))
    await this.driver.swipe(lane.start, end, durationMs)
    return true
  }

  /**
   * One step towards making an element touchable. False if there is nothing left to try.
   * `tried` remembers what the steps before did.
   */
  async bringCloser(snapshot: Snapshot, path: Path, tried: { reveal?: boolean }): Promise<boolean> {
    const node = last(path)
    const visible = node.visible ? visibleBounds(path, snapshot) : undefined
    if (!visible && !tried.reveal) {
      tried.reveal = true
      if (await this.driver.reveal(node.id)) {
        await sleep(REVEALED_MS)
        return true
      }
    }
    for (let i = path.length - 2; i >= 0; i--) {
      for (const forward of ['up', 'left'] as const) {
        const swipes = path[i].swipes ?? []
        if (!swipes.includes(forward) && !swipes.includes(opposite[forward])) continue
        const list = path.slice(0, i + 1)
        const lane = findLane(snapshot, forward, list)
        if (!lane) continue
        const fits = node.bounds[isVertical(forward) ? 3 : 2] <= lane.to - lane.from
        const position = center(visible && !fits ? visible : node.bounds)
        const offset = position[isVertical(forward) ? 1 : 0] - (lane.from + lane.to) / 2
        const direction = offset > 0 ? forward : opposite[forward]
        if (!swipes.includes(direction) || Math.abs(offset) < SHORTEST_DP * snapshot.screen.scale) continue
        const pixels = Math.min(Math.abs(offset), (lane.to - lane.from) * SEARCH_STEP)
        return this.drag(snapshot, direction, 0, list, SWIPE_MS, pixels)
      }
    }
    return false
  }

  /** Swipes step by step until the element turns up, every direction has come to its end, or time runs out. */
  async search({ matches, directions, within, untilTouchable, loadTimeout, deadline, signal }: Search): Promise<SearchResult> {
    const seen = new Set<string>()
    const result: SearchResult = { found: false, swipes: 0, seen: 0, ranOutOfTime: false, others: [] }
    let direction = directions[0]
    void this.traffic.look()
    const look = async (): Promise<{ snapshot: Snapshot; list?: Path }> => {
      const snapshot = await this.observe({ idleTimeout: SETTLE_MS })
      signal?.throwIfAborted()
      const list = within ? pathTo(snapshot.roots, within) : mainSwipeable(snapshot, direction)
      if (list) {
        result.where ??= nameOf(last(list))
        for (const path of paths([last(list)])) {
          const { visible, text, label } = last(path)
          if (visible && (text ?? label)) seen.add((text ?? label)!)
        }
        result.seen = seen.size
      }
      result.others = otherLists(snapshot, list)
      return { snapshot, list }
    }

    let view = await look()
    // Until there is enough to fill the screen, a list cannot be swiped and looks like none at all.
    const waitForList = () => this.whileLoading(LIST_MS, loadTimeout && Math.max(loadTimeout, LIST_MS))
    let mayStillLoad = waitForList()
    let size = countNodes(view.snapshot)
    while (!view.list && !findMatch(view.snapshot, matches, untilTouchable) && Date.now() < deadline &&
      mayStillLoad(view.snapshot.roots.some(showsSpinner))) {
      await sleep(POLL_MS)
      ;[view] = await Promise.all([look(), this.traffic.look()])
      if (countNodes(view.snapshot) > size) mayStillLoad = waitForList() // It is filling up.
      size = countNodes(view.snapshot)
    }
    // The list can be further down the page itself.
    for (let i = 0; within && view.list && i < MAX_NUDGES && !this.showsMostOf(view.snapshot, view.list, directions[0]); i++) {
      if (!await this.bringCloser(view.snapshot, view.list, {})) break
      view = await look()
    }
    let nudges = 0
    for (direction of directions) {
      view.list = within ? view.list : mainSwipeable(view.snapshot, direction)
      let stuck = 0
      for (;;) {
        const { snapshot, list } = view
        const isLate = Date.now() >= deadline
        const match = findMatch(snapshot, matches, untilTouchable)
        if (match) {
          // It may be under a header, or only just showing. If it cannot come closer, this is as good as it gets.
          const isDone = !untilTouchable || isInView(snapshot, match) || isLate || nudges++ >= MAX_NUDGES ||
            !await this.bringCloser(snapshot, match, { reveal: true })
          if (isDone) return { ...result, found: true }
          result.swipes++
          view = await look()
          continue
        }
        if (isLate) return { ...result, ranOutOfTime: true }
        if (!list) return result
        if (stuck < 2 && last(list).swipes?.includes(direction) && await this.drag(snapshot, direction, SEARCH_STEP, list)) {
          result.swipes++
          void this.traffic.look()
          view = await look()
          stuck = view.list && last(view.list).id === last(list).id && !hasMoved(list, view.list, view.snapshot) ? stuck + 1 : 0
          continue
        }
        const isForward = direction === 'up' || direction === 'left'
        if (!isForward) break
        const waitingSince = Date.now()
        if (!await this.loadsMore(list, direction, { loadTimeout, deadline, signal })) {
          result.waitedMs = Date.now() - waitingSince
          if (Date.now() >= deadline) return { ...result, ranOutOfTime: true } // It may still have been loading.
          break
        }
        stuck = 0
        view = await look()
      }
    }
    return result
  }

  private showsMostOf(snapshot: Snapshot, list: Path, direction: SwipeDirection): boolean {
    const lane = findLane(snapshot, direction, list)
    return !!lane && lane.to - lane.from >= 0.8 * last(list).bounds[isVertical(direction) ? 3 : 2]
  }

  /** Tells whether more may still come: for `quietMs`, and longer if there is a sign of it. */
  private whileLoading(quietMs: number, loadTimeout?: number): (hasSpinner: boolean) => boolean {
    const { traffic } = this
    const startedAt = Date.now()
    return (hasSpinner) => {
      const waited = Date.now() - startedAt
      if (loadTimeout !== undefined) return waited < loadTimeout
      if (waited < quietMs) return true
      // Some requests stay open for good, so an old one does not count.
      const sinceTraffic = Date.now() - traffic.activeAt
      return waited < LOADING_MS && (hasSpinner || sinceTraffic < (traffic.isWaiting ? LOADING_MS : ANSWERED_MS))
    }
  }

  /** Waits at the end of a list, for as long as it may still be loading more. */
  private async loadsMore(
    list: Path, direction: SwipeDirection,
    { loadTimeout, deadline, signal }: Pick<Search, 'loadTimeout' | 'deadline' | 'signal'>,
  ): Promise<boolean> {
    const { traffic } = this
    const node = last(list)
    const couldMove = node.swipes?.includes(direction)
    let hasSpinner = showsSpinner(node)
    const mayBeLoading = this.whileLoading(traffic.isKnown ? LOAD_MS : LOAD_UNKNOWN_MS, loadTimeout)
    while (Date.now() < deadline && mayBeLoading(hasSpinner)) {
      await sleep(POLL_MS)
      const [snapshot] = await Promise.all([this.observe(), traffic.look()])
      const now = pathTo(snapshot.roots, node.id)
      signal?.throwIfAborted()
      if (!now) return false
      hasSpinner = showsSpinner(last(now))
      if ((!couldMove && last(now).swipes?.includes(direction)) || hasMoved(list, now, snapshot)) return true
    }
    return false
  }
}

const countNodes = ({ roots }: Snapshot) => [...paths(roots)].length

function showsSpinner(node: MobileNode): boolean {
  return [...paths([node])].some((path) => last(path).role === 'progressbar' && last(path).visible)
}

function findMatch(snapshot: Snapshot, matches: Search['matches'], mustBeVisible?: boolean): Path | undefined {
  for (const path of paths(snapshot.roots)) {
    const node = last(path)
    if (matches(node) && (!mustBeVisible || (node.visible && visibleBounds(path, snapshot)))) return path
  }
  return undefined
}

/** Uncovered, and at least half of it shows. A sliver at the edge can slip away again as the list settles. */
export function isInView(snapshot: Snapshot, path: Path): boolean {
  const node = last(path)
  const bounds = node.visible ? visibleBounds(path, snapshot) : undefined
  if (!bounds) return false
  const point = center(bounds)
  if (coverAt(snapshot, path, point) || (snapshot.keyboard && contains(snapshot.keyboard, point))) return false
  const { width, height } = snapshot.screen
  return bounds[2] >= Math.min(node.bounds[2], width / 2) / 2 && bounds[3] >= Math.min(node.bounds[3], height / 2) / 2
}

/**
 * True if the list shows something else now, or moved by more than a finger wanders during a tap. Pages can creep on
 * by a single pixel per swipe at their end, which would otherwise look like progress for ever.
 */
function hasMoved(before: Path, after: Path, { screen }: Snapshot): boolean {
  const known = new Map([...paths([last(before)])].map((path) => [last(path).id, last(path)]))
  for (const path of paths([last(after)])) {
    const node = last(path), old = known.get(node.id)
    if (!node.visible) continue
    if (!old?.visible || old.text !== node.text) return true
    if (Math.max(Math.abs(node.bounds[0] - old.bounds[0]), Math.abs(node.bounds[1] - old.bounds[1])) > 8 * screen.scale) return true
  }
  return false
}

/** Lists a search of the main one does not look into, to name them when nothing is found. */
function otherLists(snapshot: Snapshot, searched?: Path): string[] {
  return [...paths(snapshot.roots)]
    .filter((path) => last(path).visible && last(path).swipes && isListInView(snapshot, path))
    .map((path) => last(path))
    .filter((node) => node.id !== searched?.[searched.length - 1].id)
    .map((node) => nameOf(node) + (node.swipes!.some(isVertical) ? '' : ' (sideways)'))
}

export function nameOf(node: MobileNode): string {
  if (node.testId) return `"${node.testId}"`
  const text = node.label ?? node.text
  if (text) return `"${text.slice(0, 40)}"`
  const role = node.role ?? node.nativeType.split('.').pop()
  return role ? `a ${role} without a test id` : 'another element'
}
