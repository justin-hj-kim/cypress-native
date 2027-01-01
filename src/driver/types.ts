/** x, y, width, height in device pixels. */
export type Bounds = [number, number, number, number]

/** One native element, described the same way on every platform. */
export interface MobileNode {
  id: string
  /** ARIA role, or undefined when the native type has no equivalent. */
  role?: string
  nativeType: string
  testId?: string
  text?: string
  label?: string
  placeholder?: string
  checked?: boolean
  enabled: boolean
  visible: boolean
  focused: boolean
  /** Says it has focus, but nothing confirms it. Web pages remember a focused field while they do not have focus. */
  maybeFocused?: boolean
  password: boolean
  /** Reacts to a tap itself, instead of passing it on to what is behind it. */
  clickable?: boolean
  /** Set on lists and pages: the ways a finger can still move them. */
  swipes?: SwipeDirection[]
  /** Drawn on top of siblings with a lower number. Left out where the platform does not tell. */
  layer?: number
  bounds: Bounds
  children: MobileNode[]
}

export interface ScreenInfo {
  width: number
  height: number
  /** Device pixels per layout unit (dp on Android, pt on iOS). */
  scale: number
}

export interface Snapshot {
  /** Changes whenever the element tree changes. */
  hash: string
  screen: ScreenInfo
  /** Where the on-screen keyboard is, when it is showing. */
  keyboard?: Bounds
  /** Top-level windows, back to front. */
  roots: MobileNode[]
  /** The id of the window that takes input: a dialog does, a tip on top of the page does not. */
  focusedRoot?: string
  /** Base64 JPEG. Left out when nothing changed since `since`. */
  image?: string
}

/** What an app has sent and received so far. */
export interface Traffic { appId: string; sentBytes: number; sentPackets: number; receivedBytes: number; receivedPackets: number }

export interface ObserveOptions {
  since?: string
  image?: boolean
  /** Wait up to this long for the screen to settle first. */
  idleTimeout?: number
}

export interface LaunchOptions {
  /** Wipe the app's data and permissions first. By default, the first launch in each test does. */
  clearState?: boolean
  /** Answers permission alerts before they appear. Replaces the "permissions" plugin option for this launch. */
  permissions?: Permissions
  /**
   * Language of the app, such as "fr" or "pt-BR". Replaces the "language" plugin option for this launch. Later launches
   * in the same test keep it.
   */
  language?: string
}

/** "ask" shows the alert, as on a real user's phone. */
export type PermissionAnswer = 'allow' | 'deny' | 'ask'
/** Named the same on every platform. */
export type PermissionKind = 'notifications' | 'location' | 'camera' | 'microphone' | 'contacts' | 'calendar' |
  'photos' | 'bluetooth' | 'motion'
/** One answer for everything, or one per kind. Kinds left out are asked about. */
export type Permissions = PermissionAnswer | Partial<Record<PermissionKind, PermissionAnswer>>

/** The way the finger moves: "up" shows what is further down. */
export type SwipeDirection = 'up' | 'down' | 'left' | 'right'

export type Orientation = 'portrait' | 'landscape'

/** In degrees. `accuracy` is in meters, 5 by default. */
export interface GeoLocation { latitude: number; longitude: number; accuracy?: number }

/** What to press to hide the keyboard, for apps where the usual way does not work. */
export type HideKey = 'back' | 'escape' | 'enter'

/** "end" moves the cursor to the end of all text. */
export type SpecialKey = 'enter' | 'backspace' | 'del' | 'selectAll' | 'end' | 'paste'

/**
 * Everything a platform has to provide. Android emulators implement it today;
 * iOS simulators or a device cloud would be further implementations.
 */
export interface MobileDriver {
  connect(): Promise<void>
  disconnect(): Promise<void>
  observe(options?: ObserveOptions): Promise<Snapshot>
  installApp(path: string): Promise<void>
  /**
   * `askAgain` takes back answers from earlier launches, for permissions that should be asked about. An empty `language`
   * is the device's own. Without one, the app keeps the language it has.
   */
  launchApp(appId: string, options?: LaunchOptions & { askAgain?: boolean }): Promise<void>
  /** Does nothing if the app is not installed. */
  uninstallApp(appId: string): Promise<void>
  terminateApp(appId: string): Promise<void>
  openUrl(url: string): Promise<void>
  tap(x: number, y: number, holdMs?: number): Promise<void>
  /** Two taps, close enough together for the app to take them for one gesture. */
  doubleTap(x: number, y: number): Promise<void>
  /** Must leave the content where the finger lets go, without flying on. */
  swipe(from: [number, number], to: [number, number], durationMs?: number): Promise<void>
  /** Moves an off-screen element onto the screen, without a finger. False if the platform or the app cannot. */
  reveal(id: string): Promise<boolean>
  /** Network traffic of an app, or of the one in front. Leave out where the platform does not tell. */
  traffic?(appId?: string): Promise<Traffic | undefined>
  /** Puts the cursor of the focused field after its text. */
  moveCursorToEnd(): Promise<void>
  /** Types into the focused field, at the cursor. */
  typeText(text: string): Promise<void>
  /** Replaces the focused field's text. */
  setText(text: string): Promise<void>
  pressKey(key: SpecialKey): Promise<void>
  /** Copies all of the element's text. Throws if the app does not allow it. */
  copyText(id: string): Promise<void>
  /** Pastes into the focused field, at the cursor. */
  paste(): Promise<void>
  /**
   * Hides the keyboard if it is showing. Without a key, it must not submit the form or leave the screen. "enter" is the
   * key on the on-screen keyboard, which can say Done, Next or Search.
   */
  hideKeyboard(key?: HideKey): Promise<void>
  /** Without an orientation, back to how the device was before the first test. Not every device starts upright. */
  rotate(orientation?: Orientation): Promise<void>
  /**
   * Tells apps that the device is somewhere else, until it is called without a location. Has to keep reporting it, like a
   * real GPS does, or an app that starts listening later never hears of it. Leave out where the platform cannot.
   */
  setLocation?(location?: GeoLocation): Promise<void>
  /** Copies a file to where apps look for it: photos and videos with the camera's, others with the downloads. */
  addFile?(path: string): Promise<void>
  /** Removes what addFile() added, and nothing else. */
  removeAddedFiles?(): Promise<void>
  /**
   * Makes the back camera see this square PNG, upright on the screen, until it is called without one. Leave out where the
   * platform cannot.
   */
  setCamera?(picture?: Buffer): Promise<void>
  /**
   * Cuts the device off from every network, or puts that back the way it was. Returns once apps are really offline, or
   * can use the network again. Leave out where the platform cannot.
   */
  setOffline?(isOffline: boolean): Promise<void>
  /**
   * Gives the device a fingerprint (or face) that apps can ask for. Must not touch any that someone really added. Leave
   * out these three where the platform cannot.
   */
  addFingerprint?(): Promise<void>
  /** Does nothing if addFingerprint() was not called. */
  removeFingerprint?(): Promise<void>
  /** Waits until an app asks, then answers with the right finger or a wrong one. Throws if none asks in time. */
  touchFingerprint?(isMatch: boolean, timeoutMs: number): Promise<void>
  /** Shows the notifications, and returns once they can be read. Leave out both where the platform cannot. */
  openNotifications?(): Promise<void>
  closeNotifications?(): Promise<void>
  back(): Promise<void>
  home(): Promise<void>
  /** Full-resolution PNG. */
  screenshot(): Promise<Buffer>
}
