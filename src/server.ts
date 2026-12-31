import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { decode, type Connection, type Request, type Response } from './protocol'

/**
 * A loopback-only bridge the spec calls directly. Cypress queries have to retry in the browser,
 * where cy.task() cannot be used, so they read the device through this instead.
 * The token stops other pages and programs from driving the device.
 */
export async function startServer(handle: (request: Request, signal: AbortSignal) => Promise<Response>):
Promise<{ connection: Connection; server: Server }> {
  const token = randomBytes(24).toString('hex')
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type')
    if (req.method === 'OPTIONS') return void res.writeHead(204).end()
    if (req.method !== 'POST' || !isAuthorized(req, token)) return void res.writeHead(403).end()
    const gone = new AbortController()
    res.once('close', () => { if (!res.writableFinished) gone.abort() })
    let response: Response
    try {
      response = await handle(decode(await readBody(req)) as Request, gone.signal)
    } catch (error) {
      response = { status: 'error', message: (error as Error).message }
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(response))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  server.unref()
  const { port } = server.address() as AddressInfo
  return { connection: { url: `http://127.0.0.1:${port}/`, token }, server }
}

function isAuthorized(req: IncomingMessage, token: string): boolean {
  const given = Buffer.from(req.headers.authorization ?? '')
  const expected = Buffer.from(`Bearer ${token}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}
