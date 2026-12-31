/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { discoverMcpResourceIdentifier } from '@/specs/fixtures/mcp'
import { generatePkcePair, OAuthTestHelper } from '@/specs/fixtures/oauth'
import type { AppEncoded } from '@/domain/models/app'
import type { MailpitEmail } from '@/specs/fixtures/email'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { SceneOrganization } from '@/specs/fixtures/organizations-core'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * What the specs of an app serving several organisations share: the same record
 * filed in each of the two, the comparison of an answer with the one a missing
 * record gets, and `sovrium validate` on an app that is never started.
 *
 * Used by `specs/tables/permissions/organization-isolation.spec.ts`,
 * `specs/automations/instance-automations.spec.ts`,
 * `specs/account/organization-lifecycle.spec.ts` and
 * `specs/account/organization-closing.spec.ts`. The people and the two
 * organisations are the scene's (`specs/fixtures/organizations.ts`).
 */

/** An id no record holds: what a record of the other organisation answers like. */
export const MISSING_ID = '987654'

/** One record, and the word nothing else in the app holds. */
export interface Twin {
  readonly id: string
  readonly word: string
}

/** The same kind of record, filed once in each organisation. */
export interface Twins {
  readonly a: Twin
  readonly b: Twin
}

/** The word of each organisation's records: no name, address or label holds one. */
const WORDS = { a: 'Quartzite', b: 'Feldspar' } as const

/**
 * File one record in each organisation, named by a word of its own followed by
 * `subject`, so two sets of twins of one test are told apart too.
 */
export const fileTwins = async (
  scene: TenantScene,
  column: `${string}.${string}`,
  subject: string,
  values: Readonly<Record<string, unknown>> = {}
): Promise<Twins> => {
  const [table = '', field = ''] = column.split('.')
  const file = async (key: 'a' | 'b'): Promise<Twin> => {
    const word = `${WORDS[key]}${subject}`
    const id = await scene.seedRecord(table, { ...values, [field]: word }, scene.organizations[key])
    return { id: String(id), word }
  }
  return { a: await file('a'), b: await file('b') }
}

/** The answer a door gives about one id, the id itself left out of the body. */
const answerAbout = async (
  door: (id: string) => Promise<APIResponse>,
  id: string
): Promise<{ readonly status: number; readonly body: string }> => {
  const response = await door(id)
  const body = (await response.text()).replaceAll(new RegExp(`\\b${id}\\b`, 'g'), '{id}')
  return { status: response.status(), body }
}

/**
 * A door answers a record of another organisation exactly as an id no record
 * holds: the same status (404 unless told otherwise) and the same body.
 */
export const expectAnsweredAsMissing = async (
  door: (id: string) => Promise<APIResponse>,
  otherId: string,
  label: string,
  status = 404
): Promise<void> => {
  const missing = await answerAbout(door, MISSING_ID)
  expect(missing.status, `${label}, an id no record holds: ${missing.body}`).toBe(status)
  expect(await answerAbout(door, otherId), `${label}, the other organisation's`).toEqual(missing)
}

/** The text of an answer that succeeded. */
export const readText = async (request: APIRequestContext, path: string): Promise<string> => {
  const response = await request.get(path)
  const text = await response.text()
  expect(response.status(), `GET ${path}: ${text.slice(0, 300)}`).toBe(200)
  return text
}

/** The JSON of an answer that succeeded. */
export const readJson = async <Body>(request: APIRequestContext, path: string): Promise<Body> =>
  JSON.parse(await readText(request, path)) as Body

/**
 * The files a message carries, read from Mailpit. Its web port is derived as
 * `specs/fixtures/email.ts` derives it.
 */
export const attachmentsOf = async ({ ID }: MailpitEmail): Promise<readonly Uint8Array[]> => {
  const smtpPort = Number(process.env.MAILPIT_SMTP_PORT ?? 1125)
  const web = process.env.MAILPIT_WEB_PORT ?? String(smtpPort + 6900)
  const message = `http://127.0.0.1:${web}/api/v1/message/${ID}`
  const { Attachments } = (await (await fetch(message)).json()) as {
    readonly Attachments: readonly { readonly PartID: string }[]
  }
  return Promise.all(
    Attachments.map(
      async ({ PartID }) =>
        new Uint8Array(await (await fetch(`${message}/part/${PartID}`)).arrayBuffer())
    )
  )
}

/** A live connection a person holds: its status, and every byte it has carried. */
export interface HeldStream {
  readonly status: number
  readonly carried: () => string
  /** Whether the server ended it. */
  readonly ended: () => boolean
  readonly close: () => void
}

/** What a request carries to be sent as a person, by a program that keeps no cookies. */
export const credentialsOf = async (
  person: ScenePerson
): Promise<Readonly<Record<string, string>>> => {
  const { cookies } = await person.request.storageState()
  // A session answers the program it was opened from, and no other.
  const { session } = await readJson<{ readonly session: { readonly userAgent?: string } }>(
    person.request,
    '/api/auth/get-session'
  )
  return {
    'user-agent': session.userAgent ?? '',
    cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; '),
  }
}

/** Open a live connection as a person, off any page, and keep reading it. */
export const openStream = async (
  scene: TenantScene,
  person: ScenePerson,
  path: string
): Promise<HeldStream> => {
  const credentials = await credentialsOf(person)
  const abort = new AbortController()
  const response = await fetch(new URL(path, scene.server.url), {
    headers: {
      accept: 'text/event-stream',
      ...credentials,
    },
    signal: abort.signal,
  })
  const held = { text: '', ended: false }
  const decoder = new TextDecoder()
  void (async () => {
    for await (const chunk of response.body ?? []) {
      held.text += decoder.decode(chunk, { stream: true })
    }
    held.ended = true
  })().catch(() => {
    held.ended = true
  })
  return {
    status: response.status,
    carried: () => held.text,
    ended: () => held.ended,
    close: () => abort.abort(),
  }
}

/** `sovrium validate` on an app, which starts nothing. */
const validate = async (app: unknown, env?: Readonly<Record<string, string>>) => {
  const path = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path], {
      timeout: 90_000,
      ...(env === undefined ? {} : { env }),
    })
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** `sovrium validate` accepts the app. */
export const expectAccepted = async (
  app: AppEncoded,
  label: string,
  env?: Readonly<Record<string, string>>
): Promise<void> => {
  const { exitCode, output } = await validate(app, env)
  expect(exitCode, `${label}: ${output}`).toBe(0)
}

/** What `sovrium validate` warns of in an app it accepts, one text per warning. */
export const warningsOf = async (app: AppEncoded, label: string): Promise<readonly string[]> => {
  const { exitCode, output } = await validate(app)
  expect(exitCode, `${label}: ${output}`).toBe(0)
  return output.split('\n').filter((line) => line.startsWith('Warning: '))
}

/** `sovrium validate` refuses the app, its message holding each of these words. */
export const expectRefused = async (
  app: AppEncoded,
  words: readonly string[],
  label: string
): Promise<void> => {
  const { exitCode, output } = await validate(app)
  expect(exitCode, `${label} was accepted: ${output}`).toBe(1)
  for (const word of words) expect(output, label).toContain(word)
}

/**
 * An assistant a person connects to the app, through her consent: for the
 * organisation named, or for the one she works in.
 */
export const connectClientOf = async (
  scene: TenantScene,
  person: ScenePerson,
  organization?: SceneOrganization
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/callback'
  const oauth = new OAuthTestHelper(person.request, async () => scene.people.admin.request)
  const { client_id: clientId } = await oauth.registerClient({
    redirectUris: [redirectUri],
    clientName: 'Desk assistant',
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const { codeVerifier, codeChallenge } = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(person.request)
  const { code } = await oauth.getAuthorizationCodeWithPkce({
    clientId,
    redirectUri,
    scope: 'openid offline_access',
    codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
    ...(organization === undefined ? {} : { organization: organization.id }),
  })
  const tokens = await oauth.exchangeCode({ clientId, code, redirectUri, codeVerifier, resource })
  return tokens.access_token
}
