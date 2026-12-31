/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { makePdf } from '@/specs/fixtures/pdf-tools'
import { readJson } from '@/specs/helpers/two-organizations'
import type { ScenePerson, TenantScene } from '@/specs/fixtures/organizations'
import type { APIRequestContext, Page } from '@playwright/test'

/** What the specs on the portal of the agency (`_organization-portal.ts`) do more than once. */

export const recordsPath = (table: string, id?: string): string =>
  `/api/tables/${table}/records${id === undefined ? '' : `/${id}`}`

/** Start an automation as a signed-in person. */
export const start = (
  { request }: ScenePerson,
  automation: string,
  data: Record<string, unknown>
) => request.post(`/api/automations/${automation}/webhook`, { data })

/** File an agreement of a person, its draft uploaded first; the record's id. */
export const fileAgreement = async (
  scene: TenantScene,
  { request }: ScenePerson,
  title: string
): Promise<string> => {
  const draft = await request.post('/api/buckets/agreements/files', {
    multipart: {
      file: {
        name: 'agreement.pdf',
        mimeType: 'application/pdf',
        buffer: await makePdf([{ text: 'Maintenance agreement' }]),
      },
    },
  })
  expect(draft.status(), await draft.text()).toBe(201)
  const { key } = (await draft.json()) as { readonly key: string }
  const filed = await request.post(recordsPath('agreements'), {
    data: {
      fields: {
        title,
        signer_name: 'Ada Lovelace',
        signer_email: scene.address('signer'),
        draft: key,
      },
    },
  })
  expect(filed.status(), await filed.text()).toBe(201)
  return ((await filed.json()) as { readonly id: string }).id
}

/** File an agreement and send it to be signed; the signing request's id. */
export const sendAgreement = async (
  scene: TenantScene,
  person: ScenePerson,
  title: string
): Promise<string> => {
  const agreement = await fileAgreement(scene, person, title)
  const sent = await start(person, 'send-agreement', { agreement })
  expect(sent.status(), await sent.text()).toBe(200)
  return ((await sent.json()) as { readonly requestId: string }).requestId
}

export interface ListedRecord {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
}

export interface RecordList {
  readonly records: readonly ListedRecord[]
  readonly pagination: { readonly total: number }
}

/** The ids a list answers, sorted, with the total it states. */
export const listed = async (request: APIRequestContext, path: string) => {
  const { records, pagination } = await readJson<RecordList>(request, path)
  return { ids: records.map(({ id }) => String(id)).sort(), total: pagination.total }
}

export const listOf = (...ids: readonly string[]) => ({ ids: [...ids].sort(), total: ids.length })

/** One record as the database holds it, or `undefined` once it is gone or in the trash. */
export const storedRecord = async (scene: TenantScene, table: string, id: string) =>
  (await scene.rows(table, { id: Number(id) })).find((row) => row['deleted_at'] == null)

/** File a project over the records API. */
export const fileProject = (
  request: APIRequestContext,
  fields: Readonly<Record<string, unknown>>
) => request.post(recordsPath('projects'), { data: { fields } })

/** The address of one stored brief. */
export const fileAt = (key: string) => `/api/buckets/briefs/files/${encodeURIComponent(key)}`

/** Open a page as a person, and see one text drawn and the other nowhere on it. */
export const expectPageShows = async (
  { scene, page }: { readonly scene: TenantScene; readonly page: Page },
  { person, path }: { readonly person: ScenePerson; readonly path: string },
  { shown, absent = [] }: { readonly shown: readonly string[]; readonly absent?: readonly string[] }
): Promise<void> => {
  await scene.showPageAs(person)
  await page.goto(path)
  for (const text of shown) {
    await expect(page.getByText(text).first(), `${person.name}, ${path}`).toBeVisible()
  }
  for (const text of absent) {
    expect(await page.content(), `${person.name}, ${path}`).not.toContain(text)
  }
}

/** Take a person out of an organisation, as its owner. */
export const removeFrom = async (
  owner: ScenePerson,
  { id }: TenantScene['organizations']['a'],
  person: ScenePerson
): Promise<void> => {
  const { members } = await readJson<{
    readonly members: readonly { readonly id: string; readonly userId: string }[]
  }>(owner.request, `/api/organizations/${id}/members`)
  const member = members.find(({ userId }) => userId === person.userId)
  const removed = await owner.request.delete(`/api/organizations/${id}/members/${member?.id}`)
  expect(removed.status(), await removed.text()).toBeLessThan(300)
}

/** Upload a text to the briefs, as a person picking a file does; its key. */
export const uploadBrief = async ({ request }: ScenePerson, name: string): Promise<string> => {
  const uploaded = await request.post('/api/buckets/briefs/files', {
    multipart: { file: { name, mimeType: 'text/plain', buffer: Buffer.from(`${name}, 2026`) } },
  })
  expect(uploaded.status(), await uploaded.text()).toBeLessThan(300)
  return ((await uploaded.json()) as { readonly key: string }).key
}
