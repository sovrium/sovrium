/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  ALLOW_PRIVATE_OUTBOUND,
  RENDERER_OFF,
  makeTestPdf,
  pdfDataUri,
  readPdf,
} from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the PDF merge action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PDF-MERGE
 *
 * Inputs are real PDFs whose every page carries a distinct line of text
 * (`makeTestPdf(['A1', 'A2'])`), so the merged file is read back page by page
 * and its ORDER is asserted, not only its page count. Merging runs inside the
 * binary: every spec runs with the renderer OFF.
 */

/** One merge automation per `[name, inputs]`, writing a temporary PDF. */
const mergeApp = (automations: readonly (readonly [string, unknown])[]): AppEncoded =>
  ({
    name: 'client-files-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'library' }],
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'contract', type: 'single-attachment', bucket: 'library' },
        ],
      },
    ],
    automations: automations.map(([name, inputs]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'merge',
          type: 'pdf',
          operator: 'merge',
          props: { inputs, output: { filename: 'client-file.pdf' } },
        },
        respondWithStepOutput('{{steps.merge}}'),
      ],
    })),
  }) as AppEncoded

/**
 * Add a reorder automation: it splits the contract into its signature page
 * and the pages before it, then merges `'{{steps.split.files}}'` — the parts
 * its own run wrote — back into one file.
 */
const withSplitThenMerge = (app: AppEncoded): AppEncoded =>
  ({
    ...app,
    automations: [
      ...(app.automations ?? []),
      {
        name: 'reorder',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'split',
            type: 'pdf',
            operator: 'split',
            props: {
              file: { key: '{{trigger.data.contract}}', bucket: 'library' },
              ranges: ['3', '1-2'],
              output: { filename: 'part-{n}.pdf' },
            },
          },
          {
            name: 'merge',
            type: 'pdf',
            operator: 'merge',
            props: { inputs: '{{steps.split.files}}', output: { filename: 'reordered.pdf' } },
          },
          respondWithStepOutput('{{steps.merge}}'),
        ],
      },
    ],
  }) as AppEncoded

/** The loops and branches a code step may build around a merge, one inside the other included. */
const BUILT_AROUND_THE_MERGE = [
  'loop',
  'branch',
  'loop in a branch',
  'branch in a loop',
  'loop in a loop',
] as const

/**
 * Add an automation whose code builds the loop or the branch the request asks
 * for around a merge. The merge takes the files the request lists or, when it
 * lists none, the parts of a split the code ran first.
 */
const withBuiltMerge = (app: AppEncoded): AppEncoded =>
  ({
    ...app,
    automations: [
      ...(app.automations ?? []),
      {
        name: 'merge-in-built-steps',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'pages',
            type: 'pdf',
            operator: 'split',
            props: {
              file: { key: '{{trigger.data.contract}}', bucket: 'library' },
              ranges: ['3', '1-2'],
              output: { filename: 'part-{n}.pdf' },
            },
          },
          {
            name: 'merge',
            type: 'code',
            operator: 'runTypescript',
            props: {
              inputData: {
                built: '{{trigger.data.built}}',
                files: '{{trigger.data.files}}',
                parts: '{{steps.pages.files}}',
              },
              code: `async function execute(context: CodeContext) {
                const { built, files, parts }: any = context.inputData
                const actions: any = context.actions
                const inputs = Array.isArray(files) && files.length > 0 ? files : parts
                const merge = {
                  name: 'mergeInside', type: 'pdf', operator: 'merge',
                  props: { inputs, output: { filename: 'built.pdf' } },
                }
                const loop = (step: any) => ({
                  name: 'each', type: 'loop', operator: 'each', props: { items: ['one'], actions: [step] },
                })
                const branch = (step: any) => ({
                  name: 'choice', type: 'path', operator: 'branch',
                  props: { mode: 'all-matching', paths: [{ name: 'always', actions: [step] }] },
                })
                const steps: any = {
                  'loop': loop(merge),
                  'branch': branch(merge),
                  'loop in a branch': branch(loop(merge)),
                  'branch in a loop': loop(branch(merge)),
                  'loop in a loop': loop(loop(merge)),
                }
                const outer = steps[built]
                return { told: JSON.stringify(await actions[outer.type][outer.operator](outer.props)) }
              }`,
            },
          },
          respondWithStepOutput('{{steps.merge.told}}'),
        ],
      },
    ],
  }) as AppEncoded

/**
 * A merge inside steps code built: a stored file the run did not produce is
 * refused as in a direct call, and the parts its own run wrote are merged.
 */
const expectBuiltMergeReadsOnlyItsRun = async (
  request: APIRequestContext,
  storage: { readonly getFile: (key: string) => Promise<{ readonly content: Buffer }> },
  contract: string,
  chosen: ReadonlyArray<readonly [string, unknown]>
): Promise<void> => {
  const ask = (built: string, files: readonly unknown[]) =>
    request.post('/api/automations/merge-in-built-steps/webhook', {
      data: { contract, built, files },
    })
  for (const built of BUILT_AROUND_THE_MERGE) {
    for (const [label, file] of chosen) {
      // WHEN: the code passes on a file the request chose
      const response = await ask(built, [file])

      // THEN: the merge is refused, naming `inputs` and run data
      const error = await expectFailedMerge(request, response)
      expect(error, `${built}, ${label}`).toContain('inputs')
      expect(error, `${built}, ${label}`).toMatch(/run data/i)
    }

    // WHEN: the code passes on the parts its run just wrote
    const response = await ask(built, [])

    // THEN: they are merged, in their order
    expect(response.status(), built).toBe(200)
    const key = /"key":"([^"]+)"/.exec(String((await response.json()).output))?.[1] ?? ''
    expect((await readPdf((await storage.getFile(key)).content)).pageTexts, built).toEqual([
      'Contract p3',
      'Contract p1',
      'Contract p2',
    ])
  }
}

/** Upload a file into the `library` bucket and return its key. */
const uploadToLibrary = async (
  request: APIRequestContext,
  name: string,
  bytes: Buffer,
  mimeType = 'application/pdf'
): Promise<string> => {
  const upload = await request.post('/api/buckets/library/files', {
    multipart: { file: { name, mimeType, buffer: bytes } },
  })
  expect(upload.status()).toBe(201)
  return (await upload.json()).key
}

/** Read the error of a run whose merge step failed. */
const expectFailedMerge = async (
  request: APIRequestContext,
  response: APIResponse
): Promise<string> => {
  expect(response.status()).toBe(500)
  const body = await response.json()
  const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
  expect(run.steps.find((s: { name: string }) => s.name === 'merge')?.status).toBe('failed')
  return String(run.error)
}

/**
 * The default outbound posture. The E2E harness opts every server into private
 * outbound calls (its mocks live on loopback), so a spec that needs the guard
 * ACTIVE blanks the opt-out, as the SSRF specs do.
 */
const DEFAULT_OUTBOUND: Readonly<Record<string, string>> = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' }

const COVER = ['Cover']
const CONTRACT = ['Contract p1', 'Contract p2', 'Contract p3']
const TERMS = ['Terms p1', 'Terms p2']

test.describe('US-AUTOMATIONS-ACTIONS-PDF-MERGE: PDF Merge Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-001: merge joins every page of each input in the declared order with no renderer configured and reports the page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A signed contract and the standing terms in the library, and an
      // install with no rendering engine at all
      await startServerWithSchema(
        mergeApp([
          [
            'client-file',
            [
              { key: '{{trigger.data.contract}}', bucket: 'library' },
              { key: '{{trigger.data.terms}}', bucket: 'library' },
            ],
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))
      const terms = await uploadToLibrary(request, 'terms.pdf', makeTestPdf(TERMS))

      // WHEN: The client file is assembled
      const response = await request.post('/api/automations/client-file/webhook', {
        data: { contract, terms },
      })

      // THEN: One PDF holds all five pages, contract first, and says so
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.contentType).toBe('application/pdf')
      expect(output.pages).toBe(5)
      const pdf = await readPdf((await storage.getFile(output.key)).content)
      expect(pdf.pageTexts).toEqual([...CONTRACT, ...TERMS])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-002: pages takes only the listed pages of an input in the order listed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A merge taking the contract's last page first, then its first
      // two, then only the second page of the terms
      await startServerWithSchema(
        mergeApp([
          [
            'extract',
            [
              { file: { key: '{{trigger.data.contract}}', bucket: 'library' }, pages: '3,1-2' },
              { file: { key: '{{trigger.data.terms}}', bucket: 'library' }, pages: '2' },
            ],
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))
      const terms = await uploadToLibrary(request, 'terms.pdf', makeTestPdf(TERMS))

      // WHEN: It runs
      const response = await request.post('/api/automations/extract/webhook', {
        data: { contract, terms },
      })

      // THEN: Exactly the selected pages, in the selection's order
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts).toEqual(['Contract p3', 'Contract p1', 'Contract p2', 'Terms p2'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-003: A step input reads the file a previous step produced',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Two earlier steps that each store a PDF, merged by their names
      await startServerWithSchema(
        {
          name: 'client-files-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'from-steps',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'storeCover',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.cover}}',
                    path: 'inbox/cover.pdf',
                    contentType: 'application/pdf',
                  },
                },
                {
                  name: 'storeTerms',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.terms}}',
                    path: 'inbox/terms.pdf',
                    contentType: 'application/pdf',
                  },
                },
                {
                  name: 'merge',
                  type: 'pdf',
                  operator: 'merge',
                  props: {
                    inputs: [{ step: 'storeCover' }, { step: 'storeTerms' }],
                    output: { filename: 'client-file.pdf' },
                  },
                },
                respondWithStepOutput('{{steps.merge}}'),
              ],
            },
          ],
        } as AppEncoded,
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: It runs
      const response = await request.post('/api/automations/from-steps/webhook', {
        data: { cover: pdfDataUri(COVER), terms: pdfDataUri(TERMS) },
      })

      // THEN: The merge read each step's file, in the declared order
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts).toEqual([...COVER, ...TERMS])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-004: inputs given as one template that resolves to the files a previous step produced merges every file of the list in its order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A reorder automation that splits a contract into parts and
      // merges the parts back — a list only known once the split has run
      await startServerWithSchema(withSplitThenMerge(mergeApp([])), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))

      // WHEN: The contract is reordered, its signature page first
      const response = await request.post('/api/automations/reorder/webhook', {
        data: { contract },
      })

      // THEN: Every part of the list is in the file, in list order
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts).toEqual(['Contract p3', 'Contract p1', 'Contract p2'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-005: A record input reads the file in a record attachment field',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A client whose signed contract is attached to its record
      await startServerWithSchema(
        mergeApp([
          [
            'client-file',
            [
              { record: { table: 'clients', id: '{{trigger.data.id}}', field: 'contract' } },
              { key: '{{trigger.data.terms}}', bucket: 'library' },
            ],
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'signed.pdf', makeTestPdf(CONTRACT))
      const terms = await uploadToLibrary(request, 'terms.pdf', makeTestPdf(TERMS))
      const created = await request.post('/api/tables/clients/records', {
        data: { name: 'Acme SARL', contract },
      })
      expect(created.status()).toBe(201)
      const id = String((await created.json()).id)

      // WHEN: The client file is assembled from the record
      const response = await request.post('/api/automations/client-file/webhook', {
        data: { id, terms },
      })

      // THEN: The attached contract comes first, then the terms
      expect(response.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await response.json()).output.key)).content)
      expect(pdf.pageTexts).toEqual([...CONTRACT, ...TERMS])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-006: An input that is not a PDF fails the step naming its position in the list and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A merge whose second input is an image someone filed as a PDF
      await startServerWithSchema(
        mergeApp([
          [
            'client-file',
            [
              { key: '{{trigger.data.contract}}', bucket: 'library' },
              { key: '{{trigger.data.scan}}', bucket: 'library' },
            ],
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))
      const scan = await uploadToLibrary(request, 'scan.png', makeTestPng(40, 40), 'image/png')

      // WHEN: It runs
      const response = await request.post('/api/automations/client-file/webhook', {
        data: { contract, scan },
      })

      // THEN: The step fails pointing at the second input, and only the two
      // uploads are stored
      const error = await expectFailedMerge(request, response)
      expect(error).toMatch(/input(s)?\s*(#|\[)?\s*2|second input|inputs\[1\]/i)
      expect(error).toMatch(/pdf/i)
      expect(await storage.listFiles()).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-007: A pages range beyond the end of its input fails the step naming the range and the input page count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A selection of pages 4 to 5 of a three-page contract
      await startServerWithSchema(
        mergeApp([
          [
            'extract',
            [{ file: { key: '{{trigger.data.contract}}', bucket: 'library' }, pages: '4-5' }],
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))

      // WHEN: It runs
      const response = await request.post('/api/automations/extract/webhook', {
        data: { contract },
      })

      // THEN: The step fails naming the range and the real page count
      const error = await expectFailedMerge(request, response)
      expect(error).toContain('4-5')
      expect(error).toMatch(/\b3\b/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-008: A url input pointing at a private-network address is refused unless the operator allows private outbound calls',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: The standing terms published at a URL — here, the loopback mock
      await mockServer.seedFile('terms.pdf', makeTestPdf(TERMS), 'application/pdf')
      const app = mergeApp([['from-url', [{ url: mockServer.getFileUrl('terms.pdf') }]]])
      await startServerWithSchema(app, { env: { ...RENDERER_OFF, ...DEFAULT_OUTBOUND } })
      await createAuthenticatedAdmin()

      // WHEN: The merge runs on the default posture
      const refused = await request.post('/api/automations/from-url/webhook', { data: {} })

      // THEN: The private address is refused before any request is made
      const error = await expectFailedMerge(request, refused)
      expect(error).toMatch(/private|not allowed|refused|blocked/i)
      expect(await mockServer.getApiRequests()).toHaveLength(0)

      // GIVEN: The same app on a posture that allows private outbound calls
      await startServerWithSchema(app, { env: { ...RENDERER_OFF, ...ALLOW_PRIVATE_OUTBOUND } })
      await createAuthenticatedAdmin()

      // WHEN: It runs again
      const fetched = await request.post('/api/automations/from-url/webhook', { data: {} })

      // THEN: The PDF was fetched once and merged
      expect(fetched.status()).toBe(200)
      const pdf = await readPdf((await storage.getFile((await fetched.json()).output.key)).content)
      expect(pdf.pageTexts).toEqual(TERMS)
      expect(await mockServer.getApiRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-009: inputs from the trigger data naming a bucket key, a bucket file, a record or a URL fail the step naming inputs and no file is written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: A merge whose inputs are whatever the request lists, next to the
      // reorder automation that merges the parts its own split produced
      await startServerWithSchema(
        withBuiltMerge(
          withSplitThenMerge(mergeApp([['merge-requested', '{{trigger.data.files}}']]))
        ),
        { env: { ...RENDERER_OFF, ...ALLOW_PRIVATE_OUTBOUND } }
      )
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))
      const client = await request.post('/api/tables/clients/records', {
        data: { name: 'Acme SARL', contract },
      })
      const id = String((await client.json()).id)
      await mockServer.seedFile('terms.pdf', makeTestPdf(TERMS), 'application/pdf')
      const before = (await storage.listFiles()).length

      // WHEN: Callers list the signed contract as a key, as a bucket file, as
      // the client's record, and a URL
      const attacks: ReadonlyArray<readonly [string, unknown]> = [
        ['plain key', [contract]],
        ['bucket file', [{ key: contract, bucket: 'library' }]],
        ['record', [{ record: { table: 'clients', id, field: 'contract' } }]],
        ['url', [{ url: mockServer.getFileUrl('terms.pdf') }]],
      ]
      const errors: (readonly [string, string])[] = []
      for (const [label, files] of attacks) {
        const response = await request.post('/api/automations/merge-requested/webhook', {
          data: { files },
        })
        errors.push([label, await expectFailedMerge(request, response)])
      }

      // AND: The reorder merges the parts of its own split (the positive control)
      const reordered = await request.post('/api/automations/reorder/webhook', {
        data: { contract },
      })

      // THEN: The control merged its own parts
      expect(reordered.status()).toBe(200)

      // AND: Each request-chosen input failed the step, naming `inputs` and run data
      for (const [label, error] of errors) {
        expect(error, label).toContain('inputs')
        expect(error, label).toMatch(/run data/i)
      }

      // AND: Nothing was written for them — only the control's parts and file —
      // and the URL was never fetched
      const written = (await storage.listFiles()).length - before
      expect(written).toBe(3)
      const fetched = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/file/terms.pdf')
      )
      expect(fetched).toHaveLength(0)

      // AND: a loop or a branch that code builds around the merge follows the same rule
      await expectBuiltMergeReadsOnlyItsRun(
        request,
        storage,
        contract,
        attacks.map(([label, files]) => [label, (files as readonly unknown[])[0]] as const)
      )
      const refetched = (await mockServer.getApiRequests()).filter((r) =>
        r.path.endsWith('/file/terms.pdf')
      )
      expect(refetched).toHaveLength(0)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-PDF-MERGE-REGRESSION: A developer assembles a client file from a generated cover part of a signed contract and the standing terms',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      mockServer,
      executeQuery,
    }) => {
      test.setTimeout(120_000)
      await mockServer.seedFile('terms.pdf', makeTestPdf(TERMS), 'application/pdf')
      const app = withBuiltMerge(
        withSplitThenMerge(
          mergeApp([
            [
              'client-file',
              [
                { key: '{{trigger.data.contract}}', bucket: 'library' },
                { key: '{{trigger.data.terms}}', bucket: 'library' },
              ],
            ],
            [
              'extract',
              [
                {
                  file: { key: '{{trigger.data.contract}}', bucket: 'library' },
                  pages: '{{trigger.data.pages}}',
                },
              ],
            ],
            ['merge-requested', '{{trigger.data.files}}'],
            [
              'from-record',
              [{ record: { table: 'clients', id: '{{trigger.data.id}}', field: 'contract' } }],
            ],
            ['from-url', [{ url: mockServer.getFileUrl('terms.pdf') }]],
          ])
        )
      )
      await startServerWithSchema(app, { env: { ...RENDERER_OFF, ...DEFAULT_OUTBOUND } })
      await createAuthenticatedAdmin()
      const contract = await uploadToLibrary(request, 'contract.pdf', makeTestPdf(CONTRACT))
      const terms = await uploadToLibrary(request, 'terms.pdf', makeTestPdf(TERMS))
      const merged = async (
        automation: string,
        data: Record<string, unknown>
      ): Promise<readonly string[]> => {
        const response = await request.post(`/api/automations/${automation}/webhook`, { data })
        expect(response.status()).toBe(200)
        return (await readPdf((await storage.getFile((await response.json()).output.key)).content))
          .pageTexts
      }

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-001: merge joins every page of each input in the declared order with no renderer configured and reports the page count', async () => {
        expect(await merged('client-file', { contract, terms })).toEqual([...CONTRACT, ...TERMS])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-002: pages takes only the listed pages of an input in the order listed', async () => {
        expect(await merged('extract', { contract, pages: '3,1-2' })).toEqual([
          'Contract p3',
          'Contract p1',
          'Contract p2',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-004: inputs given as one template that resolves to the files a previous step produced merges every file of the list in its order', async () => {
        expect(await merged('reorder', { contract })).toEqual([
          'Contract p3',
          'Contract p1',
          'Contract p2',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-009: inputs from the trigger data naming a bucket key, a bucket file, a record or a URL fail the step naming inputs and no file is written', async () => {
        const response = await request.post('/api/automations/merge-requested/webhook', {
          data: { files: [{ key: contract, bucket: 'library' }] },
        })
        expect(await expectFailedMerge(request, response)).toMatch(/run data/i)
        await expectBuiltMergeReadsOnlyItsRun(request, storage, contract, [
          ['bucket file', { key: contract, bucket: 'library' }],
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-005: A record input reads the file in a record attachment field', async () => {
        const created = await request.post('/api/tables/clients/records', {
          data: { name: 'Acme SARL', contract },
        })
        const id = String((await created.json()).id)
        expect(await merged('from-record', { id })).toEqual(CONTRACT)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-006: An input that is not a PDF fails the step naming its position in the list and no file is written', async () => {
        const scan = await uploadToLibrary(request, 'scan.png', makeTestPng(40, 40), 'image/png')
        const response = await request.post('/api/automations/client-file/webhook', {
          data: { contract, terms: scan },
        })
        expect(await expectFailedMerge(request, response)).toMatch(/pdf/i)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-007: A pages range beyond the end of its input fails the step naming the range and the input page count', async () => {
        const response = await request.post('/api/automations/extract/webhook', {
          data: { contract, pages: '4-5' },
        })
        expect(await expectFailedMerge(request, response)).toContain('4-5')
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-008: A url input pointing at a private-network address is refused unless the operator allows private outbound calls', async () => {
        const response = await request.post('/api/automations/from-url/webhook', { data: {} })
        await expectFailedMerge(request, response)
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-PDF-MERGE-003: A step input reads the file a previous step produced', async () => {
        // The second app declares no `clients` table; empty it so the boot may drop it.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          {
            name: 'client-files-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'from-steps',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'storeCover',
                    type: 'file',
                    operator: 'upload',
                    props: {
                      source: '{{trigger.data.cover}}',
                      path: 'inbox/cover.pdf',
                      contentType: 'application/pdf',
                    },
                  },
                  {
                    name: 'merge',
                    type: 'pdf',
                    operator: 'merge',
                    props: { inputs: [{ step: 'storeCover' }], output: { filename: 'cover.pdf' } },
                  },
                  respondWithStepOutput('{{steps.merge}}'),
                ],
              },
            ],
          } as AppEncoded,
          { env: RENDERER_OFF }
        )
        await createAuthenticatedAdmin()
        expect(await merged('from-steps', { cover: pdfDataUri(COVER) })).toEqual(COVER)
      })
    }
  )
})
