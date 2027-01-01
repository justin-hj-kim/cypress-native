/** The network that apps use unless they ask for another one. */
export interface Network { type: string; isValidated: boolean }

/** Prints the line about that network. Android 16 writes several megabytes here, so most of it stays on the device. */
export const READ_NETWORK = [
  'all=$(dumpsys connectivity)', `default=$(echo "$all" | grep -m1 "^Active default network:")`, 'echo "$default"',
  'echo "$all" | grep -F -m1 "NetworkAgentInfo{network{${default##*: }}" || true',
].join('; ')

/** "WIFI" and the like, or undefined when offline. Validated means that Android reached the internet through it. */
export function parseNetwork(output: string): Network | undefined {
  const active = /^Active default network: *(\S+)/m.exec(output)?.[1]
  if (!active) throw new Error('Android does not say whether the device is online')
  if (active === 'none') return undefined
  return { type: /\bni\{(\w+)/.exec(output)?.[1] ?? 'unknown', isValidated: /\bIS_VALIDATED\b/.test(output) }
}
