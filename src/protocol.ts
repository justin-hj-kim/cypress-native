import type { LaunchOptions, MobileNode, Snapshot, SpecialKey } from './driver/types'

/** Messages between the Cypress spec (browser) and the plugin (Node). */

/** What the spec saw. If the device shows something else under that id now, the action is refused. */
export type Target = Pick<MobileNode, 'id' | 'testId' | 'text' | 'label'> & { editable: boolean }

export type ElementAction =
  | { kind: 'tap' }
  | { kind: 'longPress'; durationMs: number }
  | { kind: 'type'; keys: Array<{ text: string } | { special: SpecialKey }> }
  | { kind: 'clear' }

export type SwipeDirection = 'up' | 'down' | 'left' | 'right'

export type Request =
  | { op: 'observe'; since?: string; idleTimeout?: number }
  | { op: 'act'; target: Target; action: ElementAction; timeout: number }
  /** `isolate` identifies the running test. Its first launch of an app starts clean. */
  | { op: 'launchApp'; appId?: string; options?: LaunchOptions; isolate?: string }
  | { op: 'installApp'; path: string }
  | { op: 'terminateApp'; appId?: string }
  | { op: 'openUrl'; url: string }
  | { op: 'swipe'; direction: SwipeDirection; distance: number; durationMs?: number }
  | { op: 'back' }
  | { op: 'home' }
  | { op: 'hideKeyboard' }
  | { op: 'screenshot'; name: string }

export type Response =
  | { status: 'ok'; snapshot: Snapshot; point?: [number, number]; path?: string; cleared?: boolean }
  /** The element is no longer what the spec saw. Find it again and retry. */
  | { status: 'gone'; snapshot: Snapshot }
  | { status: 'error'; message: string }

export interface Connection { url: string; token: string }

export const CONNECT_TASK = 'cypressNative:connect'
