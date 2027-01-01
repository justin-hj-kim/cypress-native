import type { ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type {
  Bounds, GeoLocation, HideKey, LaunchOptions, MobileDriver, ObserveOptions, Orientation, Snapshot, SpecialKey, Traffic,
} from '../driver/types'
import { Adb, findSdk, shellQuote } from './adb'
import { resolveDevice, type DeviceChoice } from './emulator'
import { Helper } from './helper'
import { toMobileTree, type AndroidNode } from './nodes'
import { permissionCommands } from './permissions'
import { parseNetwork, READ_NETWORK, type Network } from './network'
import { abovePicture, recording, startPose, type Pose } from './virtual-room'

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
/** With it, no notification slides in for 2 minutes after airplane mode, so setOffline() would change later tests. */
const COOLDOWN_SETTING = 'system notification_cooldown_enabled'
const ROTATION_SETTINGS = ['system accelerometer_rotation', 'system user_rotation']
/** The combined source that most apps use follows these two. */
const LOCATION_SOURCES = ['gps', 'network']
const PHOTO_OR_VIDEO = /^\.(jpe?g|png|gif|webp|heic|heif|bmp|mp4|mov|webm|3gp|mkv)$/i
/** Kept on the device, so files are removed even if Cypress crashes. */
const ADDED_FILES = '/data/local/tmp/cypress-native-files'
/** Tells Android's list of photos and files about a change. */
const SCAN = 'content call --uri content://media --method scan_file --arg'
/**
 * Android's file picker remembers that a device has no photos at all, and if it runs in the background while the first one
 * arrives, it goes on leaving them out. This ends it only if it is in the background, so never while a test uses it.
 */
const END_IDLE_PICKER = 'am kill com.google.android.documentsui; am kill com.android.documentsui'
const REMOVE_ADDED_FILES = `[ -f ${ADDED_FILES} ] && while IFS= read -r file; do rm -f "$file"; ` +
  `${SCAN} "$file" </dev/null >/dev/null; done <${ADDED_FILES}; rm -f ${ADDED_FILES}`
/** Kept on the device while its camera sees a picture: how it was held before, in case Cypress crashes. */
const HELD = '/data/local/tmp/cypress-native-camera'
const SYSTEM_UI = 'com.android.systemui'
/** On the device while it is offline: the commands that connect it again, in case nothing else gets to do it. */
const OFFLINE = '/data/local/tmp/cypress-native-offline'
/** What Android Studio calls Finger 1, and one that nobody adds. */
const FINGER = '1'
const OTHER_FINGER = '9'
/** A prompt is there before it takes a finger. */
const PROMPT_MS = 300
const SHADE_TIMEOUT = 3_000
/** Before anything opens an app, too: it would open behind them. */
const CLOSE_SHADE = 'cmd statusbar collapse'
/** How long Android may take to disconnect, and to connect again: first to mobile data, then to Wi-Fi. */
const OFFLINE_TIMEOUT = 3_000
const ONLINE_TIMEOUT = 20_000
/** When to send the picture again after an app opens the camera, in milliseconds. */
const RESEND_AFTER = [300, 1200]
const REAL_LOCATION = [...LOCATION_SOURCES.map((source) => `cmd location providers remove-test-provider ${source}`),
  'appops set com.android.shell android:mock_location default'].join('; ')
const ROTATE_TIMEOUT = 1_500
const TURN_BACK_TIMEOUT = 700
/** Below this are Android's own parts, which share a user id. */
const FIRST_APP_UID = 10_000
const HIDE_KEY_CODES: Record<HideKey, number> = { back: 4, enter: 66, escape: 111 }
const KEY_CODES = { enter: 66, backspace: 67, del: 112, paste: 279 }
/** Held down together, by their numbers: Ctrl+A and Ctrl+End. */
const KEY_COMBINATIONS = { selectAll: '113 29', end: '113 123' }

interface HelperWindow { layer: number; type: 'app' | 'keyboard'; bounds: Bounds; focused?: true; root?: AndroidNode }
interface HelperSnapshot { hash: string; image?: string; windows: HelperWindow[]; screen: [width: number, height: number, density: number, turns: number] }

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
  /** Commands that the helper runs on the device when Cypress ends, however it ends. */
  private readonly onExit = new Set<string>()
  private hasFakeLocation = false
  /** How to connect again, and to what, while the device is offline. */
  private online?: { network: Network; restore: string }
  /** Whose finger touchFingerprint() uses: one that is really on the emulator, or a simulated one. */
  private fingerprint?: 'real' | 'simulated'
  /** How the screen is turned, in quarter turns, as of the last look. */
  private turns = 0
  /** Holds the picture that the camera sees. The emulator reads it again whenever an app opens the camera. */
  private pictures?: string
  private picture?: string
  /** Android's camera log, while the camera sees a picture. */
  private cameraLog?: ChildProcess
  private resending: Promise<unknown> = Promise.resolve()
  private readonly flutterApps = new Map<string, Promise<boolean>>()

  constructor(private readonly options: AndroidOptions = {}) {}

  async connect(): Promise<void> {
    const sdk = findSdk()
    const adb = new Adb(sdk)
    this.adb = adb.forDevice(await resolveDevice(adb, sdk, this.options))
    this.helper = new Helper(this.adb)
    await this.helper.ensureStarted()
    await this.restoreSettingsOnExit()
    await this.setCamera() // In case a crash left a picture.
    await this.adb.shell(`[ ! -f ${OFFLINE} ] || sh ${OFFLINE}`) // Or left the device offline.
    await this.helper.call('removeLeftoverFingerprint')
    if (this.adb.serial!.startsWith('emulator-')) {
      const off = [...(this.options.animations ? [] : ANIMATION_SETTINGS), COOLDOWN_SETTING]
      await this.adb.shell(`${off.map((name) => `settings put ${name} 0`).join('; ')}; true`) // Older versions may not know all.
    }
  }

  async disconnect(): Promise<void> {
    if (this.pictures) await this.setCamera().catch(() => {}) // The emulator may be gone.
    await this.removeFingerprint().catch(() => {})
    await this.helper?.stop()
  }

  private async restoreSettingsOnExit(): Promise<void> {
    // The original values are kept on the device until restored. If a helper is killed before it can do that,
    // animations still read 0, and the next run must not take that for the original.
    const settings = [...ANIMATION_SETTINGS, ...ROTATION_SETTINGS, COOLDOWN_SETTING]
    const saved = '/data/local/tmp/cypress-native-settings'
    const read = settings.map((name) => `settings get ${name}`).join('; ')
    const values = (await this.adb.shell(`[ -s ${saved} ] || { ${read}; } > ${saved}; cat ${saved}`)).split(/\s+/)
    const restore = settings.map((name, i) => (/^[\d.]+$/.test(values[i])
      ? `settings put ${name} ${values[i]}` : `settings delete ${name}`))
    this.turnBack = restore.slice(ANIMATION_SETTINGS.length, -1).join('; ')
    await this.runOnExit([...restore, `rm -f ${saved}`].join('; '))
  }

  private async runOnExit(command: string): Promise<void> {
    if (this.onExit.has(command)) return
    this.onExit.add(command)
    await this.helper.call('restoreOnExit', { command: [...this.onExit].join('; ') })
  }

  async observe({ since, image, idleTimeout }: ObserveOptions = {}): Promise<Snapshot> {
    while (this.closing) await this.closing
    const read = this.helper.call<HelperSnapshot>('observe', {
      since, idleTimeout, imageScale: image ? IMAGE_SCALE : 0,
    })
    this.reads.add(read)
    const raw = await read.finally(() => this.reads.delete(read))
    const [width, height, density, turns] = raw.screen
    this.turns = turns
    const windows = [...raw.windows].sort((a, b) => a.layer - b.layer)
    // While a screen opens, none may have focus yet, or none may be there at all.
    const front = windows.find((window) => window.focused) ?? windows.filter((window) => window.root).pop()
    this.front = front?.root?.package ?? this.front
    const keyboard = windows.find((window) => window.type === 'keyboard')?.bounds
    const roots = await Promise.all(windows.flatMap(({ root }) => (root
      ? [this.isFlutter(root.package).then((isFlutter) => toMobileTree(root, !!keyboard, isFlutter))] : [])))
    return {
      hash: raw.hash,
      image: raw.image,
      screen: { width, height, scale: density / 160 },
      keyboard,
      focusedRoot: windows.find((window) => window.focused)?.root?.id,
      roots,
    }
  }

  /** Flutter apps are the ones that bring its engine along. */
  private isFlutter(appId: string): Promise<boolean> {
    let answer = this.flutterApps.get(appId)
    if (!answer) {
      const list = `for file in $(pm path ${shellQuote(appId)} | cut -d: -f2-); do unzip -l "$file"; done 2>/dev/null`
      answer = this.adb.shell(`${list} | grep -c libflutter.so || true`).then((count) => Number(count) > 0, () => false)
      this.flutterApps.set(appId, answer)
    }
    return answer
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
    this.flutterApps.clear()
    await this.withoutReading(() => this.adb.run(['install', '-r', '-t', path], INSTALL_TIMEOUT))
  }

  async uninstallApp(appId: string): Promise<void> {
    if (!await this.adb.shell(`pm path ${shellQuote(appId)} || true`)) return
    await this.withoutReading(() => this.adb.run(['uninstall', appId], INSTALL_TIMEOUT))
  }

  async launchApp(
    appId: string, { clearState, permissions = 'allow', askAgain, language }: LaunchOptions & { askAgain?: boolean } = {},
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
    if (language !== undefined) await this.setLanguage(appId, language)
    await this.start(activity)
    await this.waitUntilLaunched(appId, activity)
  }

  private async setLanguage(appId: string, language: string): Promise<void> {
    const id = shellQuote(appId)
    const set = (value: string) => `cmd locale set-app-locales ${id} --locales ${shellQuote(value)}`
    if (language) await this.runOnExit(set(''))
    const output = await this.adb.shell(`${set(language)} 2>&1; cmd locale get-app-locales ${id} 2>&1`)
    if (/\[.*\]/.test(output)) return
    throw new Error(`the language of an app can only be set on Android 13 or newer (${output})`)
  }

  private async start(activity: string): Promise<void> {
    const output = await this.adb.shell(`${CLOSE_SHADE}; am start -n ${shellQuote(activity)}`)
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
        || await this.isBehindPrompt(appId, screen)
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

  /** An app that is locked asks for a fingerprint as it opens. Android then reports only its own prompt, not the app. */
  private async isBehindPrompt(appId: string, { windows }: HelperSnapshot): Promise<boolean> {
    if (!windows.some((window) => window.focused && window.root?.package === SYSTEM_UI)) return false
    const resumed = await this.adb.shell('dumpsys activity activities | grep -i topResumedActivity || true')
    return resumed.includes(` ${appId}/`)
  }

  private async isRunning(appId: string): Promise<boolean> {
    return (await this.adb.shell(`pidof ${shellQuote(appId)} || true`)) !== ''
  }

  async terminateApp(appId: string): Promise<void> {
    await this.withoutReading(() => this.adb.shell(`am force-stop ${shellQuote(appId)}`))
  }

  async openUrl(url: string): Promise<void> {
    const output = await this.adb.shell(`${CLOSE_SHADE}; am start -W -a android.intent.action.VIEW -d ${shellQuote(url)}`, 30_000)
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
    if (key === 'selectAll' || key === 'end') await this.adb.shell(`input keycombination ${KEY_COMBINATIONS[key]}`)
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
      if (await isLandscape() === (orientation ? orientation === 'landscape' : !before)) break
      await sleep(50)
    }
    if (this.pictures) await this.aim(abovePicture(this.turns))
  }

  async addFingerprint(): Promise<void> {
    if (this.fingerprint) return
    // Simulating one deletes those that are really on the device, so never do that.
    if (await this.helper.call<number>('fingerprints')) {
      if (!this.adb.serial!.startsWith('emulator-')) {
        throw new Error('this device has a real fingerprint on it, which a simulated one would delete. Use a device without one, or an emulator')
      }
      this.fingerprint = 'real'
      return
    }
    await this.helper.call('addFingerprint')
    this.fingerprint = 'simulated'
  }

  async removeFingerprint(): Promise<void> {
    const { fingerprint } = this
    this.fingerprint = undefined
    if (fingerprint === 'simulated') await this.helper.call('removeFingerprint')
  }

  async touchFingerprint(isMatch: boolean, timeoutMs: number): Promise<void> {
    if (!this.fingerprint) throw new Error('the device has no fingerprint yet. Call cy.mobile.addFingerprint() first')
    const deadline = Date.now() + timeoutMs
    while (!await this.isAskingForFingerprint()) {
      if (Date.now() > deadline) throw new Error(`no app asked for a fingerprint within ${timeoutMs} ms`)
      await sleep(50)
    }
    await sleep(PROMPT_MS)
    if (this.fingerprint === 'simulated') {
      await this.helper.call('touchFingerprint', { match: isMatch })
      return
    }
    await this.console('finger', 'touch', isMatch ? FINGER : OTHER_FINGER)
    await this.console('finger', 'remove')
  }

  private async isAskingForFingerprint(): Promise<boolean> {
    return /^Current operation: .*Authentication/m.test(await this.adb.shell('dumpsys fingerprint'))
  }

  async openNotifications(): Promise<void> {
    await this.runOnExit(CLOSE_SHADE)
    await this.adb.shell('cmd statusbar expand-notifications')
    const deadline = Date.now() + SHADE_TIMEOUT
    while ((await this.observe()).focusedRoot === undefined || this.front !== SYSTEM_UI) {
      if (Date.now() > deadline) throw new Error('the device did not open its notifications')
      await sleep(50)
    }
  }

  async closeNotifications(): Promise<void> {
    await this.adb.shell(CLOSE_SHADE)
  }

  async setOffline(isOffline: boolean): Promise<void> {
    if (!isOffline) {
      if (!this.online) return
      const { network, restore } = this.online
      await this.adb.shell(restore)
      this.online = undefined
      // Until Android is back on the same kind of network, apps would see their connections break once more.
      await this.waitForNetwork(ONLINE_TIMEOUT, (now) => now?.type === network.type && now.isValidated >= network.isValidated)
      return
    }
    if (this.online) return
    if (/:\d+$|_adb-tls/.test(this.adb.serial!)) {
      throw new Error('this device is connected over the network, so going offline would cut it off from Cypress too. Use a cable, or an emulator')
    }
    const network = await this.network()
    if (!network) return
    const hasWifi = await this.adb.shell('settings get global wifi_on') !== '0'
    const restore = `cmd connectivity airplane-mode disable${hasWifi ? '; svc wifi enable' : ''}; rm -f ${OFFLINE}`
    await this.adb.shell(`echo ${shellQuote(restore)} > ${OFFLINE}`)
    await this.runOnExit(restore)
    this.online = { network, restore }
    await this.adb.shell('cmd connectivity airplane-mode enable')
    if (await this.waitForNetwork(OFFLINE_TIMEOUT, (now) => !now)) return
    // Android leaves Wi-Fi on in airplane mode for people who turned it on there before.
    await this.adb.shell('svc wifi disable')
    if (await this.waitForNetwork(OFFLINE_TIMEOUT, (now) => !now)) return
    throw new Error(`the device stays connected in airplane mode, through ${(await this.network())?.type}. Android 11 or newer is needed, without a network cable`)
  }

  private async network(): Promise<Network | undefined> {
    return parseNetwork(await this.adb.shell(READ_NETWORK))
  }

  private async waitForNetwork(timeout: number, isReady: (now?: Network) => boolean): Promise<boolean> {
    const deadline = Date.now() + timeout
    while (!isReady(await this.network())) {
      if (Date.now() > deadline) return false
      await sleep(50)
    }
    return true
  }

  async setCamera(picture?: Buffer): Promise<void> {
    if (!picture) {
      const held = await this.adb.shell(`cat ${HELD} 2>/dev/null || true`)
      if (!held.trim()) return // The camera was never changed, for example because this is a real device.
      this.cameraLog?.kill()
      this.cameraLog = undefined
      this.picture = undefined
      await this.resending
      await this.console('virtualscene-image', 'table')
      await this.aim(startPose(held))
      await this.adb.shell(`rm -f ${HELD}`)
      if (this.pictures) await rm(this.pictures, { recursive: true, force: true })
      this.pictures = undefined
      return
    }
    if (!this.adb.serial!.startsWith('emulator-')) {
      throw new Error('it only works on emulators. The camera of a real device sees what is in front of it')
    }
    await this.requireVirtualRoom()
    if (!this.pictures) {
      await this.adb.shell(`echo ${shellQuote(await this.console('sensor', 'get', 'acceleration'))} > ${HELD}`)
      this.pictures = await mkdtemp(join(tmpdir(), 'cypress-native-'))
    }
    await this.observe() // For how the screen is turned.
    const path = join(this.pictures, `${Date.now()}.png`)
    await writeFile(path, picture)
    this.picture = path
    await this.console('virtualscene-image', 'table', path)
    await this.aim(abovePicture(this.turns))
    this.resendWhenOpened()
  }

  /**
   * Do not remove this as a duplicate. When an app opens the camera, the emulator now and then shows a black square
   * instead of the picture, or nothing, until the camera closes. Sending a picture while the camera is open always
   * works, so this sends it again then. See "The black square" in docs/how-it-works.md.
   */
  private resendWhenOpened(): void {
    if (this.cameraLog) return
    this.cameraLog = this.adb.spawnShell('logcat -T 1 -s CameraService:I')
    this.cameraLog.on('error', () => {})
    this.cameraLog.stdout?.on('data', (lines: Buffer) => {
      if (!/connect call/.test(lines.toString())) return
      const path = this.picture
      for (const delay of RESEND_AFTER) {
        setTimeout(() => {
          if (!path || path !== this.picture) return // Replaced or taken away.
          this.resending = this.console('virtualscene-image', 'table', path).catch(() => {})
        }, delay).unref()
      }
    })
  }

  private async aim(pose: Pose): Promise<void> {
    const folder = await mkdtemp(join(tmpdir(), 'cypress-native-'))
    const path = join(folder, 'pose')
    await writeFile(path, recording(pose))
    await this.console('automation', 'play', path).finally(() => rm(folder, { recursive: true, force: true }))
  }

  private async requireVirtualRoom(): Promise<void> {
    const folder = (await this.console('avd', 'path')).split('\n')[0].trim()
    const settings = await readFile(join(folder, 'hardware-qemu.ini'), 'utf8').catch(() => '')
    const camera = /^hw\.camera\.back *= *(.*)$/m.exec(settings)?.[1].trim()
    if (!camera || camera === 'virtualscene') return
    throw new Error(`the emulator's back camera is set to "${camera}". Edit the device in Android Studio's Device Manager, ` +
      'set the back camera to VirtualScene, and restart the emulator')
  }

  /** Runs a command of the emulator itself, rather than on the device in it. */
  private async console(...command: string[]): Promise<string> {
    const output = (await this.adb.run(['emu', ...command])).replace(/\r/g, '')
    if (/^KO/m.test(output)) throw new Error(`the emulator refused "${command.slice(0, 2).join(' ')}": ${output}. Updating the Android Emulator may help`)
    return output
  }

  async setLocation(location?: GeoLocation): Promise<void> {
    if (!location) {
      await this.helper.call('repeat', { command: '' })
      await this.adb.shell(REAL_LOCATION)
      this.hasFakeLocation = false
      return
    }
    if (!this.hasFakeLocation) {
      if (/false/.test(await this.adb.shell('cmd location is-location-enabled'))) {
        throw new Error("location is switched off in the device's settings, so no app can use it")
      }
      await this.runOnExit(REAL_LOCATION)
      await this.adb.shell(['appops set com.android.shell android:mock_location allow', ...LOCATION_SOURCES.flatMap((source) =>
        [`cmd location providers add-test-provider ${source}`, `cmd location providers set-test-provider-enabled ${source} true`])].join(' && '))
      this.hasFakeLocation = true
    }
    const { latitude, longitude, accuracy = 5 } = location
    const command = LOCATION_SOURCES.map((source) => `cmd location providers set-test-provider-location ${source} ` +
      `--location ${Number(latitude)},${Number(longitude)} --accuracy ${Number(accuracy)}`).join(' && ')
    await this.adb.shell(command)
    await this.helper.call('repeat', { command })
  }

  async addFile(path: string): Promise<void> {
    const name = basename(path)
    const folder = `/sdcard/${PHOTO_OR_VIDEO.test(extname(name)) ? 'DCIM/Camera' : 'Download'}`
    const target = `${folder}/${name}`
    const file = shellQuote(target)
    await this.runOnExit(REMOVE_ADDED_FILES)
    // Never replaces or removes a file that was on the device before.
    const isTaken = `[ -e ${file} ] && ! grep -qxF ${file} ${ADDED_FILES} 2>/dev/null`
    if (await this.adb.shell(`if ${isTaken}; then echo taken; else mkdir -p ${folder}; echo ${file} >>${ADDED_FILES}; ${END_IDLE_PICKER}; fi`)) {
      throw new Error(`the device already has a file called "${name}" in ${folder}. Rename yours`)
    }
    await this.adb.run(['push', path, target], INSTALL_TIMEOUT)
    // Pushing keeps the date of the file, and pickers show the newest first.
    await this.adb.shell(`touch ${file}; ${SCAN} ${file}`)
  }

  async removeAddedFiles(): Promise<void> {
    await this.adb.shell(REMOVE_ADDED_FILES)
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
