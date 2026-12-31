/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Outbound request census: every place the server opens a request, and who
 * chose where it goes.
 *
 * `guardedFetch` resolves a host name and judges the address it resolves to,
 * so a public name pointing at a private address is refused, and it judges
 * every redirect hop again. A request that does not go through it is safe only
 * when its destination is not chosen by the data: the operator's own
 * environment, an address fixed in source, or this server itself. This census
 * reads every request primitive called in `src/` and holds each call to a
 * reviewed classification:
 *
 *   - `resolved`     — `guardedFetch`, or a road that resolves the name itself
 *                      (its reason names the resolver);
 *   - `operator-url` — the URL comes only from the operator's environment or
 *                      the command line they typed;
 *   - `fixed`        — a destination written in source (a vendor API, a
 *                      release host), with an override honoured only as the
 *                      reason says;
 *   - `self`         — this server or a child it supervises, on loopback;
 *   - `primitive`    — the implementation of a request helper; its callers are
 *                      the rows that count;
 *   - `client-side`  — code that runs in the visitor's browser or in the
 *                      generated client, never on the server;
 *   - `spelling`     — a destination the data chooses, judged by its spelling.
 *                      No row may stand so without its line in {@link SPELLING}.
 *
 * WHAT IT SEES: calls to `guardedFetch` (bare, or the `OutboundHttp` port's
 * method of that name on any receiver), `fetch`, `globalThis.fetch`,
 * `Bun.fetch`, `withFetchTimeout`, `withFetchStallTimeout`,
 * `fetchFollowingRedirects`, `HttpClientRequest.<method>`,
 * `OpenAiClient.layer`, `<x>.createTransport`, `new WebSocket(…)` and
 * `new SQL(…)` (Bun's SQL client: every database socket the engine opens), in
 * every non-test, non-generated file under `src/` except
 * `src/presentation/islands/` (the browser bundle, which talks to its own
 * origin).
 *
 * WHAT IT DOES NOT SEE: a request opened inside a dependency (Better Auth's
 * social and SSO providers, the browser automation driver's page loads), a
 * call through an alias, and a URL built in one file and fetched in another —
 * the row's reason is where that provenance is argued. A socket client of
 * another library (`ssh2`, `basic-ftp`, `pg`) is not a call it sees: those are
 * listed in {@link ROADS_WITHOUT_A_CALL}, and `sovrium/no-unsanctioned-socket-client`
 * (eslint/rules/) refuses one constructed anywhere else.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'

type Kind =
  'resolved' | 'operator-url' | 'fixed' | 'self' | 'primitive' | 'client-side' | 'spelling'

type Row = readonly [callee: string, kind: Kind, reason: string]

const AI_ENV = 'the AI provider base URL from the operator environment (`AI_*`)'

const DATABASE_URL_ENV =
  "the app's own database from the operator environment (`DATABASE_URL`), never a value of the data"

/** file → each request call in it, in source order: callee, classification, reason. */
const REVIEWED: Readonly<Record<string, readonly Row[]>> = {
  'src/application/use-cases/automations/action-handlers/calendar-import-ics.ts': [
    [
      'guardedFetch',
      'resolved',
      'calendar feed URL from the step, through the `OutboundHttp` port',
    ],
  ],
  'src/application/use-cases/automations/action-handlers/connection/connection.ts': [
    ['guardedFetch', 'resolved', 'connection action request, through the `OutboundHttp` port'],
  ],
  'src/application/use-cases/automations/action-handlers/file/support.ts': [
    ['guardedFetch', 'resolved', 'file source URL from the step, through the `OutboundHttp` port'],
  ],
  'src/application/use-cases/automations/action-handlers/http-perform.ts': [
    ['guardedFetch', 'resolved', '`http/*` action, through the `OutboundHttp` port'],
  ],
  'src/application/use-cases/automations/action-handlers/http-read-page.ts': [
    [
      'guardedFetch',
      'resolved',
      '`http/readPage` page URL from the step, through the `OutboundHttp` port',
    ],
  ],
  'src/application/use-cases/automations/action-handlers/http-read-feed.ts': [
    [
      'guardedFetch',
      'resolved',
      '`http/readFeed` feed URL from the step, through the `OutboundHttp` port',
    ],
  ],
  'src/application/use-cases/automations/action-handlers/notification-sms.ts': [
    [
      'guardedFetch',
      'resolved',
      "`notification/sms` to the operator's `SMS_GATEWAY_URL`, judged like any host, redirects not followed, through the `OutboundHttp` port",
    ],
  ],
  'src/application/use-cases/automations/action-handlers/http-search.ts': [
    [
      'guardedFetch',
      'resolved',
      "`http/search` to the operator's `SOVRIUM_SEARCH_URL`, judged like any host, through the `OutboundHttp` port",
    ],
  ],
  'src/application/use-cases/automations/action-handlers/webhook.ts': [
    ['guardedFetch', 'resolved', 'outgoing webhook action, through the `OutboundHttp` port'],
  ],
  'src/application/use-cases/connections/gif-programs.ts': [
    ['guardedFetch', 'resolved', 'GIF search provider, through the `OutboundHttp` port'],
  ],
  'src/application/use-cases/forms/address-suggestions-program.ts': [
    [
      'guardedFetch',
      'resolved',
      "address suggestions to the operator's `GEOCODER_URL`, judged like any host with listed private hosts only, redirects not followed, one whole deadline, through the `OutboundHttp` port",
    ],
  ],
  'src/application/use-cases/forms/read-busy-source.ts': [
    [
      'guardedFetch',
      'resolved',
      "an appointment question's busy-times calendar feed from the operator's environment variable (`busyTimes.sources[].url`, one `$env.NAME`), judged like any host with listed private hosts only, every redirect hop judged, one whole deadline, body capped at 5 MiB, through the `OutboundHttp` port",
    ],
  ],
  'src/cli/commands/client/runtime.ts': [
    [
      'fetch',
      'client-side',
      'the generated `sovrium client` runtime, run by the app that imports it',
    ],
  ],
  'src/cli/commands/cloud-session.ts': [
    ['withFetchStallTimeout', 'operator-url', 'the Sovrium Cloud origin the operator logs in to'],
  ],
  'src/cli/commands/init/from-bundle-source.ts': [
    [
      'fetchFollowingRedirects',
      'operator-url',
      'the bundle URL typed on the command line; every hop resolved by `follow-redirects.ts`',
    ],
  ],
  'src/cli/commands/init/from-url.ts': [
    [
      'fetchFollowingRedirects',
      'operator-url',
      '`--from-url` typed on the command line; every hop resolved by `follow-redirects.ts`',
    ],
  ],
  'src/cli/commands/add-skill-install.ts': [
    [
      'withFetchTimeout',
      'fixed',
      'the pinned release archive of an optional skill, checked against its sha256',
    ],
  ],
  'src/cli/commands/init/remote-template.ts': [
    [
      'withFetchTimeout',
      'fixed',
      'codeload.github.com (or `SOVRIUM_TEMPLATE_HOST`) with the owner/repo the operator typed',
    ],
  ],
  'src/cli/commands/login-loopback.ts': [
    ['withFetchStallTimeout', 'operator-url', 'the Sovrium Cloud origin the operator logs in to'],
  ],
  'src/cli/commands/update-replace.ts': [
    ['withFetchStallTimeout', 'fixed', 'the release archive of the version `sovrium update` chose'],
  ],
  'src/cli/commands/update-verify.ts': [
    ['withFetchStallTimeout', 'fixed', 'the release checksum file'],
    ['withFetchStallTimeout', 'fixed', 'the release signature file'],
  ],
  'src/infrastructure/ai/embed.ts': [
    ['withFetchTimeout', 'operator-url', AI_ENV],
    ['withFetchTimeout', 'operator-url', AI_ENV],
  ],
  'src/infrastructure/ai/local-model-endpoint.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      "the local model address the person chose in the desktop app; the provider frame's schema admits only a loopback literal",
    ],
  ],
  'src/infrastructure/ai/provider-account-check.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      "the AI the person chose in the desktop app: a first-party provider's address fixed in source (`DEFAULT_AI_BASE_URLS`), a local model's loopback literal, or the compatible server the provider frame's schema admits (loopback or https)",
    ],
  ],
  'src/infrastructure/ai/mcp-client/mcp-http.ts': [
    [
      'HttpClientRequest.post',
      'resolved',
      'declared MCP servers; `checkMcpServerAddress` (mcp-outbound-guard.ts) resolves the name before the first byte',
    ],
  ],
  'src/infrastructure/ai/ollama-language-model.ts': [
    ['HttpClientRequest.post', 'operator-url', AI_ENV],
  ],
  'src/infrastructure/ai/ollama-reachability.ts': [['withFetchTimeout', 'operator-url', AI_ENV]],
  'src/infrastructure/ai/openai-compat-model.ts': [['OpenAiClient.layer', 'operator-url', AI_ENV]],
  'src/infrastructure/ai/speech/speech-request.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      'the speech-to-text endpoint from the operator environment (`STT_*`)',
    ],
  ],
  'src/infrastructure/auth/better-auth/phone-text-sender.ts': [
    [
      'guardedFetch',
      'resolved',
      "a texted sign-in or second-step code to the operator's SMS gateway (`SMS_GATEWAY_*`), the sms step's deadline and cap, redirects not followed, body never re-sent",
    ],
  ],
  'src/infrastructure/auth/better-auth/plugins/client-metadata-fetch.ts': [
    [
      'guardedFetch',
      'resolved',
      "an OAuth client's metadata document at the https address any visitor names as its client id, GET or HEAD only, judged with listed private hosts only (the private-outbound opt-out never applies), redirects refused, the sign-in plugin's 5 s deadline and body cap",
    ],
  ],
  'src/infrastructure/auth/breached-password-list.ts': [
    [
      'guardedFetch',
      'resolved',
      '`SOVRIUM_BREACHED_PASSWORDS_RANGE_URL`, five characters of a SHA-1 and nothing else',
    ],
  ],
  'src/infrastructure/config/remote-loader.ts': [
    [
      'fetchFollowingRedirects',
      'operator-url',
      '`APP_SCHEMA=<url>` from the operator environment; every hop resolved by `follow-redirects.ts`',
    ],
  ],
  'src/infrastructure/connections/long-lived-token-exchange.ts': [
    ['guardedFetch', 'resolved', 'long-lived token exchange'],
  ],
  'src/infrastructure/connections/secret-store-live.ts': [
    [
      'guardedFetch',
      'resolved',
      "secret store read at the operator's `VAULT_ADDR` or `SECRETS_AWS_ENDPOINT` (the path from the config, encoded), one whole deadline, redirects not followed",
    ],
  ],
  'src/infrastructure/connections/sms-sender-live.ts': [
    [
      'guardedFetch',
      'resolved',
      "text message to the provider a signing flow's connection names (its baseUrl), body never re-sent cross-origin",
    ],
  ],
  'src/infrastructure/connections/token-exchange-request.ts': [
    ['guardedFetch', 'resolved', 'OAuth code exchange'],
  ],
  'src/infrastructure/connections/token-refresh.ts': [
    ['guardedFetch', 'resolved', 'OAuth token refresh'],
  ],
  'src/infrastructure/crypto/timestamp-authority-live.ts': [
    [
      'withFetchStallTimeout',
      'operator-url',
      'RFC 3161 timestamp authority from `SIGNATURE_TSA_URL`; POST with `redirect: error`, bounded in time and size',
    ],
  ],
  'src/infrastructure/egress/app-self-dispatch-live.ts': [
    [
      'guardedFetch',
      'resolved',
      "an `http/*` request to the app's own origin: answered in process, every other hop resolved",
    ],
  ],
  'src/infrastructure/egress/bounded-http-client.ts': [
    [
      'globalThis.fetch',
      'primitive',
      'the bounded client sends through the `fetch` in place when each request starts; its callers are the rows that count',
    ],
  ],
  'src/infrastructure/egress/follow-redirects.ts': [
    [
      'withFetchTimeout',
      'resolved',
      'every redirect hop is chosen by the publisher; `judgeHost` resolves each name and the request is pinned to the address checked',
    ],
  ],
  'src/infrastructure/egress/outbound-http-live.ts': [
    [
      'guardedFetch',
      'resolved',
      'the `OutboundHttp` port adapter, a pass-through that never passes `resolveHost`; its callers are the use-case rows, which call the port by the same name',
    ],
  ],
  'src/infrastructure/egress/guarded-fetch.ts': [
    ['withFetchTimeout', 'primitive', 'the guarded request itself, after the hop verdict'],
  ],
  'src/infrastructure/egress/import/client.ts': [
    [
      'withFetchTimeout',
      'fixed',
      "the import source's own API host; `SOVRIUM_IMPORT_FETCH_BASE_URL` honoured on loopback only",
    ],
  ],
  'src/infrastructure/egress/import/download.ts': [
    [
      'withFetchStallTimeout',
      'resolved',
      "an attachment URL taken from the import source's answer; `judgeHost` resolves every hop's name off the loopback override and pins the request",
    ],
  ],
  'src/infrastructure/egress/link-preview-cache.ts': [
    ['guardedFetch', 'resolved', 'link preview of a URL in the content'],
  ],
  'src/infrastructure/egress/release-status-reads.ts': [
    ['withFetchTimeout', 'fixed', 'the release download host, the latest-release redirect probe'],
    [
      'withFetchTimeout',
      'fixed',
      'api.github.com (or `SOVRIUM_UPDATE_API_HOST`), each hop of the latest-version and published-advisories reads',
    ],
  ],
  'src/infrastructure/egress/remote-media.ts': [
    ['guardedFetch', 'resolved', 'remote media fetched for rendering'],
  ],
  'src/infrastructure/egress/with-fetch-timeout.ts': [
    ['fetch', 'primitive', '`withFetchTimeout` itself'],
    ['fetch', 'primitive', '`withFetchStallTimeout` itself'],
  ],
  'src/infrastructure/email/email-api-transport.ts': [
    [
      'withFetchStallTimeout',
      'operator-url',
      'the email API endpoint from the operator environment',
    ],
  ],
  'src/infrastructure/email/nodemailer.ts': [
    ['nodemailer.createTransport', 'operator-url', '`SMTP_HOST` from the operator environment'],
  ],
  'src/infrastructure/export/gotenberg-client.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      'the document converter URL from the operator environment',
    ],
  ],
  'src/infrastructure/export/renderer-cdp-endpoint.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      'the headless browser DevTools endpoint from the operator environment',
    ],
  ],
  'src/infrastructure/export/renderer-request-interception.ts': [
    ['guardedFetch', 'resolved', 'a sub-resource the exported page asks for'],
  ],
  'src/infrastructure/process/instance-engine-release.ts': [
    ['withFetchStallTimeout', 'fixed', 'an engine release asset for a supervised instance'],
  ],
  'src/infrastructure/process/instance-health-probe-live.ts': [
    ['withFetchTimeout', 'operator-url', AI_ENV],
  ],
  'src/infrastructure/process/instance-probe.ts': [
    ['withFetchTimeout', 'self', "a supervised instance's health endpoint on 127.0.0.1"],
  ],
  'src/infrastructure/storage/s3-adapter.ts': [
    ['withFetchTimeout', 'operator-url', 'the object store endpoint from the operator environment'],
  ],
  'src/infrastructure/telemetry/error-reporter.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      'the error-reporting collector, from `SENTRY_DSN` in the operator environment',
    ],
  ],
  'src/infrastructure/telemetry/security-events/security-event-stream.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      '`SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT`, the SIEM collector',
    ],
  ],
  'src/infrastructure/telemetry/telemetry-probe.ts': [
    [
      'withFetchTimeout',
      'operator-url',
      'the boot probe of the OTLP collector, from `OTEL_EXPORTER_OTLP_*` in the operator environment',
    ],
  ],
  'src/infrastructure/webhooks/dispatcher.ts': [
    ['guardedFetch', 'resolved', 'table webhook delivery'],
  ],
  'src/presentation/api/connections/oauth-flow.ts': [
    ['guardedFetch', 'resolved', 'OAuth connection flow'],
  ],
  'src/presentation/render/forms/form-composer.ts': [
    [
      'fetch',
      'client-side',
      "the composer's GIF search, run in the browser against its own origin",
    ],
  ],
  // ── Database sockets (`new SQL`) ──────────────────────────────────────────
  'src/infrastructure/connections/sql-source/sql-source-client.ts': [
    [
      'new SQL',
      'resolved',
      "an outside table's database client, to the operator's `postgres` connection host: `judgeSocketAddress` (called by sql-source-pool.ts when the pool is built, rebuilt and health-checked) holds the host to `SOVRIUM_EGRESS_ALLOW_HOSTS`, resolves the name once and the client dials the judged address, TLS verifying the declared name",
    ],
  ],
  'src/infrastructure/database/drizzle/db-bun.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
    // The `LISTEN` client of the write notices, on the same `DATABASE_URL`.
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
    // The AI notification listeners' clients, on the same `DATABASE_URL`.
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/drizzle/migrate-preflight.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/drizzle/migration-folder-state.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  // The values an acknowledged removal drops, copied and put back when going back on it, on the app's own database.
  'src/infrastructure/database/dropped-data-copy.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  // What an edit operation reads of the app's records, read-only, on the app's own database.
  'src/infrastructure/database/live-database-read.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/approval-locks-step.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/command-search-fts.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/derived-index-runner.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/postgres-functions-fence.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/postgres-objects-step.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/postgres-triggers-step.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/schema-dry-run.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/schema-initializer-execute.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/schema/schema-view-steps.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/sql/postgres-client-options.ts': [
    [
      'new SQL',
      'operator-url',
      'the probe of the runtime settings on the primary or a replica, both from the operator environment (`DATABASE_URL`, `DATABASE_READ_REPLICA_URLS`)',
    ],
  ],
  'src/infrastructure/database/sql/postgres-connection-budget.ts': [
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
    ['new SQL', 'operator-url', DATABASE_URL_ENV],
  ],
  'src/infrastructure/database/sql/replica-pool.ts': [
    [
      'new SQL',
      'operator-url',
      'a read replica from the operator environment (`DATABASE_READ_REPLICA_URLS`)',
    ],
  ],
  'src/infrastructure/egress/import/retool-database.ts': [
    [
      'new SQL',
      'operator-url',
      'the source database URL the operator hands `sovrium import` (a Retool Database or a Supabase project), read-only, one connection',
    ],
  ],
}

/** The rows classified `spelling`, by file: none. */
const SPELLING: readonly string[] = []

/**
 * Roads that open requests without a call this census can point at. Each names
 * the file and a marker that must still be there: when the code moves, the row
 * goes red instead of describing nothing.
 */
const ROADS_WITHOUT_A_CALL: readonly (readonly [
  file: string,
  marker: string,
  kind: Kind,
  reason: string,
])[] = [
  [
    'src/infrastructure/browser/browser-host-guard.ts',
    'connect-src',
    'resolved',
    "a browser step's page opens WebSockets to `allowedHosts`; request interception never pauses them, so `connect-src` lists only the entries `resolvedConnectableHosts` resolved to no private address (a wildcard is judged by its spelling)",
  ],
  [
    'src/infrastructure/egress/proxy-hop.ts',
    'tcpConnect(directTo(target, route.addresses))',
    'resolved',
    "every connection of the Chrome the engine starts: `routeOf` (export/chrome-egress.ts) admits a host of the open session's `allowedHosts` only, `judgeHost` resolves its name and refuses a private address, and the socket goes to the addresses judged, or through the operator's outbound proxy",
  ],
  [
    'src/infrastructure/connections/sftp-session.ts',
    'client.connect(connectConfig(',
    'resolved',
    "a `transfer` step's SFTP session, to the operator's `sftp` connection host: `judgeTransferAddress` (file-transfer-address.ts) holds the host to `SOVRIUM_EGRESS_ALLOW_HOSTS`, resolves the name once, refuses a private, loopback, link-local or metadata address unless the operator lifted or listed it, and the socket goes to the judged address",
  ],
  [
    'src/infrastructure/connections/ftp-session.ts',
    'client.connect(address, server.port)',
    'resolved',
    "a `transfer` step's FTP session, to the operator's `ftp` connection host: judged like SFTP's (`judgeTransferAddress`); every passive data connection goes to the control connection's judged address, a PASV reply naming another host refused",
  ],
  [
    'src/infrastructure/connections/ssh-command-session.ts',
    'client.connect(connectConfig(host, address,',
    'resolved',
    "an `ssh/command` step's session, to the operator's `ssh` connection host: `judgeSocketAddress` (egress/socket-address.ts, called by ssh-command-live.ts) holds the host to `SOVRIUM_EGRESS_ALLOW_HOSTS`, resolves the name once, refuses a private, loopback, link-local or metadata address unless the operator lifted or listed it, and the socket goes to the judged address",
  ],
  [
    'src/infrastructure/connections/sql-source/sql-source-pool.ts',
    'pg_cancel_backend',
    'resolved',
    "the cancel of an outside table's statement in flight, sent on ANOTHER connection of the same pool client: no new destination, the address `judgeSocketAddress` resolved for the pool, and a statement allowed only on the source's own backends",
  ],
]

/**
 * Every socket road above that is not an HTTP request, with the file that asks
 * the outbound socket judge for its address: ONE judge (`judgeSocketAddress`)
 * for every socket the engine dials, so one list of allowed hosts
 * (`SOVRIUM_EGRESS_ALLOW_HOSTS`), one list of private ones
 * (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`) and one lift govern them all.
 */
const SOCKET_JUDGE_CALLERS: readonly (readonly [dialler: string, judgeCaller: string])[] = [
  [
    'src/infrastructure/connections/sftp-session.ts',
    'src/infrastructure/connections/file-transfer-address.ts',
  ],
  [
    'src/infrastructure/connections/ftp-session.ts',
    'src/infrastructure/connections/file-transfer-address.ts',
  ],
  [
    'src/infrastructure/connections/ssh-command-session.ts',
    'src/infrastructure/connections/ssh-command-live.ts',
  ],
  [
    'src/infrastructure/connections/sql-source/sql-source-client.ts',
    'src/infrastructure/connections/sql-source/sql-source-pool.ts',
  ],
]

/** Floors: the population this census was written against cannot silently shrink to nothing. */
const MIN_SITES = 45
const MIN_GUARDED_FETCH_SITES = 15

const SRC = join(import.meta.dir, '..', '..')
const REPO = join(SRC, '..')

/** Whether `file` asks the outbound socket judge for an address. */
const asksSocketJudge = (file: string): boolean =>
  readFileSync(join(REPO, file), 'utf8').includes('judgeSocketAddress(')

const BARE_CALLEES: ReadonlySet<string> = new Set([
  'guardedFetch',
  'fetch',
  'withFetchTimeout',
  'withFetchStallTimeout',
  'fetchFollowingRedirects',
])
const FETCH_RECEIVERS: ReadonlySet<string> = new Set(['globalThis', 'Bun'])
const HTTP_CLIENT_METHODS: ReadonlySet<string> = new Set([
  'get',
  'post',
  'put',
  'patch',
  'del',
  'head',
  'options',
  'make',
])

/** The request primitive a call opens, or undefined. */
const requestCallee = (node: ts.Node): string | undefined => {
  if (ts.isNewExpression(node)) {
    if (!ts.isIdentifier(node.expression)) return undefined
    const constructed = node.expression.text
    return constructed === 'WebSocket' || constructed === 'SQL' ? `new ${constructed}` : undefined
  }
  if (!ts.isCallExpression(node)) return undefined
  const callee = node.expression
  if (ts.isIdentifier(callee)) return BARE_CALLEES.has(callee.text) ? callee.text : undefined
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
    const receiver = callee.expression.text
    const property = callee.name.text
    if (property === 'fetch' && FETCH_RECEIVERS.has(receiver)) return `${receiver}.fetch`
    // The `OutboundHttp` port's method, called on the service rather than destructured.
    if (property === 'guardedFetch') return 'guardedFetch'
    if (receiver === 'HttpClientRequest' && HTTP_CLIENT_METHODS.has(property)) {
      return `HttpClientRequest.${property}`
    }
    if (receiver === 'OpenAiClient' && property === 'layer') return 'OpenAiClient.layer'
    if (property === 'createTransport') return `${receiver}.createTransport`
  }
  return undefined
}

/** A `guardedFetch(url, { resolveHost: null })` call: the opt-out spelled at the call. */
const optsOutOfResolution = (node: ts.Node): boolean => {
  if (!ts.isCallExpression(node)) return false
  const options = node.arguments[1]
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return false
  return options.properties.some(
    (property) =>
      ts.isPropertyAssignment(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === 'resolveHost' &&
      property.initializer.kind === ts.SyntaxKind.NullKeyword
  )
}

/** The callees of one source text, in order; a spelled opt-out reads `guardedFetch(resolveHost: null)`. */
const calleesIn = (path: string, text: string): readonly string[] => {
  const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    const callee = requestCallee(node)
    if (callee !== undefined) {
      found.push(
        callee === 'guardedFetch' && optsOutOfResolution(node)
          ? 'guardedFetch(resolveHost: null)'
          : callee
      )
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

const inScope = (path: string): boolean =>
  !/\.test\.tsx?$/.test(path) &&
  !path.endsWith('.generated.ts') &&
  !path.startsWith('presentation/islands/')

/** file → callees, for every in-scope file with at least one request call. */
const census = (): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
      .filter(inScope)
      .sort()
      .flatMap((path) => {
        const absolute = join(SRC, path)
        const text = readFileSync(absolute, 'utf8')
        // A cheap text filter before the parse: every primitive's name contains
        // one of these, so a file without any opens no request.
        if (
          !/fetch|Fetch|HttpClientRequest|OpenAiClient|createTransport|WebSocket|new SQL/.test(text)
        ) {
          return []
        }
        const callees = calleesIn(path, text)
        return callees.length === 0 ? [] : [[relative(REPO, absolute), callees] as const]
      })
  )

const rows = (): readonly (readonly [string, Row])[] =>
  Object.entries(REVIEWED).flatMap(([file, entries]) => entries.map((row) => [file, row] as const))

describe('outbound request census', () => {
  test('every request call in src/ matches the reviewed table', () => {
    const expected = Object.fromEntries(
      Object.entries(REVIEWED)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([file, entries]) => [file, entries.map(([callee]) => callee)])
    )
    expect(census()).toEqual(expected)
  })

  test('every guardedFetch call resolves, and only a road that names its resolver is resolved otherwise', () => {
    const misfiled = rows().filter(([, [callee, kind, reason]]) =>
      callee === 'guardedFetch'
        ? kind !== 'resolved'
        : kind === 'resolved' && !/resolv/i.test(reason)
    )
    expect(misfiled).toEqual([])
  })

  test('every row states who chose the destination', () => {
    const unexplained = rows().filter(([, [, , reason]]) => reason.trim().length < 10)
    expect(unexplained).toEqual([])
  })

  test('no destination is judged by its spelling alone, but for the listed ones', () => {
    const spelled = [
      ...rows()
        .filter(([, [, kind]]) => kind === 'spelling')
        .map(([file]) => file),
      ...ROADS_WITHOUT_A_CALL.filter(([, , kind]) => kind === 'spelling').map(([file]) => file),
    ].sort()
    expect(spelled).toEqual([...SPELLING].sort())
  })

  test('every road without a call still carries its marker', () => {
    const gone = ROADS_WITHOUT_A_CALL.filter(
      ([file, marker]) => !readFileSync(join(REPO, file), 'utf8').includes(marker)
    )
    expect(gone).toEqual([])
  })

  test('every socket road asks the one outbound socket judge', () => {
    expect(SOCKET_JUDGE_CALLERS.filter(([, caller]) => !asksSocketJudge(caller))).toEqual([])
    expect(
      SOCKET_JUDGE_CALLERS.map(([dialler]) => dialler).filter(
        (dialler) =>
          !ROADS_WITHOUT_A_CALL.some(([file]) => file === dialler) &&
          !(REVIEWED[dialler] ?? []).some(([, kind]) => kind === 'resolved')
      )
    ).toEqual([])
  })

  test('floors: the census still sees the population it was written against', () => {
    const all = Object.values(census()).flat()
    expect(all.length).toBeGreaterThanOrEqual(MIN_SITES)
    expect(all.filter((callee) => callee === 'guardedFetch').length).toBeGreaterThanOrEqual(
      MIN_GUARDED_FETCH_SITES
    )
  })

  test('canary: every primitive is seen, a string body is not, and a spelled opt-out is told apart', () => {
    const source = [
      'await guardedFetch(url)',
      'await guardedFetch(url, { resolveHost: null })',
      'outbound.guardedFetch(url, {}, options)',
      'await fetch(url)',
      'await globalThis.fetch(url)',
      'await Bun.fetch(url)',
      'await withFetchTimeout(url, {}, 1)',
      'await withFetchStallTimeout(url, {}, 1, read)',
      'await fetchFollowingRedirects(url, 1)',
      'HttpClientRequest.post(url)',
      'OpenAiClient.layer({})',
      'nodemailer.createTransport({})',
      'new WebSocket(url)',
      'new SQL({ url })',
      'new Client()',
      "const script = 'fetch(url)'",
      'await client.fetch(url)',
    ].join('\n')
    expect(calleesIn('probe.ts', source)).toEqual([
      'guardedFetch',
      'guardedFetch(resolveHost: null)',
      'guardedFetch',
      'fetch',
      'globalThis.fetch',
      'Bun.fetch',
      'withFetchTimeout',
      'withFetchStallTimeout',
      'fetchFollowingRedirects',
      'HttpClientRequest.post',
      'OpenAiClient.layer',
      'nodemailer.createTransport',
      'new WebSocket',
      'new SQL',
    ])
  })
})
