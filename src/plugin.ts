import { AndroidDriver } from './android/android-driver'
import type { HideKey, MobileDriver, Permissions } from './driver/types'
import { CONNECT_TASK, TOTP_TASK, type Connection } from './protocol'
import { startServer } from './server'
import { Session } from './session'
import { freshTotp, type TotpOptions } from './totp'

export type { MobileDriver } from './driver/types'

export interface CypressNativeOptions {
  /** App that cy.mobile.launchApp() opens by default, e.g. "com.example.app". */
  appId?: string
  /** Path to an .apk, installed once before the first launch. */
  apk?: string
  /** adb serial to use, e.g. "emulator-5554". Required to use a physical phone. */
  device?: string
  /** Emulator to use by name, started if it is not running. Without it, the running one or your first one is used. */
  avd?: string
  /** Leave device animations on. By default they are off on emulators during a run, and restored after it. */
  animations?: boolean
  /**
   * Answers permission alerts before they appear: "allow" (the default), "deny" or "ask", for all of them or per
   * kind, e.g. { notifications: 'deny', location: 'allow' }.
   */
  permissions?: Permissions
  /** Language that apps start in, such as "fr" or "pt-BR". The device's own by default. */
  language?: string
  /**
   * Swipes by itself to reach an element: into view before an action, and through the main list for one that is not
   * loaded yet. On by default. `timeout` limits one search through a list, 20 seconds by default.
   */
  autoSwipe?: boolean | { timeout: number }
  /**
   * How long the end of a list may take to load more, in milliseconds. By default, up to 10 seconds while the app shows
   * a spinner or waits for a server, and 1 second when it does neither.
   */
  loadTimeout?: number
  /** What cy.mobile.hideKeyboard() presses. "back" by default, which is the safest: it reaches only the keyboard. */
  hideKeyboardKey?: HideKey
  /** Replaces the built-in Android driver, e.g. with one for a device cloud. */
  driver?: MobileDriver
}

/** Call from setupNodeEvents. The device is only touched once a test uses cy.mobile. */
export function cypressNative(
  on: Cypress.PluginEvents, config: Cypress.PluginConfigOptions, options: CypressNativeOptions = {},
): Cypress.PluginConfigOptions {
  const session = new Session({
    driver: options.driver ?? new AndroidDriver(options),
    appId: options.appId,
    apk: options.apk,
    permissions: options.permissions,
    language: options.language,
    autoSwipe: options.autoSwipe,
    loadTimeout: options.loadTimeout,
    hideKeyboardKey: options.hideKeyboardKey,
    projectRoot: config.projectRoot,
    screenshotsFolder: config.screenshotsFolder || 'cypress/screenshots',
  })
  let connection: Promise<Connection> | undefined
  on('task', {
    [CONNECT_TASK]: () => (connection ??= startServer((...args) => session.handle(...args)).then((s) => s.connection)),
    // Needs no device. Answers with the error, since Cypress would repeat the secret in its own message.
    [TOTP_TASK]: ({ secret, options }: { secret: string; options?: TotpOptions }) =>
      freshTotp(secret, options).then((code) => ({ code }), (error: Error) => ({ error: error.message })),
  })
  on('after:run', () => session.close())
  return config
}
