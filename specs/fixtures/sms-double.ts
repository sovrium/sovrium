/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An in-process SMS provider for specs, mimicking Twilio's Messages API.
 *
 * `POST {url}/2010-04-01/Accounts/{accountSid}/Messages.json`, a form-encoded
 * body (`To`, `From` or `MessagingServiceSid`, `Body`) and HTTP Basic auth
 * `accountSid:authToken`, answered with Twilio's own shapes: `201` and a
 * message resource on success, a `{ code, message, more_info, status }` error
 * otherwise. Give the engine `url` as the connection's base URL and the two
 * credentials as its secret; no spec ever reaches a real carrier.
 *
 *   const sms = await startSmsDouble()
 *   // connection: { provider: twilio, baseUrl: sms.url, accountSid: sms.accountSid, ... }
 *   ...
 *   expect(sms.lastCode('+33639985678')).toMatch(/^\d{6}$/)
 *   await sms.stop()
 *
 * Modes (`sms.setMode()`, or `exhaustAfter` to flip by itself):
 *
 * - `ok` — accepted, recorded under its destination.
 * - `budget-exhausted` — `429` with Twilio error `20429`, nothing recorded: the
 *   account's sending budget is spent. With `exhaustAfter: n` the double
 *   accepts n messages and then answers this way.
 * - `failing` — `500` with Twilio error `20500`, nothing recorded.
 *
 * A request with wrong credentials gets `401` (error `20003`) in every mode,
 * and is recorded in `rejected` so a spec can tell a wiring fault from a mode.
 */

export type SmsMode = 'ok' | 'budget-exhausted' | 'failing'

export interface SmsMessage {
  readonly sid: string
  readonly to: string
  readonly from: string | undefined
  readonly messagingServiceSid: string | undefined
  readonly body: string
  readonly receivedAt: Date
}

export interface SmsRejection {
  readonly status: number
  readonly code: number
  readonly to: string | undefined
}

export interface SmsDouble {
  /** The provider base URL to give the engine's connection. */
  readonly url: string
  readonly accountSid: string
  readonly authToken: string
  readonly mode: SmsMode
  setMode(mode: SmsMode): void
  /** Accepted messages, oldest first; with `to`, only that destination's. */
  sent(to?: string): readonly SmsMessage[]
  /** Requests answered with an error (any mode), oldest first. */
  readonly rejected: readonly SmsRejection[]
  /** The last six-digit code texted to `to`, or undefined if none arrived. */
  lastCode(to: string): string | undefined
  /** Wait until `to` holds at least `count` messages (default 1); returns its last one. */
  waitForMessage(
    to: string,
    options?: { readonly count?: number; readonly timeoutMs?: number }
  ): Promise<SmsMessage>
  stop(): Promise<void>
}

/** Twilio's shape, `AC` and 32 hex digits, built here so no literal reads as a real account. */
const ACCOUNT_SID = `AC${'0'.repeat(32)}`
const AUTH_TOKEN = 'sms-double-auth-token'

const twilioError = (status: number, code: number, message: string): Response =>
  Response.json(
    { code, message, more_info: `https://www.twilio.com/docs/errors/${code}`, status },
    { status }
  )

const SIX_DIGITS = /\b(\d{6})\b/g

/** Start an SMS double on an ephemeral loopback port. */
export const startSmsDouble = async (options?: {
  readonly mode?: SmsMode
  /** Accept this many messages, then answer `budget-exhausted`. */
  readonly exhaustAfter?: number
}): Promise<SmsDouble> => {
  let mode: SmsMode = options?.mode ?? 'ok'
  const messages: SmsMessage[] = []
  const rejected: SmsRejection[] = []
  const expectedAuth = `Basic ${Buffer.from(`${ACCOUNT_SID}:${AUTH_TOKEN}`).toString('base64')}`
  const messagesPath = `/2010-04-01/Accounts/${ACCOUNT_SID}/Messages.json`

  const reject = (to: string | undefined, status: number, code: number, message: string) => {
    rejected.push({ status, code, to })
    return twilioError(status, code, message)
  }

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (!path.endsWith('/Messages.json')) return twilioError(404, 20_404, 'Not Found')
      if (req.method !== 'POST') return twilioError(405, 20_004, 'Method not allowed')
      const form = new URLSearchParams(await req.text())
      const to = form.get('To') ?? undefined
      if (req.headers.get('authorization') !== expectedAuth || path !== messagesPath) {
        return reject(to, 401, 20_003, 'Authenticate')
      }
      const body = form.get('Body')
      if (to === undefined || body === null) {
        return reject(to, 400, 21_604, "A 'To' phone number and a 'Body' are required.")
      }
      const exhausted =
        mode === 'budget-exhausted' ||
        (options?.exhaustAfter !== undefined && messages.length >= options.exhaustAfter)
      if (exhausted) return reject(to, 429, 20_429, 'Too Many Requests')
      if (mode === 'failing') return reject(to, 500, 20_500, 'Internal Server Error')
      const message: SmsMessage = {
        sid: `SM${crypto.randomUUID().replaceAll('-', '')}`,
        to,
        from: form.get('From') ?? undefined,
        messagingServiceSid: form.get('MessagingServiceSid') ?? undefined,
        body,
        receivedAt: new Date(),
      }
      messages.push(message)
      return Response.json(
        {
          sid: message.sid,
          account_sid: ACCOUNT_SID,
          to: message.to,
          from: message.from ?? null,
          messaging_service_sid: message.messagingServiceSid ?? null,
          body: message.body,
          status: 'queued',
          num_segments: '1',
          direction: 'outbound-api',
          date_created: message.receivedAt.toUTCString(),
          error_code: null,
          error_message: null,
        },
        { status: 201 }
      )
    },
  })

  const sent = (to?: string): readonly SmsMessage[] =>
    to === undefined ? [...messages] : messages.filter((m) => m.to === to)

  return {
    url: `http://127.0.0.1:${server.port}`,
    accountSid: ACCOUNT_SID,
    authToken: AUTH_TOKEN,
    get mode() {
      return mode
    },
    setMode(next) {
      mode = next
    },
    sent,
    rejected,
    lastCode(to) {
      const last = sent(to).at(-1)
      if (last === undefined) return undefined
      return [...last.body.matchAll(SIX_DIGITS)].at(-1)?.[1]
    },
    async waitForMessage(to, waitOptions) {
      const count = waitOptions?.count ?? 1
      const deadline = Date.now() + (waitOptions?.timeoutMs ?? (process.env.CI ? 15_000 : 5000))
      while (Date.now() < deadline) {
        const forTo = sent(to)
        if (forTo.length >= count) return forTo.at(-1)!
        await Bun.sleep(50)
      }
      throw new Error(`SMS double: ${count} message(s) to ${to} not received in time`)
    },
    async stop() {
      await server.stop(true)
    },
  }
}
