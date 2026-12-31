import { AndroidDriver } from './android/android-driver'
import type { MobileDriver, Permissions } from './driver/types'
import { CONNECT_TASK, type Connection } from './protocol'
import { startServer } from './server'
import { Session } from './session'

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
    projectRoot: config.projectRoot,
    screenshotsFolder: config.screenshotsFolder || 'cypress/screenshots',
  })
  let connection: Promise<Connection> | undefined
  on('task', {
    [CONNECT_TASK]: () => (connection ??= startServer((...args) => session.handle(...args)).then((s) => s.connection)),
  })
  on('after:run', () => session.close())
  return config
}
