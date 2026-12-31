import { setTimeout as sleep } from 'node:timers/promises'
import type {
  Bounds, HideKey, LaunchOptions, MobileDriver, ObserveOptions, Orientation, Snapshot, SpecialKey, Traffic,
} from '../driver/types'
import { Adb, findSdk, shellQuote } from './adb'
import { resolveDevice, type DeviceChoice } from './emulator'
import { Helper } from './helper'
import { toMobileTree, type AndroidNode } from './nodes'
import { permissionCommands } from './permissions'

/** Pixels per dp of the picture in Cypress. One dp is shown as one CSS pixel, which is two real ones on most laptops. */
const IMAGE_SCALE = 2
/** Characters. About 4 seconds of typing. */
const TYPE_AT_ONCE = 100
const INSTALL_TIMEOUT = 120_000
const LAUNCH_TIMEOUT = 20_000
const RESTART_AFTER_MS = 700
/** A launching app draws, then shifts to fit the system bars. It has to hold still this long to count as ready. */
const LAUNCH_STILL_MS = 250
const ANIMATION_SETTINGS = ['global window_animation_scale', 'global transition_animation_scale', 'global animator_duration_scale']
const ROTATION_SETTINGS = ['system accelerometer_rotation', 'system user_rotation']
const ROTATE_TIMEOUT = 1_500
const TURN_BACK_TIMEOUT = 700
/** Below this are Android's own parts, which share a user id. */
const FIRST_APP_UID = 10_000
const HIDE_KEY_CODES: Record<HideKey, number> = { back: 4, enter: 66, escape: 111 }
const KEY_CODES = { enter: 66, backspace: 67, del: 112 }

interface HelperWindow { layer: number; type: 'app' | 'keyboard'; bounds: Bounds; focused?: true; root?: AndroidNode }
interface HelperSnapshot { hash: string; image?: string; windows: HelperWindow[]; screen: [number, number, number] }

export interface AndroidOptions extends DeviceChoice {
  /** Leave the device's animations on. Off by default on emulators, since moving targets make taps miss. */
  animations?: boolean
}

export class AndroidDriver implements MobileDriver {
  private adb!: Adb
  private helper!: Helper
  private readonly reads = new Set<Promise<unknown>>()
  private closing?: Promise<void>
  /** The app that takes input, as of the last look. */
  private front?: string
  private readonly uids = new Map<string, string>()
  /** Puts the device back the way it was turned. */
  private turnBack = ''

  constructor(private readonly options: AndroidOptions = {}) {}

  async connect(): Promise<void> {
    const sdk = findSdk()
    const adb = new Adb(sdk)
    this.adb = adb.forDevice(await resolveDevice(adb, sdk, this.options))
    this.helper = new Helper(this.adb)
    await this.helper.ensureStarted()
    await this.restoreSettingsOnExit()
    if (!this.options.animations && this.adb.serial!.startsWith('emulator-')) {
      await this.adb.shell(ANIMATION_SETTINGS.map((name) => `settings put ${name} 0`).join('; '))
    }
  }

  async disconnect(): Promise<void> {
    await this.helper?.stop()
  }

  private async restoreSettingsOnExit(): Promise<void> {
    // The original values are kept on the device until restored. If a helper is killed before it can do that,
    // animations still read 0, and the next run must not take that for the original.
    const settings = [...ANIMATION_SETTINGS, ...ROTATION_SETTINGS]
    const saved = '/data/local/tmp/cypress-native-settings'
    const read = settings.map((name) => `settings get ${name}`).join('; ')
    const values = (await this.adb.shell(`[ -s ${saved} ] || { ${read}; } > ${saved}; cat ${saved}`)).split(/\s+/)
    const restore = settings.map((name, i) => (/^[\d.]+$/.test(values[i])
      ? `settings put ${name} ${values[i]}` : `settings delete ${name}`))
    this.turnBack = restore.slice(ANIMATION_SETTINGS.length).join('; ')
    const command = [...restore, `rm -f ${saved}`].join('; ')
    await this.helper.call('restoreOnExit', { command })
  }

  async observe({ since, image, idleTimeout }: ObserveOptions = {}): Promise<Snapshot> {
    while (this.closing) await this.closing
    const read = this.helper.call<HelperSnapshot>('observe', {
      since, idleTimeout, imageScale: image ? IMAGE_SCALE : 0,
    })
    this.reads.add(read)
    const raw = await read.finally(() => this.reads.delete(read))
    const [width, height, density] = raw.screen
    const windows = [...raw.windows].sort((a, b) => a.layer - b.layer)
    // While a screen opens, none may have focus yet, or none may be there at all.
    const front = windows.find((window) => window.focused) ?? windows.filter((window) => window.root).pop()
    this.front = front?.root?.package ?? this.front
    const keyboard = windows.find((window) => window.type === 'keyboard')?.bounds
    return {
      hash: raw.hash,
      image: raw.image,
      screen: { width, height, scale: density / 160 },
      keyboard,
      focusedRoot: windows.find((window) => window.focused)?.root?.id,
      roots: windows.flatMap((window) => (window.root ? [toMobileTree(window.root, !!keyboard)] : [])),
    }
  }

  /**
   * Runs something that closes an app, with no screen read in progress. If an app closes while it is being read,
   * Android waits 5 seconds for its answer, and everything else on the device connection waits too.
   */
  private async withoutReading<T>(close: () => Promise<T>): Promise<T> {
    while (this.closing) await this.closing
    const closed = Promise.allSettled(this.reads).then(close)
    this.closing = closed.then(() => {}, () => {}).finally(() => { this.closing = undefined })
    return closed
  }

  async installApp(path: string): Promise<void> {
    if (!path.toLowerCase().endsWith('.apk')) throw new Error(`Only .apk files can be installed, not ${path}`)
    this.uids.clear()
    await this.withoutReading(() => this.adb.run(['install', '-r', '-t', path], INSTALL_TIMEOUT))
  }

  async uninstallApp(appId: string): Promise<void> {
    if (!await this.adb.shell(`pm path ${shellQuote(appId)} || true`)) return
    await this.withoutReading(() => this.adb.run(['uninstall', appId], INSTALL_TIMEOUT))
  }

  async launchApp(
    appId: string, { clearState, permissions = 'allow', askAgain }: LaunchOptions & { askAgain?: boolean } = {},
  ): Promise<void> {
    const id = shellQuote(appId)
    const resolved = await this.adb.shell(
      `cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${id}`)
    const activity = resolved.split('\n').pop()!.trim()
    if (!activity.startsWith(`${appId}/`)) {
      throw new Error(`"${appId}" is not installed on the device, or has no launcher screen`)
    }
    await this.withoutReading(() => this.adb.shell(clearState ? `pm clear ${id}` : `am force-stop ${id}`))
    const commands = permissionCommands(appId, await this.adb.shell(`dumpsys package ${id}`), permissions, !!askAgain)
    if (commands.length) await this.adb.shell(commands.join('; '))
    await this.start(activity)
    await this.waitUntilLaunched(appId, activity)
  }

  private async start(activity: string): Promise<void> {
    const output = await this.adb.shell(`am start -n ${shellQuote(activity)}`)
    if (/^Error/m.test(output)) throw new Error(`Could not launch ${activity}: ${output}`)
  }

  private async waitUntilLaunched(appId: string, activity: string): Promise<void> {
    const deadline = Date.now() + LAUNCH_TIMEOUT
    let startedAt = Date.now()
    let hash = ''
    let stillSince = 0
    let showing: string[] = []
    while (Date.now() < deadline) {
      const screen = await this.helper.call<HelperSnapshot>('observe')
      showing = screen.windows.flatMap((window) => (window.root ? [window.root.package] : []))
      // An app may open with a permission prompt in front of it.
      const isShowing = showing.includes(appId) || showing.some((name) => name.endsWith('.permissioncontroller'))
      if (!isShowing || screen.hash !== hash) stillSince = Date.now()
      else if (Date.now() - stillSince >= LAUNCH_STILL_MS) return
      hash = screen.hash

      // After an install or a data wipe, Android can still be clearing up the old copy, and kills the new one with it.
      if (!isShowing && Date.now() - startedAt > RESTART_AFTER_MS) {
        if (!await this.isRunning(appId)) {
          await this.terminateApp(appId) // Otherwise Android waits 10 seconds for the killed one.
          await this.start(activity)
        }
        startedAt = Date.now()
      }
      await sleep(30)
    }
    if (showing.includes(appId)) return // On screen but never still, such as a looping animation.
    throw new Error(`"${appId}" did not appear within ${LAUNCH_TIMEOUT / 1000} seconds. ` +
      `On screen: ${showing.join(', ') || 'nothing'}. It may have crashed; check \`adb logcat\`.`)
  }

  private async isRunning(appId: string): Promise<boolean> {
    return (await this.adb.shell(`pidof ${shellQuote(appId)} || true`)) !== ''
  }

  async terminateApp(appId: string): Promise<void> {
    await this.withoutReading(() => this.adb.shell(`am force-stop ${shellQuote(appId)}`))
  }

  async openUrl(url: string): Promise<void> {
    const output = await this.adb.shell(`am start -W -a android.intent.action.VIEW -d ${shellQuote(url)}`, 30_000)
    if (/^Error/m.test(output)) throw new Error(`Could not open ${url}: ${output}`)
  }

  async tap(x: number, y: number, holdMs = 0): Promise<void> {
    await this.helper.call('tap', { x: Math.round(x), y: Math.round(y), holdMs })
  }

  async doubleTap(x: number, y: number): Promise<void> {
    await this.helper.call('doubleTap', { x: Math.round(x), y: Math.round(y) })
  }

  async swipe([x1, y1]: [number, number], [x2, y2]: [number, number], durationMs = 300): Promise<void> {
    const points = { x1, y1, x2, y2 }
    const rounded = Object.fromEntries(Object.entries(points).map(([name, value]) => [name, Math.round(value)]))
    await this.helper.call('swipe', { ...rounded, durationMs })
  }

  async reveal(id: string): Promise<boolean> {
    return this.helper.call<boolean>('reveal', { node: id })
  }

  /** Android counts this per app. Older versions may not show it. */
  async traffic(app = this.front): Promise<Traffic | undefined> {
    if (!app) return undefined
    let uid = this.uids.get(app)
    if (!uid) {
      const list = await this.adb.shell(`pm list packages -U ${shellQuote(app)}`)
      uid = list.split('\n').map((line) => /^package:(\S+) uid:(\d+)/.exec(line)).find((match) => match?.[1] === app)?.[2]
      if (!uid) return undefined
      this.uids.set(app, uid)
    }
    if (Number(uid) < FIRST_APP_UID) return undefined // Counts everything the system does, not just this app.
    const table = await this.adb.shell("dumpsys netstats | sed -n '/mAppUidStatsMap:$/,/mStatsMapA:$/p'")
    if (!table) return undefined
    const row = table.split('\n').map((line) => line.trim().split(/\s+/)).find(([id]) => id === uid)
    const [receivedBytes, receivedPackets, sentBytes, sentPackets] = (row?.slice(1) ?? [0, 0, 0, 0]).map(Number)
    return { appId: app, sentBytes, sentPackets, receivedBytes, receivedPackets }
  }

  async moveCursorToEnd(): Promise<void> {
    await this.helper.call('cursorToEnd')
  }

  async typeText(text: string): Promise<void> {
    // In parts, because the device types one key at a time and has to answer within a time limit.
    const characters = Array.from(text)
    for (let i = 0; i < characters.length; i += TYPE_AT_ONCE) {
      await this.helper.call('type', { text: characters.slice(i, i + TYPE_AT_ONCE).join('') })
    }
  }

  async setText(text: string): Promise<void> {
    await this.helper.call('setText', { text })
  }

  async pressKey(key: SpecialKey): Promise<void> {
    if (key === 'selectAll') await this.adb.shell('input keycombination 113 29') // Ctrl+A
    else await this.helper.call('key', { code: KEY_CODES[key] })
  }

  async copyText(id: string): Promise<void> {
    if (!await this.helper.call('copy', { node: id })) {
      throw new Error('the app does not allow copying it. Its text may be empty, not selectable, or a password')
    }
  }

  async paste(): Promise<void> {
    if (!await this.helper.call('paste')) throw new Error('nothing could be pasted. The clipboard may be empty')
  }

  async hideKeyboard(key: HideKey = 'back'): Promise<void> {
    await this.helper.call('hideKeyboard', { code: HIDE_KEY_CODES[key] })
  }

  /** An app that supports one orientation only stays as it is, like on a real device. */
  async rotate(orientation?: Orientation): Promise<void> {
    const isLandscape = async () => {
      const { width, height } = (await this.observe()).screen
      return width > height
    }
    const before = await isLandscape()
    if (orientation) await this.helper.call('rotate', { landscape: orientation === 'landscape' })
    else await this.adb.shell(this.turnBack)
    // Going back, it may have been that way already.
    const deadline = Date.now() + (orientation ? ROTATE_TIMEOUT : TURN_BACK_TIMEOUT)
    while (Date.now() < deadline) {
      if (await isLandscape() === (orientation ? orientation === 'landscape' : !before)) return
      await sleep(50)
    }
  }

  async back(): Promise<void> {
    await this.helper.call('back')
  }

  async home(): Promise<void> {
    await this.helper.call('home')
  }

  async screenshot(): Promise<Buffer> {
    return this.adb.execOut('screencap -p')
  }
}
