import type { MobileDriver, Traffic } from './driver/types'

/** The most a packet takes when it carries nothing, only confirms others. */
const EMPTY_PACKET = 72
/** Less than this is no request or answer, but upkeep of the connection. */
const CONTENT = 40

/**
 * What was carried so far, with these packets added. Most empty packets are smaller than the largest one, and must not
 * count as less than nothing: enough of them would hide the next request.
 */
const add = (sum: number, bytes: number, packets: number) => Math.max(0, sum + bytes - packets * EMPTY_PACKET)

/** Follows whether the app is waiting for a server. Shows that a list is loading when nothing on the screen does. */
export class TrafficWatch {
  /** The app has asked for something, and nothing has come back yet. */
  isWaiting = false
  /** When something was last sent or received. */
  activeAt = 0
  /** False if the platform does not tell. */
  isKnown = false
  private before?: Traffic
  /** Bytes of content since the last request or answer. Adds up, since a request can be sent in parts. */
  private sent = 0
  private received = 0
  private reading?: Promise<void>

  constructor(private readonly driver: MobileDriver) {}

  /** Compares with the look before. The first one after a request misses it, so look before and after every action. */
  look(appId?: string): Promise<void> {
    return (this.reading ??= this.read(appId).finally(() => { this.reading = undefined }))
  }

  private async read(appId?: string): Promise<void> {
    const now = await this.driver.traffic?.(appId).catch(() => undefined)
    this.isKnown = !!now
    if (!now) return
    if (!this.before || this.before.appId !== now.appId) {
      this.before = now
      this.isWaiting = false
      this.activeAt = 0
      this.sent = this.received = 0
    }
    const before = this.before
    this.before = now
    this.received = add(this.received, now.receivedBytes - before.receivedBytes, now.receivedPackets - before.receivedPackets)
    this.sent = add(this.sent, now.sentBytes - before.sentBytes, now.sentPackets - before.sentPackets)
    const hasAnswer = this.received > CONTENT
    const hasRequest = this.sent > CONTENT
    // With both, the answer may belong to an earlier request. Waiting too long is better than giving up too soon.
    if (hasRequest) this.isWaiting = true
    else if (hasAnswer) this.isWaiting = false
    if (!hasAnswer && !hasRequest) return
    this.activeAt = Date.now()
    this.sent = this.received = 0
  }
}
