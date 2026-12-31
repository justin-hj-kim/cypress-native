import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface DeviceEntry { serial: string; state: string }

export function findSdk(): string {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(homedir(), 'Library/Android/sdk'),
    join(homedir(), 'Android/Sdk'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android/Sdk'),
  ]
  const sdk = candidates.find((path) => path && existsSync(join(path, 'platform-tools')))
  if (!sdk) throw new Error('Android SDK not found. Install Android Studio, or set ANDROID_HOME to your SDK folder.')
  return sdk
}

function execute(file: string, args: string[], timeout: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout)
      const output = `${stderr}${stdout}`.trim()
      const reason = error.killed ? `timed out after ${timeout} ms` : output || error.message
      reject(new Error(`adb ${args.join(' ')} failed: ${reason}`))
    })
  })
}

/** Quotes one argument for the shell on the device. `adb shell` joins its arguments with spaces. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export class Adb {
  private readonly path: string

  constructor(private readonly sdk: string, readonly serial?: string) {
    this.path = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  }

  forDevice(serial: string): Adb {
    return new Adb(this.sdk, serial)
  }

  private withSerial(args: string[]): string[] {
    return this.serial ? ['-s', this.serial, ...args] : args
  }

  async run(args: string[], timeout = 15_000): Promise<string> {
    return (await execute(this.path, this.withSerial(args), timeout)).toString('utf8').trim()
  }

  async shell(command: string, timeout?: number): Promise<string> {
    return this.run(['shell', command], timeout)
  }

  async execOut(command: string, timeout = 15_000): Promise<Buffer> {
    return execute(this.path, this.withSerial(['exec-out', command]), timeout)
  }

  spawnShell(command: string): ChildProcess {
    return spawn(this.path, this.withSerial(['shell', command]), { stdio: ['ignore', 'pipe', 'pipe'] })
  }

  async devices(): Promise<DeviceEntry[]> {
    const lines = (await this.run(['devices'])).split('\n').slice(1)
    return lines.map((line) => line.trim().split(/\s+/)).filter((parts) => parts.length === 2)
      .map(([serial, state]) => ({ serial, state }))
  }
}
