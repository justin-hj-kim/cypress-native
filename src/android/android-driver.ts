import { setTimeout as sleep } from 'node:timers/promises'
import type {
  Bounds, LaunchOptions, MobileDriver, ObserveOptions, ScreenInfo, Snapshot, SpecialKey,
} from '../driver/types'
import { Adb, findSdk, shellQuote } from './adb'
import { resolveDevice, type DeviceChoice } from './emulator'
import { Helper } from './helper'
import { toMobileNode, type AndroidNode } from './nodes'
import { permissionCommands } from './permissions'

const IMAGE_WIDTH = 540
const INSTALL_TIMEOUT = 120_000
const LAUNCH_TIMEOUT = 20_000
const RESTART_AFTER_MS = 700
/** A launching app draws, then shifts to fit the system bars. It has to hold still this long to count as ready. */
const LAUNCH_STILL_MS = 250
const ANIMATION_SETTINGS = ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']
const KEY_CODES = { enter: 66, backspace: 67, del: 112 }

interface HelperWindow { layer: number; type: 'app' | 'keyboard'; bounds: Bounds; root?: AndroidNode }
interface HelperSnapshot { hash: string; image?: string; windows: HelperWindow[] }

export interface AndroidOptions extends DeviceChoice {
  /** Leave the device's animations on. Off by default on emulators, since moving targets make taps miss. */
  animations?: boolean
}

export class AndroidDriver implements MobileDriver {
  private adb!: Adb
  private helper!: Helper
  private screen!: ScreenInfo

  constructor(private readonly options: AndroidOptions = {}) {}

  async connect(): Promise<void> {
    const sdk = findSdk()
    const adb = new Adb(sdk)
    this.adb = adb.forDevice(await resolveDevice(adb, sdk, this.options))
    this.screen = await this.readScreen()
    this.helper = new Helper(this.adb)
    await this.helper.ensureStarted()
    if (!this.options.animations && this.adb.serial!.startsWith('emulator-')) await this.turnOffAnimations()
  }

  async disconnect(): Promise<void> {
    await this.helper?.stop()
  }

  private async turnOffAnimations(): Promise<void> {
    // The original values are kept on the device until restored. If a helper is killed before it can do that,
    // the settings still read 0, and the next run must not take that for the original.
    const saved = '/data/local/tmp/cypress-native-animations'
    const read = ANIMATION_SETTINGS.map((name) => `settings get global ${name}`).join('; ')
    const values = (await this.adb.shell(`[ -s ${saved} ] || { ${read}; } > ${saved}; cat ${saved}`)).split(/\s+/)
    const command = [...ANIMATION_SETTINGS.map((name, i) => (/^[\d.]+$/.test(values[i])
      ? `settings put global ${name} ${values[i]}` : `settings delete global ${name}`)), `rm -f ${saved}`].join('; ')
    await this.helper.call('restoreOnExit', { command })
    await this.adb.shell(ANIMATION_SETTINGS.map((name) => `settings put global ${name} 0`).join('; '))
  }

  private async readScreen(): Promise<ScreenInfo> {
    // Each command prints "Physical ..." and, when changed, "Override ..." after it. The last one applies.
    const size = [...(await this.adb.shell('wm size')).matchAll(/(\d+)x(\d+)/g)].pop()
    const density = [...(await this.adb.shell('wm density')).matchAll(/density: (\d+)/g)].pop()
    if (!size || !density) throw new Error('Could not read the device screen size')
    return { width: Number(size[1]), height: Number(size[2]), scale: Number(density[1]) / 160 }
  }

  async observe({ since, image, idleTimeout }: ObserveOptions = {}): Promise<Snapshot> {
    const raw = await this.helper.call<HelperSnapshot>('observe', {
      since, idleTimeout, imageWidth: image ? IMAGE_WIDTH : 0,
    })
    const windows = [...raw.windows].sort((a, b) => a.layer - b.layer)
    return {
      hash: raw.hash,
      image: raw.image,
      screen: this.screen,
      keyboard: windows.find((window) => window.type === 'keyboard')?.bounds,
      roots: windows.flatMap((window) => (window.root ? [toMobileNode(window.root)] : [])),
    }
  }

  async installApp(path: string): Promise<void> {
    await this.adb.run(['install', '-r', '-t', path], INSTALL_TIMEOUT)
  }

  async launchApp(appId: string, { clearState, permissions = 'allow' }: LaunchOptions = {}): Promise<void> {
    const id = shellQuote(appId)
    const resolved = await this.adb.shell(
      `cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${id}`)
    const activity = resolved.split('\n').pop()!.trim()
    if (!activity.startsWith(`${appId}/`)) {
      throw new Error(`"${appId}" is not installed on the device, or has no launcher screen`)
    }
    await this.adb.shell(clearState ? `pm clear ${id}` : `am force-stop ${id}`)
    const commands = permissionCommands(appId, await this.adb.shell(`dumpsys package ${id}`), permissions, !!clearState)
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
    await this.adb.shell(`am force-stop ${shellQuote(appId)}`)
  }

  async openUrl(url: string): Promise<void> {
    const output = await this.adb.shell(`am start -W -a android.intent.action.VIEW -d ${shellQuote(url)}`, 30_000)
    if (/^Error/m.test(output)) throw new Error(`Could not open ${url}: ${output}`)
  }

  async tap(x: number, y: number, holdMs = 0): Promise<void> {
    await this.helper.call('tap', { x: Math.round(x), y: Math.round(y), holdMs })
  }

  async swipe([x1, y1]: [number, number], [x2, y2]: [number, number], durationMs = 300): Promise<void> {
    const points = { x1, y1, x2, y2 }
    const rounded = Object.fromEntries(Object.entries(points).map(([name, value]) => [name, Math.round(value)]))
    await this.helper.call('swipe', { ...rounded, durationMs })
  }

  async typeText(text: string): Promise<void> {
    await this.helper.call('type', { text })
  }

  async setText(text: string): Promise<void> {
    await this.helper.call('setText', { text })
  }

  async pressKey(key: SpecialKey): Promise<void> {
    if (key === 'selectAll') await this.adb.shell('input keycombination 113 29') // Ctrl+A
    else await this.helper.call('key', { code: KEY_CODES[key] })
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
