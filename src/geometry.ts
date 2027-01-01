import type { Bounds, MobileNode, Snapshot, SwipeDirection } from './driver/types'

/** Works out what is really touchable: what covers what, and where a swipe can start. */

export type Point = [number, number]
/** From a window's root down to the element itself. */
export type Path = MobileNode[]

/**
 * Swipes that start at the very edge belong to the system: notifications, home, back. In dp, since those areas are as
 * wide on a small or turned screen as on a large one.
 */
const EDGE = { x: 36, y: 48 }
/** Where to try a swipe across the element, best first. */
const LANES = [0.5, 0.3, 0.7, 0.12, 0.88]
const SAMPLES = 48
/** How much of a list another one inside it has to take up to be the one that a swipe moves. */
const FILLS = 0.6
/** To see how much of a list is covered, this many points across and down are checked. */
const GRID = 8
const LEAST_IN_VIEW = 0.2

export const last = (path: Path): MobileNode => path[path.length - 1]
export const isVertical = (direction: SwipeDirection) => direction === 'up' || direction === 'down'
export const opposite: Record<SwipeDirection, SwipeDirection> = { up: 'down', down: 'up', left: 'right', right: 'left' }

export function contains([x, y, width, height]: Bounds, [px, py]: Point): boolean {
  return px >= x && px < x + width && py >= y && py < y + height
}

export const center = ([x, y, width, height]: Bounds): Point => [x + width / 2, y + height / 2]

function intersect(a: Bounds, b: Bounds): Bounds | undefined {
  const x = Math.max(a[0], b[0]), y = Math.max(a[1], b[1])
  const width = Math.min(a[0] + a[2], b[0] + b[2]) - x, height = Math.min(a[1] + a[3], b[1] + b[3]) - y
  return width > 0 && height > 0 ? [x, y, width, height] : undefined
}

export function* paths(nodes: MobileNode[], above: Path = []): Generator<Path> {
  for (const node of nodes) {
    const path = [...above, node]
    yield path
    yield* paths(node.children, path)
  }
}

export function pathTo(nodes: MobileNode[], id: string): Path | undefined {
  for (const node of nodes) {
    if (node.id === id) return [node]
    const below = pathTo(node.children, id)
    if (below) return [node, ...below]
  }
  return undefined
}

/** The part of an element inside the screen and inside every list or page it sits in. */
export function visibleBounds(path: Path, { screen }: Snapshot): Bounds | undefined {
  let bounds = intersect(last(path).bounds, [0, 0, screen.width, screen.height])
  for (const node of path.slice(0, -1)) {
    if (bounds && node.swipes) bounds = intersect(bounds, node.bounds)
  }
  return bounds
}

const takesTouches = (node: MobileNode) => !!(node.clickable || node.swipes || node.text || node.label)

function topIn(node: MobileNode, point: Point): Path | undefined {
  const hasArea = node.bounds[2] > 0 && node.bounds[3] > 0
  if (hasArea && (!node.visible || !contains(node.bounds, point))) return undefined
  const children = node.children.length > 1
    ? node.children.map((child, i) => ({ child, i })).sort((a, b) => (b.child.layer ?? 0) - (a.child.layer ?? 0) || b.i - a.i)
      .map(({ child }) => child)
    : node.children
  for (const child of children) {
    const found = topIn(child, point)
    if (found) return [node, ...found]
  }
  return hasArea && takesTouches(node) ? [node] : undefined
}

/** What a finger would touch there. Layers that show nothing and react to nothing are looked through. */
function topAt({ roots }: Snapshot, point: Point): Path | undefined {
  for (let i = roots.length - 1; i >= 0; i--) {
    const found = topIn(roots[i], point)
    if (found) return found
  }
  return undefined
}

/**
 * The element in front of `path` at that point, such as a fixed header. Undefined when nothing is, or when the
 * platform does not say which of the two is in front: web content does not.
 */
export function coverAt(snapshot: Snapshot, path: Path, point: Point): MobileNode | undefined {
  const top = topAt(snapshot, point)
  if (!top) return undefined
  const fork = top.findIndex((node, i) => node.id !== path[i]?.id)
  if (fork === -1 || fork >= path.length) return undefined // One is inside the other.
  const isInFront = fork === 0
    ? snapshot.roots.indexOf(top[0]) > snapshot.roots.indexOf(path[0])
    : (top[fork].layer ?? 0) > (path[fork].layer ?? 0)
  return isInFront ? last(top) : undefined
}

/**
 * True if something else is at that point, and the platform does not say which of the two is in front. Web content
 * does not, so there a fixed header looks the same as the rows that slide under it.
 */
export function mayBeCovered(snapshot: Snapshot, path: Path, point: Point): boolean {
  return overlaps(snapshot, path).some((bounds) => contains(bounds, point))
}

/** Where everything is that could be in front of `path` or behind it. */
function overlaps({ roots }: Snapshot, path: Path): Bounds[] {
  const found: Bounds[] = []
  const root = roots.find((node) => node.id === path[0].id)
  if (!root) return found
  const size = ([, , width, height]: Bounds) => width * height
  for (const other of paths([root])) {
    const node = last(other)
    // No swipe gets anything out from under a layer over the whole screen, such as the one that closes a dialog.
    if (!node.visible || String(intersect(node.bounds, root.bounds)) === String(root.bounds)) continue
    // A bar can be a plain box, but so can the frame around the whole page.
    if (!takesTouches(node) && size(node.bounds) >= FILLS * size(root.bounds)) continue
    const fork = other.findIndex((above, i) => above.id !== path[i]?.id)
    if (fork > 0 && fork < path.length && other[fork].layer === undefined && path[fork].layer === undefined) found.push(node.bounds)
  }
  return found
}

/** Somewhere an element can still be touched when its middle is, or may be, covered. */
export function uncoveredPoint(snapshot: Snapshot, path: Path, isSure = false): Point | undefined {
  const bounds = last(path).visible ? visibleBounds(path, snapshot) : undefined
  if (!bounds) return undefined
  const [x, y, width, height] = bounds
  for (const across of [0.5, 0.25, 0.75, 0.1, 0.9]) {
    for (const down of [0.5, 0.25, 0.75, 0.1, 0.9]) {
      const point: Point = [x + width * across, y + height * down]
      if ((snapshot.keyboard && contains(snapshot.keyboard, point)) || coverAt(snapshot, path, point)) continue
      if (!isSure || !mayBeCovered(snapshot, path, point)) return point
    }
  }
  return undefined
}

export interface Lane {
  /** Where the finger goes down. */
  start: Point
  /** The uncovered stretch along the swipe: its first and last pixel. */
  from: number
  to: number
}

/**
 * Where to swipe an element (or the screen): the longest stretch with nothing in front of it, starting on a spot
 * that no list or slider inside it would take for itself, and where nothing may be in front. Undefined if it is covered completely.
 */
export function findLane(snapshot: Snapshot, direction: SwipeDirection, path?: Path): Lane | undefined {
  const { width, height, scale } = snapshot.screen
  const vertical = isVertical(direction)
  const edge = (vertical ? EDGE.y : EDGE.x) * scale
  const within: Bounds = vertical ? [0, edge, width, height - 2 * edge] : [edge, 0, width - 2 * edge, height]
  const bounds = intersect(within, (path && visibleBounds(path, snapshot)) ?? [0, 0, path ? 0 : width, path ? 0 : height])
  if (!bounds) return undefined
  const [x, y, w, h] = bounds
  const step = (vertical ? h : w) / SAMPLES
  const unsure = path ? overlaps(snapshot, path) : []
  let best: (Lane & { score: number }) | undefined
  for (const lane of LANES) {
    const at = (i: number): Point => (vertical ? [x + w * lane, y + step * (i + 0.5)] : [x + step * (i + 0.5), y + h * lane])
    const grades = Array.from({ length: SAMPLES }, (_, i) => gradeStart(snapshot, vertical, at(i), unsure, path))
    let first = 0
    for (let i = 0; i <= SAMPLES; i++) {
      if (i < SAMPLES && grades[i] !== 'covered') continue
      if (i > first) {
        const run = Array.from({ length: i - first }, (_, k) => first + k)
        if (direction === 'up' || direction === 'left') run.reverse()
        const free = run.find((k) => grades[k] === 'free')
        const score = run.length + (free === undefined ? 0 : SAMPLES)
        const origin = vertical ? y : x
        if (!best || score > best.score) {
          best = { start: at(free ?? run[0]), from: origin + step * first, to: origin + step * i, score }
        }
      }
      first = i + 1
    }
  }
  return best
}

function gradeStart(snapshot: Snapshot, vertical: boolean, point: Point, unsure: Bounds[], path?: Path): 'free' | 'taken' | 'covered' {
  if (snapshot.keyboard && contains(snapshot.keyboard, point)) return 'covered'
  if (path && coverAt(snapshot, path, point)) return 'covered'
  if (unsure.some((bounds) => contains(bounds, point))) return 'taken'
  const inside = topAt(snapshot, point)?.slice(path?.length ?? 0) ?? []
  const isTaken = inside.some((node) => node.role === 'slider' || node.swipes?.some((way) => isVertical(way) === vertical))
  return path && isTaken ? 'taken' : 'free'
}

/**
 * How much of an element can be seen, from 0 to 1. Android calls an element visible even if another one is right in
 * front of it, such as a closed side menu behind the page.
 */
export function shareInView(snapshot: Snapshot, path: Path): number {
  const bounds = last(path).visible ? visibleBounds(path, snapshot) : undefined
  if (!bounds) return 0
  const [x, y, width, height] = bounds
  let free = 0
  for (let i = 0; i < GRID * GRID; i++) {
    const point: Point = [x + width * ((i % GRID) + 0.5) / GRID, y + height * (Math.floor(i / GRID) + 0.5) / GRID]
    if (!(snapshot.keyboard && contains(snapshot.keyboard, point)) && !coverAt(snapshot, path, point)) free++
  }
  return free / (GRID * GRID)
}

/** False for a list behind the page. What shows through the gaps is not enough to use it. */
export const isListInView = (snapshot: Snapshot, path: Path) => shareInView(snapshot, path) >= LEAST_IN_VIEW

/**
 * What a swipe on the page moves: the list or page of which the most can be seen, in the window that takes input.
 * If one inside it fills most of it, that one: apps wrap their lists in pagers and refresh areas, and a finger lands on
 * the list. Prefers lists that can still move in this direction.
 */
export function mainSwipeable(snapshot: Snapshot, direction: SwipeDirection): Path | undefined {
  const { roots, focusedRoot } = snapshot
  const front = roots.find((root) => root.id === focusedRoot) ?? roots[roots.length - 1]
  if (!front) return undefined
  const lists: Array<{ path: Path; size: number }> = []
  for (const path of paths([front])) {
    const node = last(path)
    if (!node.visible || !node.swipes?.some((way) => isVertical(way) === isVertical(direction))) continue
    const bounds = visibleBounds(path, snapshot)
    const share = bounds ? shareInView(snapshot, path) : 0
    if (bounds && share >= LEAST_IN_VIEW) lists.push({ path, size: bounds[2] * bounds[3] * share })
  }
  const movable = lists.filter(({ path }) => last(path).swipes!.includes(direction))
  const [first, ...others] = (movable.length ? movable : lists).sort((a, b) => b.size - a.size)
  let best = first
  for (const list of others) {
    if (list.path.includes(last(best.path)) && list.size >= FILLS * best.size) best = list
  }
  return best?.path
}

/**
 * True if nothing came of a touch, other than perhaps the keyboard closing. Everything that was there has to be there
 * still, and anything new has to be where the keyboard was.
 */
export function didNothing(before: Snapshot, after: Snapshot): boolean {
  const { keyboard } = before
  if (before.focusedRoot !== after.focusedRoot) return false
  const content = ({ roots }: Snapshot) => [...paths(roots)].map(last).filter((node) => node.text || node.label || node.role)
  const keyOf = ({ role, testId, text, label, checked, enabled }: MobileNode) =>
    JSON.stringify([role, testId, text, label, checked, enabled])
  const added = content(after)
  for (const node of content(before)) {
    const index = added.findIndex((other) => keyOf(other) === keyOf(node))
    if (index >= 0) added.splice(index, 1)
    else if (node.visible) return false
  }
  return added.every((node) => !node.visible || (!!keyboard && contains(keyboard, center(node.bounds))))
}
