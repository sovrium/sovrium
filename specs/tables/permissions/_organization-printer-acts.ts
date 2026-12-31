/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { McpTestHelper, asApiKey } from '@/specs/fixtures/mcp'
import { readJson } from '@/specs/helpers/two-organizations'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'

/** What the specs on the print shop (`_organization-printer.ts`) do more than once. */

export const recordsOf = (table: string, id?: string): string =>
  `/api/tables/${table}/records${id === undefined ? '' : `/${id}`}`

/** The assistants a person connects, for the criteria that call one. */
export const MCP_ON = { MCP_ENABLED: 'true' }

/** File a record over the records API, as a person; answers its id. */
export const fileAs = async (
  { request }: Pick<ScenePerson, 'request'>,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const filed = await request.post(recordsOf(table), { data: { fields } })
  expect(filed.status(), await filed.text()).toBe(201)
  return String(((await filed.json()) as { readonly id: string | number }).id)
}

/** Send a document and answer the key it is stored under. */
export const uploadDocument = async (
  { request }: ScenePerson,
  text: string,
  name = 'invoice.txt'
): Promise<string> => {
  const sent = await request.post('/api/buckets/documents/files', {
    multipart: {
      file: { name, mimeType: 'text/plain', buffer: Buffer.from(text) },
    },
  })
  expect(sent.status(), await sent.text()).toBeLessThan(300)
  return ((await sent.json()) as { readonly key: string }).key
}

/** Connect an assistant with a key; answers its tools by the end of their name. */
export const connectWith = async (scene: TenantScene, key: string) => {
  const client = new McpTestHelper(scene.visitor)
  await client.connect('http', asApiKey(key))
  const { tools } = await client.listTools()
  return async (ending: string, args: Readonly<Record<string, unknown>>): Promise<string> => {
    const name = tools.find((tool) => tool.name.endsWith(ending))?.name ?? `no${ending}`
    return JSON.stringify(await client.callToolRaw(name, args))
  }
}

/** What a search by meaning keeps, however far it is: the scene has two passages to tell apart. */
export const EVERY_PASSAGE = { AI_RAG_SIMILARITY: '0' }

/** Asked for by a signed-in person, who sends what the run needs. */
export const ASKED_BY_HER = { type: 'webhook', method: 'POST', auth: { type: 'session' } } as const

/** One record as the database holds it. */
export const stored = async (scene: TenantScene, table: string, id: string) =>
  (await scene.rows(table, { id: Number(id) }))[0]

/** Answer a form as a person; the answer the form gives. */
export const answerForm = ({ request }: ScenePerson, form: string, data: object) =>
  request.post(`/api/forms/${form}/submissions`, { data })

/** The times of the workshop left to a person, ten days from now. */
export const freeTimes = async ({ request }: ScenePerson): Promise<readonly string[]> => {
  const day = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const { slots } = await readJson<{ readonly slots: readonly { readonly start: string }[] }>(
    request,
    `/api/forms/workshop-visit/slots?question=slot&from=${day}&to=${day}&tz=Europe%2FParis`
  )
  return slots.map(({ start }) => start)
}
