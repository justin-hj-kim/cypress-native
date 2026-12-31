import { execFile, spawn } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Adb } from './adb'

const BOOT_TIMEOUT = 180_000

export interface DeviceChoice {
  /** adb serial, e.g. emulator-5554. Required to use a physical phone. */
  device?: string
  /** Emulator to use by name, started if it is not running. */
  avd?: string
}

/** Finds the device to test on, starting an emulator when none is running. */
export async function resolveDevice(adb: Adb, sdk: string, choice: DeviceChoice): Promise<string> {
  const online = (await adb.devices()).filter((device) => device.state === 'device').map((device) => device.serial)
  // ANDROID_SERIAL is what adb itself uses, handy for running suites side by side.
  const device = choice.device ?? (choice.avd ? undefined : process.env.ANDROID_SERIAL)
  if (device) {
    if (online.includes(device)) return device
    throw new Error(`Device "${device}" is not connected. Connected: ${online.join(', ') || 'none'}.`)
  }
  // A phone someone plugged in to charge is never picked by accident.
  const emulators = online.filter((serial) => serial.startsWith('emulator-'))
  if (choice.avd) return await findRunning(adb, emulators, choice.avd) ?? bootEmulator(adb, sdk, choice.avd)
  if (emulators.length === 1) return emulators[0]
  if (emulators.length > 1) {
    throw new Error(`Several emulators are running (${emulators.join(', ')}). ` +
      'Set "device" to one of these, or "avd" to an emulator name.')
  }
  return bootEmulator(adb, sdk)
}

async function findRunning(adb: Adb, serials: string[], avd: string): Promise<string | undefined> {
  for (const serial of serials) {
    // Answers with the name, then "OK" on its own line.
    const name = await adb.forDevice(serial).run(['emu', 'avd', 'name']).catch(() => '')
    if (name.split(/\r?\n/)[0].trim() === avd) return serial
  }
  return undefined
}

async function bootEmulator(adb: Adb, sdk: string, requested?: string): Promise<string> {
  const binary = join(sdk, 'emulator', 'emulator')
  const { stdout } = await promisify(execFile)(binary, ['-list-avds'])
  const avds = stdout.split('\n').map((line) => line.trim()).filter((line) => /^[\w.-]+$/.test(line))
  const avd = requested ?? avds[0]
  if (!avd) throw new Error('No Android emulator exists yet. Create one in Android Studio > Device Manager.')
  if (!avds.includes(avd)) throw new Error(`Emulator "${avd}" does not exist. Available: ${avds.join(', ')}.`)

  // Left running on purpose, so the next run starts straight away.
  spawn(binary, ['-avd', avd], { detached: true, stdio: 'ignore' }).unref()
  const deadline = Date.now() + BOOT_TIMEOUT
  let answers = 0
  while (Date.now() < deadline) {
    const online = (await adb.devices()).filter((d) => d.serial.startsWith('emulator-') && d.state === 'device')
    const serial = await findRunning(adb, online.map((d) => d.serial), avd)
    // On its first start an emulator reports that it booted, then drops the connection once more.
    answers = serial && await isReady(adb.forDevice(serial)) ? answers + 1 : 0
    if (serial && answers === 2) return serial
    await sleep(500)
  }
  throw new Error(`Emulator "${avd}" did not finish starting within ${BOOT_TIMEOUT / 1000} seconds.`)
}

async function isReady(adb: Adb): Promise<boolean> {
  try {
    const [booted] = (await adb.shell('getprop sys.boot_completed && wm size && pm path android')).split('\n')
    return booted.trim() === '1'
  } catch {
    return false
  }
}
