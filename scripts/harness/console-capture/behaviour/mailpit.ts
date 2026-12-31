/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `--smtp mailpit`: the mail sink a host sends its recovery and invitation mail
 * to, and the `mailLink` step that opens a link out of it.
 *
 * Same container recipe as the E2E fixture (`specs/fixtures/email.ts`): image
 * `axllent/mailpit:v1.29`, container `sovrium-mailpit-e2e-<smtp port>`, SMTP on
 * `MAILPIT_SMTP_PORT` (default 1125), the web API on `MAILPIT_WEB_PORT` or
 * SMTP + 6900. An existing container is ADOPTED and left running (another run
 * may be reading it); one this run created is removed when the run ends.
 * No Docker is not a failure of the run: the service answers `unavailable`
 * with the reason, and every shot behind a `mailLink` is recorded not captured.
 *
 * Addresses are host-specific (`admin@<host>.local`, the seed's own users) and
 * a `mailLink` only reads mail created after the step began, so a shared
 * container does not hand one run another run's token.
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { printJournal } from '@/infrastructure/logging/cli-output'
import { spawn } from '../../../lib/effect/command-service'

const IMAGE = 'axllent/mailpit:v1.29'
const WEB_PORT_OFFSET = 6900
const READY_TIMEOUT_MS = 30_000

export type MailService =
  | {
      readonly kind: 'ready'
      /** `http://127.0.0.1:<web port>` — the Mailpit API. */
      readonly apiBase: string
      /** What a host needs to send through it. */
      readonly smtpEnv: Readonly<Record<string, string>>
    }
  | { readonly kind: 'unavailable'; readonly reason: string }

export const mailpitPorts = (
  env: Readonly<Record<string, string | undefined>>
): { readonly smtp: number; readonly web: number } => {
  const smtp = env.MAILPIT_SMTP_PORT === undefined ? 1125 : Number(env.MAILPIT_SMTP_PORT)
  const web =
    env.MAILPIT_WEB_PORT === undefined ? smtp + WEB_PORT_OFFSET : Number(env.MAILPIT_WEB_PORT)
  return { smtp, web }
}

/** Every href (HTML) or bare URL (text) in a message that CONTAINS `matching`, in order. */
export const extractMailLinks = (
  message: { readonly HTML?: string; readonly Text?: string },
  matching: string
): readonly string[] => {
  const fromHtml = [...(message.HTML ?? '').matchAll(/href=["']([^"']+)["']/g)].map((m) =>
    (m[1] ?? '').replaceAll('&amp;', '&')
  )
  const fromText = [...(message.Text ?? '').matchAll(/https?:\/\/[^\s<>"')]+/g)].map((m) => m[0])
  return [...new Set([...fromHtml, ...fromText])].filter((link) => link.includes(matching))
}

/** A link from the mail, moved onto the host under capture (path, query and hash kept). */
export const rebaseLink = (link: string, baseUrl: string): string => {
  if (!URL.canParse(link)) return `${baseUrl}${link.startsWith('/') ? '' : '/'}${link}`
  const url = new URL(link)
  return `${baseUrl}${url.pathname}${url.search}${url.hash}`
}

/**
 * Poll Mailpit for the newest mail to `to` created at or after `since`, and
 * answer its first link matching `matching`. Throws on the deadline.
 */
export const readMailLink = async (input: {
  readonly apiBase: string
  readonly to: string
  readonly matching: string
  readonly since: Date
  readonly timeoutMs: number
}): Promise<string> => {
  const deadline = Date.now() + input.timeoutMs
  const query = encodeURIComponent(`to:"${input.to}"`)
  while (Date.now() < deadline) {
    const list = (await (
      await fetch(`${input.apiBase}/api/v1/search?query=${query}`, {
        signal: AbortSignal.timeout(5000),
      })
    ).json()) as { messages?: readonly { ID: string; Created: string }[] }
    const fresh = (list.messages ?? []).filter(
      (m) => Date.parse(m.Created) >= input.since.getTime() - 2000
    )
    for (const summary of fresh) {
      const message = (await (
        await fetch(`${input.apiBase}/api/v1/message/${summary.ID}`, {
          signal: AbortSignal.timeout(5000),
        })
      ).json()) as { HTML?: string; Text?: string }
      const link = extractMailLinks(message, input.matching)[0]
      if (link !== undefined) return link
    }
    await Bun.sleep(250)
  }
  throw new Error(
    `no mail to ${input.to} carried a link containing ${input.matching} within ${String(input.timeoutMs)} ms`
  )
}

/** Mailpit never came up; `message` is the text the `unavailable` reason quotes. */
export class MailpitError extends Data.TaggedError('MailpitError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

const docker = (args: readonly string[]) =>
  spawn(['docker', ...args], { throwOnError: false, timeout: 120_000 })

const waitReady = (apiBase: string) =>
  Effect.tryPromise({
    try: async () => {
      const deadline = Date.now() + READY_TIMEOUT_MS
      while (Date.now() < deadline) {
        try {
          if ((await fetch(`${apiBase}/api/v1/info`, { signal: AbortSignal.timeout(2000) })).ok)
            return
        } catch {
          // Not listening yet.
        }
        await Bun.sleep(250)
      }
      throw new MailpitError({ message: `Mailpit at ${apiBase} never answered` })
    },
    catch: (cause) =>
      cause instanceof MailpitError
        ? cause
        : new MailpitError({
            message: cause instanceof Error ? cause.message : String(cause),
            cause,
          }),
  })

/** Adopt or start the Mailpit container for this run's scope. Never fails: `unavailable` instead. */
export const acquireMailpit = Effect.gen(function* () {
  const { smtp, web } = mailpitPorts(process.env)
  const name = process.env.MAILPIT_CONTAINER_NAME ?? `sovrium-mailpit-e2e-${String(smtp)}`
  const info = yield* docker(['info', '--format', '{{.ServerVersion}}'])
  if (info.exitCode !== 0)
    return {
      kind: 'unavailable',
      reason: 'Docker is not running, so no Mailpit',
    } satisfies MailService
  const existing = yield* docker([
    'ps',
    '-a',
    '--filter',
    `name=^${name}$`,
    '--format',
    '{{.Names}}',
  ])
  if (existing.stdout.trim() === name) {
    yield* docker(['start', name])
    printJournal('behaviour', `Mailpit: adopted ${name} (left running at the end)`)
  } else {
    yield* Effect.acquireRelease(
      docker([
        'run',
        '-d',
        '--name',
        name,
        '-p',
        `${String(smtp)}:1025`,
        '-p',
        `${String(web)}:8025`,
        IMAGE,
      ]),
      () =>
        docker(['rm', '-f', name]).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() => printJournal('behaviour', `Mailpit removal failed: ${String(cause)}`))
          ),
          // Swallowed: the run is over; a container left behind is named in the line above.
          Effect.ignore
        )
    )
    printJournal('behaviour', `Mailpit: started ${name} (removed at the end)`)
  }
  const apiBase = `http://127.0.0.1:${String(web)}`
  yield* waitReady(apiBase)
  return {
    kind: 'ready',
    apiBase,
    smtpEnv: {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp),
      SMTP_SECURE: 'false',
      SMTP_FROM: 'capture@sovrium.local',
    },
  } satisfies MailService
}).pipe(
  Effect.catch((error) =>
    Effect.succeed({
      kind: 'unavailable',
      reason: `Mailpit could not start: ${String('message' in error ? error.message : error).split('\n')[0] ?? ''}`,
    } satisfies MailService)
  )
)
