import type { PermissionAnswer, PermissionKind, Permissions } from '../driver/types'
import { shellQuote } from './adb'

const KINDS: Record<PermissionKind, RegExp> = {
  notifications: /^POST_NOTIFICATIONS$/,
  location: /^ACCESS_(FINE|COARSE|BACKGROUND)_LOCATION$/,
  camera: /^CAMERA$/,
  microphone: /^RECORD_AUDIO$/,
  contacts: /^(READ|WRITE)_CONTACTS$|^GET_ACCOUNTS$/,
  calendar: /^(READ|WRITE)_CALENDAR$/,
  photos: /^READ_MEDIA_(IMAGES|VIDEO|VISUAL_USER_SELECTED)$|^(READ|WRITE)_EXTERNAL_STORAGE$/,
  bluetooth: /^BLUETOOTH_(SCAN|CONNECT|ADVERTISE)$/,
  motion: /^ACTIVITY_RECOGNITION$/,
}

function answerFor(name: string, permissions: Permissions): PermissionAnswer {
  if (typeof permissions === 'string') return permissions
  const kind = (Object.keys(KINDS) as PermissionKind[]).find((key) => KINDS[key].test(name))
  return (kind && permissions[kind]) ?? 'ask'
}

/**
 * The commands that give each permission its answer before the app starts, so Android never shows the alert.
 * `dump` is the output of `dumpsys package <app>`, which lists the permissions Android would ask about.
 * `resetAsked` takes back earlier answers to those that Android should ask about.
 */
export function permissionCommands(appId: string, dump: string, permissions: Permissions, resetAsked: boolean): string[] {
  const app = shellQuote(appId)
  const section = (name: string) => new RegExp(`${name} permissions:\\n((?:\\s+[\\w.]+(?:: \\w+=.*)?\\n)*)`).exec(`${dump}\n`)?.[1] ?? ''
  const runtime = [...section('runtime').matchAll(/([\w.]+): granted=(true|false), flags=\[([^\]]*)\]/g)]
  // After an update that asks for more, Android can leave the new ones out until something answers them.
  const listed = new Set([...section('install').matchAll(/([\w.]+): /g), ...runtime].map(([, name]) => name))
  const missing = [...section('requested').matchAll(/^\s+([\w.]+)/gm)].map(([, name]) => name).filter((name) => !listed.has(name))
  const commands: string[] = []
  for (const [permission, granted, flags] of [
    ...runtime.map(([, ...fields]) => fields), ...missing.map((name) => [name, 'false', '']),
  ]) {
    const answer = answerFor(permission.split('.').pop()!, permissions)
    const isGranted = granted === 'true'
    const isFixed = /\bUSER_FIXED\b/.test(flags)
    // Older apps start out with newer permissions, and are never asked about them.
    const isLegacy = /\bREVOKE_WHEN_REQUESTED\b/.test(flags)
    const name = shellQuote(permission)
    if (answer === 'allow') {
      if (isFixed) commands.push(`pm clear-permission-flags ${app} ${name} user-fixed`)
      if (!isGranted) commands.push(`pm grant ${app} ${name}`)
    } else if (!isLegacy && (answer === 'deny' || resetAsked)) {
      if (isGranted) commands.push(`pm revoke ${app} ${name}`)
      // "User fixed" is what Android records for "Don't allow, and don't ask again".
      if (answer === 'deny' && !isFixed) commands.push(`pm set-permission-flags ${app} ${name} user-set user-fixed`)
      if (answer === 'ask' && /\bUSER_(SET|FIXED)\b/.test(flags)) {
        commands.push(`pm clear-permission-flags ${app} ${name} user-set user-fixed`)
      }
    }
  }
  // Fails for those that no one can answer, such as ones for system apps only.
  return missing.length ? commands.map((command) => `${command} 2>/dev/null || true`) : commands
}
