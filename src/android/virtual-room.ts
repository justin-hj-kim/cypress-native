/**
 * The back camera of an Android emulator films a virtual room. Its table has a place for a picture, which the emulator's
 * console can fill. The camera itself only moves through recordings, so this writes one that holds just a position.
 */

const POSITION = 0
const ROTATION = 1
const PRESSURE = 6
/** Playing a recording sets everything it leaves out to 0, and this is the only thing that is not 0 to begin with. */
const AIR_PRESSURE = 1013.25

/** Middle of the picture on the table, which is 1 x 1 meter, and how the picture is turned. From Toren1BD.posters. */
const TABLE = { x: -2.205, y: -0.077, z: 3.949, turn: 120 }
/**
 * Meters above the table. Many scanners only read a window in the middle, so the picture has to be well inside of what
 * the camera sees. This also keeps all of it in view for apps that film in 16:9, where the emulator cuts a quarter off
 * one side only.
 */
const HEIGHT = 2.4
/** The lens is not in the middle of the device. In meters to the left and up, for each meter of height. Measured. */
const LENS = { left: 0.057, up: 0.029 }

export interface Pose { position: [number, number, number]; rotation: [number, number, number] }

/** Right above the picture, looking down. `turns` is how the screen is turned, in quarter turns. */
export function abovePicture(turns: number): Pose {
  const turn = TABLE.turn + turns * 90
  const [sin, cos] = [Math.sin, Math.cos].map((f) => f(turn * Math.PI / 180))
  const [left, up] = [LENS.left * HEIGHT, LENS.up * HEIGHT]
  return {
    position: [TABLE.x - left * cos - up * sin, TABLE.y + HEIGHT, TABLE.z + left * sin - up * cos],
    rotation: [-90, 0, turn],
  }
}

/** Where the emulator starts, held the way that the answer to "sensor get acceleration" says. */
export function startPose(acceleration: string): Pose {
  const [x, y, z] = (/= *(\S+)/.exec(acceleration)?.[1] ?? '').split(':').map(Number)
  const degrees = (radians: number) => radians * 180 / Math.PI
  const isKnown = [x, y, z].every(Number.isFinite) && Math.hypot(x, y) > 1
  return { position: [0, 0, 0], rotation: isKnown ? [-degrees(Math.atan2(z, Math.hypot(x, y))), 0, degrees(Math.atan2(x, y))] : [0, 0, 0] }
}

/** A recording in the emulator's own format: the length of the start state, then the state as a protocol buffer. */
export function recording({ position, rotation }: Pose): Buffer {
  const state = Buffer.concat([
    Buffer.from([1 << 3, 2]), // Version 2.
    field(2, Buffer.concat([value(POSITION, position), value(ROTATION, rotation), value(PRESSURE, [AIR_PRESSURE])])),
  ])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(state.length)
  return Buffer.concat([length, state])
}

function value(type: number, numbers: number[]): Buffer {
  const floats = Buffer.alloc(numbers.length * 4)
  numbers.forEach((number, i) => floats.writeFloatLE(number, i * 4))
  const data = field(1, floats)
  return field(2, Buffer.concat([Buffer.from([1 << 3, type]), field(2, data), field(3, data)])) // Now, and where it is going.
}

/** Everything in here is shorter than 128 bytes, so its length fits in one. */
const field = (number: number, body: Buffer) => Buffer.concat([Buffer.from([number << 3 | 2, body.length]), body])
