import { createHmac } from 'node:crypto'

export interface TotpOptions {
  /** Length of the code. 6 by default. */
  digits?: number
  /** Seconds that a code is valid. 30 by default. */
  period?: number
  /** "SHA1" by default, which is what nearly every service uses. */
  algorithm?: 'SHA1' | 'SHA256' | 'SHA512'
  /** Waits for the next code if this one has less time left, so it doesn't expire while it is typed. 5 by default. */
  minSecondsLeft?: number
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeSecret(secret: string): Buffer {
  const text = secret.replace(/[\s-]|=+$/g, '').toUpperCase()
  // The secret itself stays out of the message, which can end up in logs.
  if (!/^[A-Z2-7]{2,}$/.test(text)) {
    throw new Error('the secret is not valid base32, which has only the letters A to Z and digits 2 to 7. A raw secret has to be base32-encoded first')
  }
  const bits = Array.from(text, (letter) => BASE32.indexOf(letter).toString(2).padStart(5, '0')).join('')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)))
}

/** The code an authenticator app shows at `now`, as described in RFC 6238, and how long it stays valid. */
export function totp(secret: string, options: TotpOptions = {}, now = Date.now()): { code: string; msLeft: number } {
  const { digits = 6, period = 30, algorithm = 'SHA1' } = options
  if (!Number.isInteger(digits) || digits < 4 || digits > 10) throw new Error('"digits" has to be a whole number from 4 to 10')
  if (!Number.isInteger(period) || period < 1) throw new Error('"period" has to be a whole number of seconds')
  if (!['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) throw new Error('"algorithm" has to be "SHA1", "SHA256" or "SHA512"')
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / period)))
  const hash = createHmac(algorithm, decodeSecret(secret)).update(counter).digest()
  const number = hash.readUInt32BE(hash[hash.length - 1] & 15) & 0x7fffffff
  return { code: String(number % 10 ** digits).padStart(digits, '0'), msLeft: period * 1000 - (now % (period * 1000)) }
}

/** The current code, or the next one if this one is about to expire. */
export async function freshTotp(secret: string, options: TotpOptions = {}): Promise<string> {
  const { period = 30, minSecondsLeft = Math.min(5, period / 2) } = options
  if (!(minSecondsLeft >= 0 && minSecondsLeft < period)) throw new Error('"minSecondsLeft" has to be less than "period"')
  const { code, msLeft } = totp(secret, options)
  if (msLeft >= minSecondsLeft * 1000) return code
  await new Promise((resolve) => setTimeout(resolve, msLeft + 20))
  return totp(secret, options).code
}
