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
  password: boolean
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
  /** Base64 JPEG. Left out when nothing changed since `since`. */
  image?: string
}

export interface ObserveOptions {
  since?: string
  image?: boolean
  /** Wait up to this long for the screen to settle first. */
  idleTimeout?: number
}

export interface LaunchOptions {
  /** Wipe the app's data and permissions first. */
  clearState?: boolean
}

export type SpecialKey = 'enter' | 'backspace' | 'del' | 'selectAll'

/**
 * Everything a platform has to provide. Android emulators implement it today;
 * iOS simulators or a device cloud would be further implementations.
 */
export interface MobileDriver {
  connect(): Promise<void>
  disconnect(): Promise<void>
  observe(options?: ObserveOptions): Promise<Snapshot>
  installApp(path: string): Promise<void>
  launchApp(appId: string, options?: LaunchOptions): Promise<void>
  terminateApp(appId: string): Promise<void>
  openUrl(url: string): Promise<void>
  tap(x: number, y: number, holdMs?: number): Promise<void>
  swipe(from: [number, number], to: [number, number], durationMs?: number): Promise<void>
  /** Types into the focused field, after whatever it already holds. */
  typeText(text: string): Promise<void>
  /** Replaces the focused field's text. */
  setText(text: string): Promise<void>
  pressKey(key: SpecialKey): Promise<void>
  back(): Promise<void>
  home(): Promise<void>
  /** Full-resolution PNG. */
  screenshot(): Promise<Buffer>
}
