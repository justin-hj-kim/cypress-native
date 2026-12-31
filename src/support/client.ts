import { CONNECT_TASK, encode, type Connection, type Request, type Response } from '../protocol'
import type { Snapshot } from '../driver/types'
import { render } from './mirror'

const POLL_MS = 100
/** How old a screen may be when a check starts. Slightly more than one poll, so checks right after an action don't wait. */
const FRESH_MS = 250

let connection: Connection | undefined
let active = false
let polling = false
let hash: string | undefined
/** When the request behind the newest snapshot was sent. Anything on screen then is what we show. */
let snapshotRequestedAt = -Infinity
let pollError: string | undefined

export function connect(): Cypress.Chainable<any> {
  if (connection) return hideTraffic(connection)
  return cy.task<Connection>(CONNECT_TASK, null, { log: false }).then((result) => {
    connection = result
    hideTraffic(connection)
  })
}

/** Keeps our own requests out of the command log. Cypress forgets intercepts after each test. */
function hideTraffic({ url }: Connection): Cypress.Chainable<any> {
  return cy.intercept({ url: `${url}**` }, { log: false })
}

async function post(request: Request): Promise<Response> {
  if (!connection) throw new Error('Call cy.mobile.launchApp() before anything else')
  const response = await fetch(connection.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${connection.token}`, 'content-type': 'application/json' },
    body: encode(request),
  })
  return response.json() as Promise<Response>
}

function show(snapshot: Snapshot, requestedAt: number): void {
  // An older poll can finish after a newer action. Showing it would move the test back in time.
  if (requestedAt < snapshotRequestedAt) return
  snapshotRequestedAt = requestedAt
  // Without a picture of a changed screen, leave the hash out so the next poll asks for one.
  if (snapshot.hash !== hash) hash = snapshot.image ? snapshot.hash : undefined
  render(snapshot)
}

/** Sends a request and shows the screen it leaves behind. */
export async function send(request: Request): Promise<Response> {
  active = true
  const requestedAt = performance.now()
  const response = await post(request.op === 'find' ? { ...request, since: hash } : request)
  // An action's snapshot is taken after it finishes, so it beats every poll sent in the meantime.
  if (response.status !== 'error') show(response.snapshot, request.op === 'observe' || request.op === 'find' ? requestedAt : performance.now())
  return response
}

/** Keeps the mirror fresh while a test is using the device, so any Cypress command can retry on it. */
export function startPolling(): void {
  active = true
  if (!polling) void poll()
}

async function poll(): Promise<void> {
  polling = true
  while (active) {
    const requestedAt = performance.now()
    try {
      const response = await post({ op: 'observe', since: hash })
      pollError = response.status === 'error' ? response.message : undefined
      if (active && response.status !== 'error') show(response.snapshot, requestedAt)
    } catch (error) {
      pollError = (error as Error).message
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  polling = false
}

export function stopPolling(): void {
  active = false
  hash = undefined
}

/**
 * Throws until the mirror has caught up with the start of the check, so a check never passes on an old screen.
 * It is not compared with the current time: a screen with thousands of elements takes longer than that to read.
 */
export function requireFresh(checkStartedAt: number): void {
  if (snapshotRequestedAt >= checkStartedAt - FRESH_MS) return
  throw new Error(pollError ? `Could not read the device screen: ${pollError}` : 'Still waiting for the device screen')
}
