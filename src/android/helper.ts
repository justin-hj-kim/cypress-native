import type { ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import type { Adb } from './adb'

const REMOTE_JAR = '/data/local/tmp/cypress-native.jar'
const LOCAL_JAR = join(__dirname, '..', '..', 'assets', 'helper.jar')
const SOCKET_PREFIX = 'cypress-native-'
const START_TIMEOUT = 15_000
const REQUEST_TIMEOUT = 20_000
const PROCESS = '[d]ev.cypressnative.helper.Main'

interface Pending { resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }

/** The connection to our helper process on the device. Starts it, and restarts it if it dies. */
export class Helper {
  private process?: ChildProcess
  private socket?: Socket
  private port?: string
  private starting?: Promise<void>
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  constructor(private readonly adb: Adb) {}

  async call<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!this.socket) await this.ensureStarted()
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`The device did not answer "${op}" within ${REQUEST_TIMEOUT / 1000} seconds`))
      }, REQUEST_TIMEOUT)
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
      this.socket!.write(`${JSON.stringify({ ...args, id, op })}\n`)
    })
  }

  async ensureStarted(): Promise<void> {
    if (!this.socket) await (this.starting ??= this.start().finally(() => { this.starting = undefined }))
  }

  private async start(): Promise<void> {
    // Android allows one UiAutomation at a time. A helper whose Cypress has gone restores the device's settings
    // and leaves within 3 seconds, so give it that long before removing it.
    await this.adb.shell(
      `i=0; while pgrep -f '${PROCESS}' >/dev/null && [ $i -lt 40 ]; do sleep 0.1; i=$((i+1)); done; ` +
      `pkill -f '${PROCESS}'; true`)
    await this.removeStaleForwards()
    await this.adb.run(['push', LOCAL_JAR, REMOTE_JAR])
    const socketName = `${SOCKET_PREFIX}${randomBytes(4).toString('hex')}`
    this.process = this.adb.spawnShell(
      `CLASSPATH=${REMOTE_JAR} exec app_process / dev.cypressnative.helper.Main ${socketName}`)
    await this.waitUntilReady(this.process)
    this.port = await this.adb.run(['forward', 'tcp:0', `localabstract:${socketName}`])
    this.socket = await this.openSocket(Number(this.port))
  }

  /** A run that crashed leaves its port forward behind. */
  private async removeStaleForwards(): Promise<void> {
    for (const line of (await this.adb.run(['forward', '--list'])).split('\n')) {
      const [serial, port, socket] = line.split(' ')
      if (serial === this.adb.serial && socket?.startsWith(`localabstract:${SOCKET_PREFIX}`)) await this.adb.run(['forward', '--remove', port])
    }
  }

  private waitUntilReady(child: ChildProcess): Promise<void> {
    return new Promise((resolve, reject) => {
      let output = ''
      const timer = setTimeout(() => reject(new Error(`The device helper did not start. ${output}`)), START_TIMEOUT)
      const onData = (data: Buffer) => {
        output += data
        if (output.includes('READY')) { clearTimeout(timer); resolve() }
      }
      child.stdout!.on('data', onData)
      child.stderr!.on('data', onData)
      child.once('exit', () => {
        clearTimeout(timer)
        reject(new Error(`The device helper stopped while starting. ${output}`))
      })
    })
  }

  private openSocket(port: number): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = connect(port, '127.0.0.1')
      let buffered = ''
      socket.setEncoding('utf8').setNoDelay(true)
      socket.once('connect', () => resolve(socket))
      socket.once('error', reject)
      socket.on('data', (chunk: string) => {
        buffered += chunk
        const lines = buffered.split('\n')
        buffered = lines.pop()!
        lines.forEach((line) => this.settle(line))
      })
      socket.once('close', () => this.dropped())
    })
  }

  private settle(line: string): void {
    const { id, result, error } = JSON.parse(line) as { id: number; result?: unknown; error?: string }
    const request = this.pending.get(id)
    if (!request) return
    this.pending.delete(id)
    clearTimeout(request.timer)
    if (error) request.reject(new Error(error))
    else request.resolve(result)
  }

  private dropped(): void {
    this.socket = undefined
    for (const request of this.pending.values()) {
      clearTimeout(request.timer)
      request.reject(new Error('Lost the connection to the device'))
    }
    this.pending.clear()
  }

  async stop(): Promise<void> {
    if (this.socket) await this.call('shutdown').catch(() => {}) // It exits instead of answering.
    this.socket?.destroy()
    this.process?.kill()
    if (this.port) await this.adb.run(['forward', '--remove', `tcp:${this.port}`]).catch(() => {})
  }
}
