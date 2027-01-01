import type { GeoLocation, HideKey, LaunchOptions, MobileNode, Orientation, Snapshot, SpecialKey, SwipeDirection } from './driver/types'
import type { Locator } from './locator'

/** Messages between the Cypress spec (browser) and the plugin (Node). */

/** What the spec saw. If the device shows something else under that id now, the action is refused. */
export type Target = Pick<MobileNode, 'id' | 'testId' | 'text' | 'label'> & { editable: boolean }

export type ElementAction =
  | { kind: 'tap' }
  | { kind: 'doubleTap' }
  | { kind: 'longPress'; durationMs: number }
  | { kind: 'type'; keys: Array<{ text: string } | { special: SpecialKey }> }
  | { kind: 'clear' }
  | { kind: 'copy' }
  | { kind: 'paste' }
  | { kind: 'swipe'; direction: SwipeDirection; distance: number; durationMs?: number }

/** `isolate` identifies the running test. A new one starts with what earlier tests changed undone. */
export type Request = Operation & { isolate?: string }

type Operation =
  | { op: 'observe'; since?: string; idleTimeout?: number }
  /** `force` touches the element even if something covers it. */
  | { op: 'act'; target: Target; action: ElementAction; timeout: number; autoSwipe?: boolean; force?: boolean }
  /** Waits until the element is there, or until it is time to swipe for it. */
  | { op: 'find'; since?: string; locator: Locator; visible: boolean; timeout: number }
  /** Swipes through the main list or page for it. */
  | { op: 'search'; locator: Locator; timeout: number }
  | { op: 'swipeUntil'; within?: Target; direction: SwipeDirection; locator: Locator; timeout: number; loadTimeout?: number }
  /** The first launch of an app in each test starts clean. */
  | { op: 'launchApp'; appId?: string; options?: LaunchOptions }
  | { op: 'installApp'; path: string }
  | { op: 'uninstallApp'; appId?: string }
  | { op: 'terminateApp'; appId?: string }
  | { op: 'openUrl'; url: string }
  | { op: 'swipe'; direction: SwipeDirection; distance: number; durationMs?: number }
  | { op: 'rotate'; orientation: Orientation }
  | { op: 'setLocation'; location: GeoLocation }
  | { op: 'addFile'; path: string }
  | { op: 'setOffline'; isOffline: boolean }
  | { op: 'addFingerprint' }
  | { op: 'touchFingerprint'; isMatch: boolean; timeout: number }
  | { op: 'openNotifications' }
  /** `picture` is a PNG in base64. */
  | { op: 'setCamera'; picture: string }
  | { op: 'back' }
  | { op: 'home' }
  | { op: 'hideKeyboard'; key?: HideKey }
  | { op: 'screenshot'; name: string }

export type Response =
  | {
    status: 'ok'; snapshot: Snapshot; point?: [number, number]; path?: string; cleared?: boolean; next?: 'swipe'; swipes?: number
    /** The touch closed the keyboard, and nothing else seems to have come of it. */
    closedKeyboard?: boolean
  }
  /** The element is no longer what the spec saw. Find it again and retry. */
  | { status: 'gone'; snapshot: Snapshot }
  | { status: 'error'; message: string }

/** Text patterns do not survive JSON by themselves. */
export const encode = (message: unknown): string => JSON.stringify(message, (_, value) =>
  (value instanceof RegExp ? { $pattern: value.source, flags: value.flags } : value))
export const decode = (message: string): unknown => JSON.parse(message, (_, value) =>
  (typeof value?.$pattern === 'string' ? new RegExp(value.$pattern, value.flags) : value))

export interface Connection { url: string; token: string }

export const CONNECT_TASK = 'cypressNative:connect'
export const TOTP_TASK = 'cypressNative:totp'
