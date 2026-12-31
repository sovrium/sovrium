/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import {
  findRunSteps,
  getLatestRunByName,
  RUN_FOLLOW_TIMEOUT_MS,
} from '@/specs/fixtures/automations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * One script, on a run received mail started and on a run a webhook started.
 *
 * What a script may call depends on what started its run, so each criterion
 * runs the SAME script both ways: the calls that reach another machine are
 * refused on the first and go through on the second, which proves the calls
 * themselves are sound. The mail run then goes on to steps the configuration
 * declares, which reach the same machine.
 */

/** The bearer token of the relay, and the environment entry that holds it. */
const SCRIPT_RELAY_TOKEN = 'not-a-real-token-for-the-relay-of-atelier-lefort'
export const scriptRelayEnv = { INBOUND_MAIL_TOKEN: SCRIPT_RELAY_TOKEN } as const
export const scriptRelayEnvKey = { key: 'INBOUND_MAIL_TOKEN', secret: true } as const

/** The automations of {@link scriptBothWays}. */
const BY_MAIL = 'orders-by-mail'
const BY_HOOK = 'orders-by-hook'

/** What a call answers when a run received mail started may not make it. */
export const REFUSED_ON_MAIL = 'refused:message-derived-destination'

/**
 * The two automations of one script. `calls` is the body of an object literal:
 * one function per call, named, reading `actions` and `order`, the subject of
 * the message or of the webhook's body. The script answers what each call did.
 */
export const scriptBothWays = (
  calls: string,
  afterTheScript: ReadonlyArray<Record<string, unknown>> = []
): ReadonlyArray<Record<string, unknown>> => {
  const script = {
    name: 'script',
    type: 'code',
    operator: 'runTypescript',
    props: {
      inputData: { order: '{{trigger.data.subject}}' },
      timeout: 60_000,
      code: `async function execute(context: CodeContext) {
        const actions: any = context.actions
        const { order }: any = context.inputData
        const calls: any = {${calls}}
        const answers: Record<string, string> = {}
        for (const [name, call] of Object.entries<any>(calls)) {
          try {
            await call()
            answers[name] = 'done'
          } catch (error) {
            const { code, message }: any = error
            answers[name] = 'refused:' + String(code ?? message)
          }
        }
        return { answers }
      }`,
    },
  }
  return [
    {
      name: BY_MAIL,
      trigger: { type: 'email', source: { type: 'relay', token: '$env.INBOUND_MAIL_TOKEN' } },
      actions: [script, ...afterTheScript],
    },
    { name: BY_HOOK, trigger: { type: 'webhook', method: 'POST' }, actions: [script] },
  ]
}

/** The last run of `automation` once it ended, with what the script's calls answered. */
const answersOf = async (
  executeQuery: ExecuteQueryFn,
  automation: string
): Promise<Readonly<Record<string, string>>> => {
  await expect
    .poll(async () => (await getLatestRunByName(executeQuery, automation)).status, {
      timeout: RUN_FOLLOW_TIMEOUT_MS,
    })
    .toBe('completed')
  const run = await getLatestRunByName(executeQuery, automation)
  const script = (await findRunSteps(executeQuery, run.id)).find(
    (step) => step.actionName === 'script'
  )
  const output = script?.output
  const read = (typeof output === 'string' ? JSON.parse(output) : output) as {
    readonly answers?: Readonly<Record<string, string>>
    readonly result?: { readonly answers?: Readonly<Record<string, string>> }
  } | null
  return read?.answers ?? read?.result?.answers ?? {}
}

/** Relay a message about `order`, and answer what each call of the script did in its run. */
export const callsOnMail = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  order: string
): Promise<Readonly<Record<string, string>>> => {
  const relayed = await request.post(`/api/automations/${BY_MAIL}/email`, {
    headers: {
      'content-type': 'message/rfc822',
      authorization: `Bearer ${SCRIPT_RELAY_TOKEN}`,
    },
    data: Buffer.from(
      [
        'From: Camille Roux <camille.roux@client.example>',
        'To: orders@atelier-lefort.example',
        `Subject: ${order}`,
        `Message-ID: <${order}@mail.client.example>`,
        'Date: Mon, 28 Dec 2026 09:12:00 +0100',
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Please prepare this order.',
        '',
      ].join('\r\n')
    ),
  })
  expect(await relayed.json()).toMatchObject({ status: 'started' })
  return answersOf(executeQuery, BY_MAIL)
}

/** Post the same order to the webhook, and answer what each call of the script did in its run. */
export const callsOnHook = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  order: string
): Promise<Readonly<Record<string, string>>> => {
  const posted = await request.post(`/api/automations/${BY_HOOK}/webhook`, {
    data: { subject: order },
    timeout: RUN_FOLLOW_TIMEOUT_MS,
  })
  expect([200, 202]).toContain(posted.status())
  return answersOf(executeQuery, BY_HOOK)
}
