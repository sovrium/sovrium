/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The write notice a spec's own SQL sends on PostgreSQL.
 *
 * WHY
 * ---
 * The server keeps some read answers until a write moves a table's generation
 * (ADR-070). A write through the app moves it itself. A write from another
 * process is seen at once on SQLite (`PRAGMA data_version`), and on PostgreSQL
 * only through a signed notice on the `sovrium_writes` channel, else when the
 * five-minute ceiling passes. `executeQuery` writes rows from the test process,
 * so a spec that reads a page and THEN seeds by SQL would be served the answer
 * from before its seed. The fixture therefore does what the product's own
 * other-process writers do (`sovrium seed`, `sovrium import --apply`:
 * `src/infrastructure/server/cache/command-write-notices.ts`): after its write
 * commits, it sends the signed notice.
 *
 * WHAT IS SENT
 * ------------
 * The `all` notice (`{"all":true}`): every table may have moved. It is the
 * notice the product sends when it cannot name the tables, and the only one a
 * harness that does not parse SQL can send truthfully. The signature is
 * computed by PostgreSQL itself, with the expression the engine's triggers use
 * (`signedPayloadSql`), so the key never leaves the database and this module
 * cannot drift from the product's signing.
 *
 * WHEN NOTHING IS SENT
 * --------------------
 * - On SQLite: this module is never reached (the fixture returns before it).
 * - For a statement list that only reads ({@link isProvablyRead}).
 * - When the database holds no signing key yet: the server stores one when its
 *   listener opens, so no key means no server is listening on this database,
 *   and a server booted later starts with nothing kept.
 * - When the spec opted out (`executeQuery(sql, params, { announce: false })`),
 *   which is how a spec proves that an UNANNOUNCED write is not seen.
 *
 * WHAT "SENT" MEANS HERE
 * ----------------------
 * A notice is delivered to every listening connection after the commit, a
 * moment later than the statement returns. So a second connection of this
 * fixture listens on the channel before the notice goes out, and the call
 * returns once THAT connection has received it: PostgreSQL signals every
 * listening backend in the same pass, so the server's listener has been handed
 * the notice by then. It is a peer's receipt, not the server's own, which
 * nothing outside the server can observe; the remaining gap is the server
 * reading its socket, where a spec's next request queues behind it.
 */

import { signedPayloadSql } from '@/infrastructure/database/notification-signature'
import { WRITES_CHANNEL } from '@/infrastructure/server/cache/write-notice'

/** Per-call options of `executeQuery`. */
export interface ExecuteQueryOptions {
  /**
   * `false` to send no write notice after this call (PostgreSQL only). For a
   * spec whose subject is what the server does with a write nobody announced.
   */
  readonly announce?: boolean
}

/** The payload of the `all` notice, as `write-notice.ts` reads it. */
export const ALL_TABLES_PAYLOAD = JSON.stringify({ all: true })

/**
 * The one statement that sends the signed `all` notice. `$1` is the payload:
 * bound, never spliced, and signed by the database with the stored key.
 */
export const SEND_WRITE_NOTICE = `SELECT pg_notify('${WRITES_CHANNEL}', ${signedPayloadSql('$1::text')})`

/** Whether the signing key is stored. Fails on a database with no `system` schema or key table. */
export const HAS_SIGNING_KEY = `SELECT 1 FROM "system"."notification_signing_key" WHERE "id" = 1`

/** How long the peer listener may wait for the notice before the call fails. */
const NOTICE_RECEIPT_TIMEOUT_MS = 5000

/** Leading keywords of a statement that changes no table row. */
const READ_LEAD =
  /^(?:select|show|set|reset|explain|begin|start|commit|rollback|savepoint|release)\b/i

/** Anything that makes a statement with a read lead write after all. */
const WRITE_WORD =
  /\b(?:insert|update|delete|truncate|merge|into|copy|create|alter|drop|grant|revoke|call|do|analyze|nextval|setval|refresh)\b/i

/** `statement` without its comments and string literals, so a word inside either is not read as SQL. */
const sqlSkeleton = (statement: string): string =>
  statement
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .trim()

/**
 * True when `statement` provably changes no row: it opens with a reading
 * keyword and names no writing one (`SELECT … FOR UPDATE` is therefore treated
 * as a write, which costs one notice and is never wrong). Anything this cannot
 * prove is a write. A `SELECT` calling a function that writes is the one shape
 * it gets wrong; such a spec announces with {@link announceSqlWrites}.
 */
export const isProvablyRead = (statement: string): boolean => {
  const skeleton = sqlSkeleton(statement)
  return skeleton === '' || (READ_LEAD.test(skeleton) && !WRITE_WORD.test(skeleton))
}

/** True when at least one statement of the call may have written. */
export const mayHaveWritten = (sql: string | readonly string[]): boolean =>
  (typeof sql === 'string' ? [sql] : sql).some((statement) => !isProvablyRead(statement))

/** The part of a `pg` client this module uses. */
export interface NoticeClient {
  query(text: string, values?: unknown[]): Promise<{ readonly rows: readonly unknown[] }>
}

/** A `pg` client that can also listen. */
export interface ListeningClient extends NoticeClient {
  connect(): Promise<unknown>
  end(): Promise<unknown>
  on(event: 'notification', listener: (message: { readonly payload?: string }) => void): unknown
}

const codeOf = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { readonly code: unknown }).code)
    : undefined

/** `undefined_table` and `invalid_schema_name`: the database has no key table. */
const NO_KEY_TABLE = new Set(['42P01', '3F000'])

/** `insufficient_privilege`: the call left the session under a role that cannot read the key. */
const INSUFFICIENT_PRIVILEGE = '42501'

/**
 * Whether the database holds a signing key, read as the connecting role: a
 * call that ran `SET ROLE` may have left the session under an app role, which
 * cannot read the key table (by design), so the role is reset first.
 */
const hasSigningKey = async (client: NoticeClient): Promise<boolean> => {
  try {
    await client.query('RESET ROLE')
    const { rows } = await client.query(HAS_SIGNING_KEY)
    return rows.length > 0
  } catch (error) {
    if (NO_KEY_TABLE.has(codeOf(error) ?? '')) return false
    throw error
  }
}

/** `received`, or a failure naming the cause once `timeoutMs` passed without it. */
const receiptWithin = (received: Promise<void>, timeoutMs: number): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            `executeQuery sent its write notice on ${WRITES_CHANNEL} and it did not come back within ${String(timeoutMs)} ms: the server may be serving answers from before this write.`
          )
        ),
      timeoutMs
    )
    void received.then(() => {
      clearTimeout(timer)
      resolve()
    })
  })

/**
 * Send the `all` notice on `client` and return once `listener` (a second,
 * not yet connected client on the same database) has received it. Answers
 * whether a notice was sent: `false` when the database holds no signing key.
 *
 * Throws when the notice cannot be sent or does not come back within
 * {@link NOTICE_RECEIPT_TIMEOUT_MS}: a spec that went on would read answers
 * from before its own write, and fail somewhere far from the cause.
 */
export const announceSqlWrites = async (
  client: NoticeClient,
  listener: ListeningClient,
  timeoutMs: number = NOTICE_RECEIPT_TIMEOUT_MS
): Promise<boolean> => {
  if (!(await hasSigningKey(client))) return false
  await listener.connect()
  try {
    const received = new Promise<void>((resolve) => {
      listener.on('notification', (message) => {
        if (message.payload?.endsWith(` ${ALL_TABLES_PAYLOAD}`) === true) resolve()
      })
    })
    await listener.query(`LISTEN ${WRITES_CHANNEL}`)
    try {
      await client.query(SEND_WRITE_NOTICE, [ALL_TABLES_PAYLOAD])
    } catch (error) {
      if (codeOf(error) !== INSUFFICIENT_PRIVILEGE) throw error
      throw new Error(
        `executeQuery could not send its write notice: the connecting role cannot read "system"."notification_signing_key". Pass { announce: false } if this spec means its write to go unannounced.`,
        { cause: error }
      )
    }
    await receiptWithin(received, timeoutMs)
    return true
  } finally {
    await listener.end()
  }
}
