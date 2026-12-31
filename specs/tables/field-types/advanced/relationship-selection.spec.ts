/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a link's choices limited to a view or a filter (`selection`).
 *
 * Source: src/domain/models/app/tables/fields/field-types/relational/relationship-selection.ts
 * Source story: docs/user-stories/as-developer/tables/field-types/advanced/relationship-selection.md
 *   → US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP-SELECTION (decision DEC-1535)
 *
 * `relationship.md` holds 50 criteria, so this capability is a sibling story, and its story names
 * this file, as the capacity story names `relationship-capacity.spec.ts`.
 *
 * Every criterion boots the same sales pipeline; the config refusals run
 * through `sovrium validate` and boot nothing.
 */

const ADMIN = { email: 'ines.duarte@northwind.example', password: 'Northwind-Sales-2026' }
const MEMBER = { email: 'tomas.ortega@northwind.example', password: 'Northwind-Sales-2026' }

/**
 * A sales pipeline: a deal's company is limited to the active companies view,
 * its contact to the contacts of the deal's own company. Companies a member
 * may read are those listed for the team.
 */
const salesPipelineApp = {
  name: 'northwind-sales',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'visibility', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin'],
        update: ['admin'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq' as const, value: 'team' } },
      },
      views: [
        {
          id: 'active_companies',
          name: 'Active companies',
          filters: { and: [{ field: 'status', operator: 'equals', value: 'active' }] },
          sorts: [{ field: 'name', direction: 'asc' as const }],
        },
      ],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
    },
    {
      id: 3,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
          selection: { view: 'active_companies' },
        },
        {
          id: 3,
          name: 'contact',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-one',
          displayField: 'name',
          selection: {
            filter: { field: 'company', operator: 'equals', value: '$record.company' },
          },
        },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
  pages: [
    {
      name: 'deal-edit',
      path: '/deals/:id/edit',
      components: [
        {
          type: 'form',
          dataSource: { table: 'deals', mode: 'single', param: 'id' },
          action: { type: 'crud', operation: 'update', table: 'deals' },
        },
      ],
    },
  ],
} as const

/** The companies and contacts every criterion starts from, written by an admin. */
interface Pipeline {
  readonly acme: string
  readonly borealis: string
  readonly churned: string
  readonly boardOnly: string
  readonly acmeContact: string
  readonly borealisContact: string
}

async function createRow(
  request: APIRequestContext,
  table: string,
  fields: Record<string, unknown>
): Promise<string> {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

async function seedPipeline(request: APIRequestContext): Promise<Pipeline> {
  const acme = await createRow(request, 'companies', {
    name: 'Acme Logistics',
    status: 'active',
    visibility: 'team',
  })
  const borealis = await createRow(request, 'companies', {
    name: 'Borealis Foods',
    status: 'active',
    visibility: 'team',
  })
  const churned = await createRow(request, 'companies', {
    name: 'Cobalt Textiles',
    status: 'churned',
    visibility: 'team',
  })
  const boardOnly = await createRow(request, 'companies', {
    name: 'Delta Holdings',
    status: 'active',
    visibility: 'board',
  })
  const acmeContact = await createRow(request, 'contacts', {
    name: 'Priya Raman',
    company: acme,
  })
  const borealisContact = await createRow(request, 'contacts', {
    name: 'Lars Nilsen',
    company: borealis,
  })
  return { acme, borealis, churned, boardOnly, acmeContact, borealisContact }
}

/** A link key as a string, or null when empty. */
const keyOf = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value)

/** A deal's stored company and contact keys, as the caller reads them. */
async function storedLinks(
  request: APIRequestContext,
  dealId: string
): Promise<{ readonly company: string | null; readonly contact: string | null }> {
  const response = await request.get(`/api/tables/deals/records/${dealId}`)
  expect(response.status()).toBe(200)
  const fields = ((await response.json()) as { fields: Record<string, unknown> }).fields
  return { company: keyOf(fields['company']), contact: keyOf(fields['contact']) }
}

/** `sovrium validate` on one configuration: its exit code and printed text. */
async function validateApp(app: AppEncoded): Promise<{ exitCode: number; output: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const validated = await captureCliCommand('validate', [configPath])
    return {
      exitCode: validated.exitCode ?? -1,
      output: `${validated.stdout}\n${validated.stderr}`,
    }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The pipeline with the deals table's fields replaced, for the config refusals. */
function withDealFields(fields: readonly Record<string, unknown>[]): AppEncoded {
  const [companies, contacts, deals] = salesPipelineApp.tables
  return {
    ...salesPipelineApp,
    tables: [companies, contacts, { ...deals, fields: [deals.fields[0], ...fields] }],
  } as AppEncoded
}

/** A deal company link with the given selection. */
const companyLink = (selection: Record<string, unknown>) => ({
  id: 2,
  name: 'company',
  type: 'relationship',
  relatedTable: 'companies',
  relationType: 'many-to-one',
  displayField: 'name',
  selection,
})

const REFUSED_LINK = 'the linked record is not one this field offers'

/** `sovrium validate` refuses `app`, printing `sentence`. */
async function expectRefused(app: AppEncoded, sentence: string): Promise<void> {
  const result = await validateApp(app)
  expect(result.exitCode, sentence).toBe(1)
  expect(result.output).toContain(sentence)
}

/** The pipeline's three tables, to rebuild one of them in a variant. */
const [companiesTable, contactsTable, dealsTable] = salesPipelineApp.tables

/**
 * The display names of the records the offered-records read answers the
 * caller, in its order: `GET /api/tables/{related}/records?offeredFor=…`.
 */
async function offeredNames(
  request: APIRequestContext,
  related: string,
  query: Record<string, string>
): Promise<readonly string[]> {
  const response = await request.get(`/api/tables/${related}/records`, { params: query })
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    records: ReadonlyArray<{ fields: Record<string, unknown> }>
  }
  return body.records.map((record) => String(record.fields['name']))
}

/** The deals with `link` and a payout account masked to everyone but admins. */
const dealsWithPayoutAccount = (link: Record<string, unknown>) => ({
  ...dealsTable,
  fields: [dealsTable.fields[0], link, { id: 4, name: 'payout_account', type: 'single-line-text' }],
  dataProtection: [{ detect: 'iban', fields: ['payout_account'], action: 'mask' }],
})

/**
 * The pipeline with a public deal intake form: a visitor names a deal and
 * picks its company. The companies' status, which the active view compares,
 * is declared readable by all, as a form publishing choices by it requires.
 */
const dealIntakeApp = {
  ...salesPipelineApp,
  tables: [
    {
      ...companiesTable,
      permissions: { ...companiesTable.permissions, fields: [{ field: 'status', read: 'all' }] },
    },
    contactsTable,
    dealsTable,
  ],
  forms: [
    {
      id: 1,
      name: 'deal-intake',
      title: 'Propose a deal',
      submitTo: { table: 'deals' },
      fields: [
        { kind: 'table-field', column: 'name', label: 'Deal name' },
        { kind: 'table-field', column: 'company', label: 'Company' },
      ],
      onSuccess: { type: 'message', message: 'Thank you, the deal is proposed.' },
    },
  ],
} as unknown as AppEncoded

/**
 * The deal intake form asking for the company as a standalone question that
 * the mapping files into the deal's company link.
 */
const mappedIntakeApp = {
  ...dealIntakeApp,
  forms: [
    {
      id: 1,
      name: 'deal-intake',
      title: 'Propose a deal',
      submitTo: { table: 'deals', mapping: { account: 'company' } },
      fields: [
        { kind: 'table-field', column: 'name', label: 'Deal name' },
        { kind: 'standalone', name: 'account', inputType: 'short-text', label: 'Company' },
      ],
      onSuccess: { type: 'message', message: 'Thank you, the deal is proposed.' },
    },
  ],
} as unknown as AppEncoded

/** The pipeline whose board deals are hidden from everyone but admins. */
const boardHiddenApp = {
  ...salesPipelineApp,
  tables: [
    companiesTable,
    contactsTable,
    {
      ...dealsTable,
      rowLevelPermissions: {
        read: {
          when: { field: 'name', operator: 'neq' as const, value: 'Board treasury review' },
        },
      },
    },
  ],
} as unknown as AppEncoded

/** A cross-selling deal may go only to a company another manager runs. */
const crossSellingApp = {
  ...salesPipelineApp,
  tables: [
    {
      ...companiesTable,
      fields: [...companiesTable.fields, { id: 4, name: 'account_manager', type: 'user' }],
    },
    contactsTable,
    {
      ...dealsTable,
      fields: [
        dealsTable.fields[0],
        companyLink({
          filter: {
            field: 'account_manager',
            operator: 'notEquals',
            value: '$currentUser',
          },
        }),
      ],
    },
  ],
} as unknown as AppEncoded

/** The deal's company limited to the active view and a filter naming a company and the signed-in person. */
const limitedPipelineApp = {
  ...salesPipelineApp,
  tables: [
    {
      ...companiesTable,
      fields: [...companiesTable.fields, { id: 4, name: 'account_manager', type: 'user' }],
    },
    contactsTable,
    {
      ...dealsTable,
      fields: [
        dealsTable.fields[0],
        companyLink({
          view: 'active_companies',
          filter: {
            or: [
              { field: 'name', operator: 'notEquals', value: 'Delta Holdings' },
              { field: 'account_manager', operator: 'equals', value: '$currentUser' },
            ],
          },
        }),
        dealsTable.fields[2],
      ],
    },
  ],
} as unknown as AppEncoded

/** An account plan: a meeting's host must count the member in its account team, its logistics partner be in Logistics, its contact work for Acme. */
const accountPlanApp = {
  name: 'northwind-accounts',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'sectors',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated', create: ['admin'], update: ['admin'] },
    },
    {
      id: 2,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'account_team', type: 'user', allowMultiple: true },
        {
          id: 3,
          name: 'sectors',
          type: 'relationship',
          relatedTable: 'sectors',
          relationType: 'many-to-many',
          displayField: 'name',
        },
      ],
      permissions: { read: 'authenticated', create: ['admin'], update: ['admin'] },
    },
    {
      id: 3,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: { read: 'authenticated', create: ['admin'], update: ['admin'] },
    },
    {
      id: 4,
      name: 'meetings',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'host_company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
          selection: {
            filter: { field: 'account_team', operator: 'contains', value: '$currentUser' },
          },
        },
        {
          id: 3,
          name: 'logistics_partner',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
          selection: {
            filter: { field: 'sectors', operator: 'contains', value: 'Logistics' },
          },
        },
        {
          id: 4,
          name: 'contact',
          type: 'relationship',
          relatedTable: 'contacts',
          relationType: 'many-to-one',
          displayField: 'name',
          selection: { filter: { field: 'company', operator: 'contains', value: 'Acme' } },
        },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
} as unknown as AppEncoded

test.describe("US-TABLES-FIELD-TYPES-ADVANCED-RELATIONSHIP-SELECTION: A link's choices limited to a view or a filter", () => {
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-054: a deal company picker on an edit form offers only the companies its view lists, and the company chosen there is saved',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two active companies, a churned one, and a deal with no company yet
      await startServerWithSchema(salesPipelineApp)
      await createAuthenticatedAdmin(ADMIN)
      await seedPipeline(request)
      const dealId = await createRow(request, 'deals', { name: 'Cold-chain pilot' })

      // AND: a member edits the deal
      await createAuthenticatedMember(MEMBER)
      await page.goto(`/deals/${dealId}/edit`)

      // WHEN: she opens the company picker
      const companyControl = page.getByLabel(/company/i)
      await companyControl.click()

      // THEN: the active companies are offered, in the view's order (positive control)
      const options = page.getByRole('option')
      await expect(options.first()).toBeVisible()
      await expect(options).toHaveText(['Acme Logistics', 'Borealis Foods'])

      // AND: searching for the churned company finds nothing
      await companyControl.fill('Cobalt')
      await expect(page.getByRole('option', { name: 'Cobalt Textiles' })).toHaveCount(0)

      // WHEN: she picks an offered company and saves
      await companyControl.fill('Borealis')
      await page.getByRole('option', { name: 'Borealis Foods' }).click()
      await page.getByRole('button', { name: /update|save|submit/i }).click()

      // THEN: the link is stored
      await expect(async () => {
        const fields = (
          (await (await request.get(`/api/tables/deals/records/${dealId}`)).json()) as {
            fields: Record<string, unknown>
          }
        ).fields
        expect(String(fields['company'])).not.toBe('undefined')
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-055: a write linking a company its view does not list is refused naming the field, while a deal keeps, and may save again, a link whose company has since left the view',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the pipeline, and a deal linked to Acme while Acme is active
      await startServerWithSchema(salesPipelineApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      await createAuthenticatedMember(MEMBER)
      const dealId = await createRow(request, 'deals', {
        name: 'Warehouse automation',
        company: pipeline.acme,
      })

      // WHEN: she creates a deal for the churned company
      const refusedCreate = await request.post('/api/tables/deals/records', {
        data: { fields: { name: 'Uniform restock', company: pipeline.churned } },
      })

      // THEN: it is refused, naming the field, and no deal is written
      expect(refusedCreate.status()).toBe(400)
      const refusal = (await refusedCreate.json()) as { code: string; message: string }
      expect(refusal.code).toBe('VALIDATION_ERROR')
      expect(refusal.message).toBe(`company: ${REFUSED_LINK}`)
      const listed = await request.get('/api/tables/deals/records')
      expect(JSON.stringify(await listed.json())).not.toContain('Uniform restock')

      // AND: moving the existing deal to the churned company is refused and changes nothing
      const refusedMove = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { company: pipeline.churned } },
      })
      expect(refusedMove.status()).toBe(400)
      expect((await storedLinks(request, dealId)).company).toBe(pipeline.acme)

      // WHEN: Acme churns after the deal was linked to it
      await signIn(ADMIN)
      const churn = await request.patch(`/api/tables/companies/records/${pipeline.acme}`, {
        data: { fields: { status: 'churned' } },
      })
      expect(churn.status()).toBe(200)
      await signIn(MEMBER)

      // THEN: the deal keeps its link through an update of another field
      const renamed = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { name: 'Warehouse automation, phase 2' } },
      })
      expect(renamed.status()).toBe(200)
      expect((await storedLinks(request, dealId)).company).toBe(pipeline.acme)

      // AND: saving the same company again is accepted, since it adds nothing
      const resaved = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { company: pipeline.acme } },
      })
      expect(resaved.status()).toBe(200)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-056: a contact is accepted only when it belongs to the deal own company, judged on the company the same write sets, on a create, an update and a batch',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the pipeline, and a member
      await startServerWithSchema(salesPipelineApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      await createAuthenticatedMember(MEMBER)

      // WHEN: she creates an Acme deal with Borealis's contact
      const mismatched = await request.post('/api/tables/deals/records', {
        data: {
          fields: {
            name: 'Fleet telematics',
            company: pipeline.acme,
            contact: pipeline.borealisContact,
          },
        },
      })

      // THEN: it is refused, naming the contact field
      expect(mismatched.status()).toBe(400)
      expect(((await mismatched.json()) as { message: string }).message).toBe(
        `contact: ${REFUSED_LINK}`
      )

      // AND (positive control): the same deal with Acme's own contact is accepted
      const dealId = await createRow(request, 'deals', {
        name: 'Fleet telematics',
        company: pipeline.acme,
        contact: pipeline.acmeContact,
      })

      // WHEN: one update moves the deal to Borealis and to Borealis's contact
      const moved = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { company: pipeline.borealis, contact: pipeline.borealisContact } },
      })

      // THEN: the contact is judged on the new company and accepted
      expect(moved.status()).toBe(200)
      expect(await storedLinks(request, dealId)).toEqual({
        company: pipeline.borealis,
        contact: pipeline.borealisContact,
      })

      // WHEN: a batch writes one matching deal and one mismatched deal
      const batch = await request.post('/api/tables/deals/records/batch', {
        data: {
          records: [
            {
              fields: {
                name: 'Cold storage audit',
                company: pipeline.acme,
                contact: pipeline.acmeContact,
              },
            },
            {
              fields: {
                name: 'Packaging redesign',
                company: pipeline.acme,
                contact: pipeline.borealisContact,
              },
            },
          ],
        },
      })

      // THEN: the batch is refused whole
      expect(batch.status()).toBe(400)
      const wire = JSON.stringify(await (await request.get('/api/tables/deals/records')).json())
      expect(wire).not.toContain('Cold storage audit')
      expect(wire).not.toContain('Packaging redesign')
    }
  )

  // The read check answers first, so a hidden company is never judged by the selection. This guards
  // that the selection check never runs ahead of it (DEC-1535 point 3).
  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-057: a company the writer may not read is neither offered nor linkable, and linking it is answered exactly as linking a company that does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the pipeline, whose active Delta Holdings is listed for the board only
      await startServerWithSchema(salesPipelineApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      const dealId = await createRow(request, 'deals', { name: 'Treasury tooling' })
      await createAuthenticatedMember(MEMBER)

      // WHEN: she links a deal to a company id that does not exist (the reference answer)
      const missing = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { company: '987654' } },
      })

      // AND: to Delta Holdings, which she may not read
      const hidden = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { company: pipeline.boardOnly } },
      })

      // THEN: both answers are the same, and neither names the company
      expect(hidden.status()).toBe(missing.status())
      const hiddenBody = await hidden.text()
      expect(JSON.parse(hiddenBody)).toEqual(await missing.json())
      expect(hiddenBody).not.toContain('Delta')
      expect(hiddenBody).not.toContain(REFUSED_LINK)

      // AND: the picker on the edit form never offers it, while it offers Acme (positive control)
      await page.goto(`/deals/${dealId}/edit`)
      const companyControl = page.getByLabel(/company/i)
      await companyControl.click()
      await expect(page.getByRole('option', { name: 'Acme Logistics' })).toBeVisible()
      await companyControl.fill('Delta')
      await expect(page.getByRole('option', { name: 'Delta Holdings' })).toHaveCount(0)

      // AND: the deal still has no company
      expect((await storedLinks(request, dealId)).company).toBeNull()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-058: sovrium validate refuses a selection on a one-to-many link, an empty one, one naming a missing view or field, and one comparing a field a role writing the link may not read',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN (positive control): the pipeline itself validates
      const valid = await validateApp(salesPipelineApp)
      expect(valid.exitCode).toBe(0)

      // AND: the configurations to refuse, each with the sentence it must print
      const [companies, contacts] = salesPipelineApp.tables
      const restrictedCompanies = {
        ...companies,
        fields: [...companies.fields, { id: 4, name: 'revenue', type: 'number' as const }],
        permissions: {
          ...companies.permissions,
          fields: [{ field: 'revenue', read: ['admin'], write: ['admin'] }],
        },
      }
      const cases: ReadonlyArray<{ readonly app: AppEncoded; readonly sentence: string }> = [
        {
          app: {
            ...salesPipelineApp,
            tables: [
              {
                ...companies,
                fields: [
                  ...companies.fields,
                  {
                    id: 4,
                    name: 'deals',
                    type: 'relationship' as const,
                    relatedTable: 'deals',
                    relationType: 'one-to-many',
                    foreignKey: 'company',
                    selection: { filter: { field: 'name', operator: 'contains', value: 'pilot' } },
                  },
                ],
              },
              contacts,
              salesPipelineApp.tables[2],
            ],
          } as AppEncoded,
          sentence:
            'companies.deals: selection applies to a link this table stores (many-to-one, one-to-one or many-to-many), not to one-to-many',
        },
        {
          app: withDealFields([companyLink({})]),
          sentence: 'deals.company: selection needs a view, a filter, or both',
        },
        {
          app: withDealFields([companyLink({ view: 'enterprise_accounts' })]),
          sentence:
            'deals.company: selection.view "enterprise_accounts" is not a view of "companies"',
        },
        {
          app: withDealFields([
            companyLink({ filter: { field: 'country', operator: 'equals', value: 'NO' } }),
          ]),
          sentence:
            'deals.company: selection.filter names "country", which "companies" does not have',
        },
        {
          app: withDealFields([
            companyLink({
              filter: { field: 'name', operator: 'equals', value: '$record.account_name' },
            }),
          ]),
          sentence:
            'deals.company: selection.filter reads $record.account_name, which "deals" does not have',
        },
        {
          app: {
            ...withDealFields([
              companyLink({
                filter: { field: 'revenue', operator: 'greaterThan', value: 1_000_000 },
              }),
            ]),
            tables: [
              restrictedCompanies,
              contacts,
              {
                ...salesPipelineApp.tables[2],
                fields: [
                  salesPipelineApp.tables[2].fields[0],
                  companyLink({
                    filter: { field: 'revenue', operator: 'greaterThan', value: 1_000_000 },
                  }),
                ],
              },
            ],
          } as AppEncoded,
          sentence:
            'deals.company: selection compares "companies.revenue", which the role "member" may write this link without being allowed to read',
        },
      ]

      for (const { app, sentence } of cases) {
        // WHEN: each is validated
        const result = await validateApp(app)

        // THEN: it is refused with its sentence
        expect(result.exitCode, sentence).toBe(1)
        expect(result.output).toContain(sentence)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-059: sovrium validate refuses a selection comparing a field, or reading a field of the record, that a role writing the link reads only masked',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: companies keep their bank account masked to everyone but admins,
      // and so do deals their payout account
      const maskedCompanies = {
        ...companiesTable,
        fields: [
          ...companiesTable.fields,
          { id: 4, name: 'bank_account', type: 'single-line-text' },
        ],
        dataProtection: [{ detect: 'iban', fields: ['bank_account'], action: 'mask' }],
      }
      const appWith = (link: Record<string, unknown>) =>
        ({
          ...salesPipelineApp,
          tables: [maskedCompanies, contactsTable, dealsWithPayoutAccount(link)],
        }) as unknown as AppEncoded

      // AND (positive control): a selection comparing an unmasked field validates
      const control = await validateApp(
        appWith(companyLink({ filter: { field: 'status', operator: 'equals', value: 'active' } }))
      )
      expect(control.exitCode, control.output).toBe(0)

      // WHEN: the selection compares the masked bank account
      // THEN: it is refused, naming the member who reads it masked
      await expectRefused(
        appWith(
          companyLink({ filter: { field: 'bank_account', operator: 'startsWith', value: 'FR76' } })
        ),
        'deals.company: selection compares "companies.bank_account", which the role "member" may write this link but reads only masked'
      )

      // WHEN: the selection reads the deal's masked payout account
      // THEN: it is refused, naming the member who reads it masked
      await expectRefused(
        appWith(
          companyLink({
            filter: { field: 'name', operator: 'equals', value: '$record.payout_account' },
          })
        ),
        'deals.company: selection reads $record.payout_account, which the role "member" may write this link but reads only masked'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-060: sovrium validate refuses a selection whose view sorts its records by a field a role writing the link may not read',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the active companies view sorted by revenue, which only admins read
      const sortedByRevenue = {
        ...companiesTable,
        fields: [...companiesTable.fields, { id: 4, name: 'revenue', type: 'number' }],
        permissions: {
          ...companiesTable.permissions,
          fields: [{ field: 'revenue', read: ['admin'], write: ['admin'] }],
        },
        views: [
          {
            ...companiesTable.views[0],
            sorts: [{ field: 'revenue', direction: 'desc' }],
          },
        ],
      }

      // WHEN: the deal's company link is limited to that view
      // THEN: it is refused, naming the view, the sort field and the member
      await expectRefused(
        {
          ...salesPipelineApp,
          tables: [sortedByRevenue, contactsTable, dealsTable],
        } as unknown as AppEncoded,
        'deals.company: selection.view "active_companies" sorts by "companies.revenue", which the role "member" may write this link without being allowed to read'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-061: sovrium validate refuses a selection on a many-to-many link that the related table also writes through a reciprocal field',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a deal's partner companies, limited to the active ones, which a
      // company also lists as its partner deals
      const partnerDeals = {
        id: 5,
        name: 'partner_deals',
        type: 'relationship',
        relatedTable: 'deals',
        relationType: 'many-to-many',
        reciprocalField: 'partners',
      }
      const partners = {
        id: 4,
        name: 'partners',
        type: 'relationship',
        relatedTable: 'companies',
        relationType: 'many-to-many',
        displayField: 'name',
        reciprocalField: 'partner_deals',
        selection: { view: 'active_companies' },
      }
      const twoWay = (deals: Record<string, unknown>) =>
        ({
          ...salesPipelineApp,
          tables: [
            { ...companiesTable, fields: [...companiesTable.fields, partnerDeals] },
            contactsTable,
            deals,
          ],
        }) as unknown as AppEncoded

      // AND (positive control): the same two-way link without a selection validates
      const { selection: _dropped, ...unlimited } = partners
      const control = await validateApp(
        twoWay({ ...dealsTable, fields: [...dealsTable.fields, unlimited] })
      )
      expect(control.exitCode, control.output).toBe(0)

      // WHEN: the deal side declares the selection
      // THEN: it is refused, naming the reciprocal field
      await expectRefused(
        twoWay({ ...dealsTable, fields: [...dealsTable.fields, partners] }),
        'deals.partners: selection applies to a many-to-many link no other field writes, and "companies.partner_deals" writes this one from the other side'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-062: the offered-records read lists a member exactly the records a deal link offers her, in the view order, reading the record values from the values sent or the record named',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the pipeline, a deal for Borealis, and a member
      await startServerWithSchema(salesPipelineApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      const borealisDeal = await createRow(request, 'deals', {
        name: 'Frozen goods tender',
        company: pipeline.borealis,
      })
      await createAuthenticatedMember(MEMBER)

      // WHEN: she reads the companies the deal's company link offers
      const companies = await offeredNames(request, 'companies', { offeredFor: 'deals.company' })

      // THEN: the active companies she may read, in the view's order, and no other
      expect(companies).toEqual(['Acme Logistics', 'Borealis Foods'])

      // WHEN: she reads the contacts offered while the deal she types names Acme
      const typed = await offeredNames(request, 'contacts', {
        offeredFor: 'deals.contact',
        values: JSON.stringify({ company: pipeline.acme }),
      })

      // THEN: Acme's contact alone
      expect(typed).toEqual(['Priya Raman'])

      // AND: for the Borealis deal as stored, Borealis's contact alone
      expect(
        await offeredNames(request, 'contacts', {
          offeredFor: 'deals.contact',
          recordId: borealisDeal,
        })
      ).toEqual(['Lars Nilsen'])

      // AND: the values typed win over the stored deal
      expect(
        await offeredNames(request, 'contacts', {
          offeredFor: 'deals.contact',
          recordId: borealisDeal,
          values: JSON.stringify({ company: pipeline.acme }),
        })
      ).toEqual(['Priya Raman'])

      // AND: with no company yet, no contact is offered
      expect(await offeredNames(request, 'contacts', { offeredFor: 'deals.contact' })).toEqual([])

      // AND: the contact offered for the stored deal is accepted on a write
      const accepted = await request.patch(`/api/tables/deals/records/${borealisDeal}`, {
        data: { fields: { contact: pipeline.borealisContact } },
      })
      expect(accepted.status(), await accepted.text()).toBe(200)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-063: the offered-records read answers the same 404 for a link that does not exist, one without a selection, one the caller may not write and a record she may not read, and 400 for values that are not an object',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: the pipeline, whose board deals are hidden from everyone but admins
      const boardHidden = boardHiddenApp
      await startServerWithSchema(boardHidden)
      await createAuthenticatedAdmin(ADMIN)
      await seedPipeline(request)
      const boardDeal = await createRow(request, 'deals', { name: 'Board treasury review' })
      await createAuthenticatedMember(MEMBER)

      // AND (positive control): the member reads the companies the deal link offers
      const offered = await request.get('/api/tables/companies/records', {
        params: { offeredFor: 'deals.company' },
      })
      expect(offered.status()).toBe(200)

      // WHEN: she names a table that does not exist (the reference answer)
      const unknownTable = await request.get('/api/tables/companies/records', {
        params: { offeredFor: 'invoices.company' },
      })
      expect(unknownTable.status()).toBe(404)
      const reference = await unknownTable.json()

      // THEN: a field that is no link, a link without a selection and a deal she
      // may not read are answered exactly the same
      const cases: ReadonlyArray<Record<string, string>> = [
        { offeredFor: 'deals.name' },
        { offeredFor: 'contacts.company' },
        { offeredFor: 'deals.company', recordId: boardDeal },
        { offeredFor: 'deals.company', recordId: '987654' },
      ]
      for (const params of cases) {
        const answer = await request.get('/api/tables/companies/records', { params })
        expect(answer.status(), JSON.stringify(params)).toBe(404)
        expect(await answer.json()).toEqual(reference)
      }

      // AND: values that are not a JSON object are refused
      const malformed = await request.get('/api/tables/contacts/records', {
        params: { offeredFor: 'deals.contact', values: '["Acme"]' },
      })
      expect(malformed.status()).toBe(400)
      expect(await malformed.json()).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: "values must be a JSON object of the record's fields",
      })

      // WHEN: a viewer, who may read deals but write none, asks for the offered companies
      await createAuthenticatedViewer({ email: 'amara.okafor@northwind.example' })
      const viewer = await request.get('/api/tables/companies/records', {
        params: { offeredFor: 'deals.company' },
      })

      // THEN: the same 404
      expect(viewer.status()).toBe(404)
      expect(await viewer.json()).toEqual(reference)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-064: a selection comparing with the signed-in person offers in the picker exactly the records a write accepts, with a negated operator as with a plain one',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a cross-selling deal may go only to a company another manager runs
      const crossSelling = crossSellingApp
      await startServerWithSchema(crossSelling)
      const admin = await createAuthenticatedAdmin(ADMIN)
      const member = await createAuthenticatedMember(MEMBER)
      await signIn(ADMIN)

      // AND: Tomas runs Acme; Inès runs Borealis and Cobalt
      const acme = await createRow(request, 'companies', {
        name: 'Acme Logistics',
        status: 'active',
        visibility: 'team',
        account_manager: member.user.id,
      })
      const borealis = await createRow(request, 'companies', {
        name: 'Borealis Foods',
        status: 'active',
        visibility: 'team',
        account_manager: admin.user.id,
      })
      await createRow(request, 'companies', {
        name: 'Cobalt Textiles',
        status: 'churned',
        visibility: 'team',
        account_manager: admin.user.id,
      })
      const dealId = await createRow(request, 'deals', { name: 'Cross-sell: cold storage' })
      await signIn(MEMBER)

      // WHEN: Tomas opens the deal's company picker
      await page.goto(`/deals/${dealId}/edit`)
      await page.getByLabel(/company/i).click()
      const options = page.getByRole('option')
      await expect(options.first()).toBeVisible()

      // THEN: it offers the companies Inès runs, and not his own
      expect([...(await options.allTextContents())].sort()).toEqual([
        'Borealis Foods',
        'Cobalt Textiles',
      ])

      // AND: a write accepts what the picker offers and refuses his own company
      const own = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { company: acme } },
      })
      expect(own.status()).toBe(400)
      expect(((await own.json()) as { message: string }).message).toBe(`company: ${REFUSED_LINK}`)
      const other = await request.patch(`/api/tables/deals/records/${dealId}`, {
        data: { fields: { company: borealis } },
      })
      expect(other.status(), await other.text()).toBe(200)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-065: a page holding a link with a selection carries neither the selection view, its filter, its literal values nor a reference to the signed-in person',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the deal's company limited to the active view and to companies
      // whose name is not "Delta Holdings" or that the member runs, and its
      // contact to the deal's company
      const limited = limitedPipelineApp
      await startServerWithSchema(limited)
      await createAuthenticatedAdmin(ADMIN)
      await seedPipeline(request)
      const dealId = await createRow(request, 'deals', { name: 'Cold-chain pilot' })

      // WHEN: the member opens the deal's edit page
      await createAuthenticatedMember(MEMBER)
      await page.goto(`/deals/${dealId}/edit`)

      // THEN (positive control): the company picker is drawn
      await expect(page.getByLabel(/company/i)).toBeVisible()

      // AND: nothing the page carries names the view, the filter or its values
      const html = await page.content()
      expect(html).not.toContain('active_companies')
      expect(html).not.toContain('Delta Holdings')
      expect(html).not.toContain('$currentUser')
      expect(html).not.toContain('$record.')
      expect(html).not.toContain('notEquals')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-066: for a condition on a link display text, on a many-to-many field and on a list of people, the records the picker offers are exactly the records a write accepts',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: an account plan where a meeting's host company must count the
      // member in its account team, its logistics partner must be in the
      // Logistics sector, and its contact must work for Acme
      const accountPlan = accountPlanApp
      await startServerWithSchema(accountPlan)
      await createAuthenticatedAdmin(ADMIN)
      const member = await createAuthenticatedMember(MEMBER)
      await signIn(ADMIN)
      const logistics = await createRow(request, 'sectors', { name: 'Logistics' })
      const retail = await createRow(request, 'sectors', { name: 'Retail' })
      const acme = await createRow(request, 'companies', {
        name: 'Acme Logistics',
        account_team: [member.user.id],
        sectors: [logistics],
      })
      const borealis = await createRow(request, 'companies', {
        name: 'Borealis Foods',
        account_team: [],
        sectors: [retail],
      })
      const priya = await createRow(request, 'contacts', { name: 'Priya Raman', company: acme })
      const lars = await createRow(request, 'contacts', { name: 'Lars Nilsen', company: borealis })
      const meetingId = await createRow(request, 'meetings', { name: 'Quarterly review' })
      await signIn(MEMBER)

      const shapes = [
        {
          field: 'host_company',
          related: 'companies',
          offered: acme,
          other: borealis,
          name: 'Acme Logistics',
        },
        {
          field: 'logistics_partner',
          related: 'companies',
          offered: acme,
          other: borealis,
          name: 'Acme Logistics',
        },
        { field: 'contact', related: 'contacts', offered: priya, other: lars, name: 'Priya Raman' },
      ] as const
      for (const shape of shapes) {
        // WHEN: she links the meeting to the record the condition holds
        const accepted = await request.patch(`/api/tables/meetings/records/${meetingId}`, {
          data: { fields: { [shape.field]: shape.offered } },
        })

        // THEN: the write accepts it
        expect(accepted.status(), `${shape.field}: ${await accepted.text()}`).toBe(200)

        // AND: refuses the record the condition leaves out
        const refused = await request.patch(`/api/tables/meetings/records/${meetingId}`, {
          data: { fields: { [shape.field]: shape.other } },
        })
        expect(refused.status(), shape.field).toBe(400)
        expect(((await refused.json()) as { message: string }).message).toBe(
          `${shape.field}: ${REFUSED_LINK}`
        )

        // AND: the picker offers that one record, and only it
        expect(
          await offeredNames(request, shape.related, { offeredFor: `meetings.${shape.field}` }),
          shape.field
        ).toEqual([shape.name])
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-067: a hosted form link question offers only the records the selection holds, and a submitted record outside them is answered exactly as a record that does not exist, with nothing written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin, signIn }) => {
      // GIVEN: the pipeline's public deal intake form
      await startServerWithSchema(dealIntakeApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      await request.post('/api/auth/sign-out')

      // WHEN: a visitor opens the form
      await page.goto('/forms/deal-intake')

      // THEN: the active companies are offered (positive control), the churned one is not
      const html = await page.content()
      expect(html).toContain('Acme Logistics')
      expect(html).toContain('Borealis Foods')
      expect(html).not.toContain('Cobalt Textiles')

      // WHEN: a client submits a deal for a company id that does not exist (the reference answer)
      const missing = await request.post('/api/forms/deal-intake/submissions', {
        data: { name: 'Bulk uniforms', company: '987654' },
      })

      // AND: for the churned company
      const churned = await request.post('/api/forms/deal-intake/submissions', {
        data: { name: 'Uniform restock', company: pipeline.churned },
      })

      // THEN: both are refused alike, naming nothing of the company
      expect(missing.status()).toBeGreaterThanOrEqual(400)
      expect(churned.status()).toBe(missing.status())
      const churnedBody = await churned.text()
      expect(JSON.parse(churnedBody)).toEqual(await missing.json())
      expect(churnedBody).not.toContain('Cobalt')

      // AND: no deal was written
      await signIn(ADMIN)
      const deals = await request.get('/api/tables/deals/records')
      expect(JSON.stringify(await deals.json())).not.toContain('Uniform restock')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-068: sovrium validate refuses a form writing a link whose selection compares a field its table withholds from some readers, reads a field of the record, or reads the signed-in person on a form anyone may open',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN (positive control): the deal intake form validates
      const control = await validateApp(dealIntakeApp)
      expect(control.exitCode, control.output).toBe(0)

      const intakeWith = (
        dealFields: readonly Record<string, unknown>[],
        question: string,
        companies: Record<string, unknown> = companiesTable
      ) =>
        ({
          ...dealIntakeApp,
          tables: [
            companies,
            contactsTable,
            { ...dealsTable, fields: [dealsTable.fields[0], ...dealFields] },
          ],
          forms: [
            {
              id: 1,
              name: 'deal-intake',
              title: 'Propose a deal',
              submitTo: { table: 'deals' },
              fields: [
                { kind: 'table-field', column: 'name', label: 'Deal name' },
                { kind: 'table-field', column: question, label: 'Linked record' },
              ],
              onSuccess: { type: 'message', message: 'Thank you, the deal is proposed.' },
            },
          ],
        }) as unknown as AppEncoded

      // WHEN: the form writes a company link comparing revenue, which members
      // and admins read and the table withholds from everyone else
      // THEN: it is refused, naming the form
      await expectRefused(
        intakeWith(
          [
            companyLink({
              filter: { field: 'revenue', operator: 'greaterThan', value: 1_000_000 },
            }),
          ],
          'company',
          {
            ...companiesTable,
            fields: [...companiesTable.fields, { id: 4, name: 'revenue', type: 'number' }],
            permissions: {
              ...companiesTable.permissions,
              fields: [{ field: 'revenue', read: ['admin', 'member'], write: ['admin'] }],
            },
          }
        ),
        'deals.company: selection compares "companies.revenue", which form "deal-intake" may write this link without being allowed to read'
      )

      // WHEN: the form writes the contact link, which reads the deal's company
      // THEN: it is refused
      await expectRefused(
        intakeWith([dealsTable.fields[1], dealsTable.fields[2]], 'contact'),
        'deals.contact: selection reads $record.company, and form "deal-intake" writes this link: a form\'s choices are drawn before its answers are typed'
      )

      // WHEN: the public form writes a company link limited to the signed-in person's accounts
      // THEN: it is refused
      await expectRefused(
        intakeWith(
          [
            companyLink({
              filter: { field: 'account_manager', operator: 'equals', value: '$currentUser' },
            }),
          ],
          'company',
          {
            ...companiesTable,
            fields: [...companiesTable.fields, { id: 4, name: 'account_manager', type: 'user' }],
            permissions: {
              ...companiesTable.permissions,
              fields: [{ field: 'account_manager', read: 'all' }],
            },
          }
        ),
        'deals.company: selection reads $currentUser, and form "deal-intake" writes this link without access.require: nobody is signed in to read it by'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-069: duplicating a record whose link has since left the selection writes the copy without that link and keeps the source link',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: a deal linked to Acme while Acme was active
      await startServerWithSchema(salesPipelineApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      await createAuthenticatedMember(MEMBER)
      const dealId = await createRow(request, 'deals', {
        name: 'Warehouse automation',
        company: pipeline.acme,
      })

      // AND: Acme has churned since
      await signIn(ADMIN)
      const churn = await request.patch(`/api/tables/companies/records/${pipeline.acme}`, {
        data: { fields: { status: 'churned' } },
      })
      expect(churn.status()).toBe(200)
      await signIn(MEMBER)

      // WHEN: the member duplicates the deal
      const duplicated = await request.post(`/api/tables/deals/records/${dealId}/duplicate`, {
        data: {},
      })

      // THEN: the copy is written, with its name and without the company
      expect(duplicated.status(), await duplicated.text()).toBe(201)
      const copy = (await duplicated.json()) as { id: string; fields: Record<string, unknown> }
      expect(copy.fields['name']).toBe('Warehouse automation')
      expect(keyOf(copy.fields['company'])).toBeNull()
      expect((await storedLinks(request, String(copy.id))).company).toBeNull()

      // AND: the source keeps its link
      expect((await storedLinks(request, dealId)).company).toBe(pipeline.acme)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-070: a hosted form answer the mapping files into a link column is judged as a link question: a company outside the selection and a company the visitor may not read are answered exactly as a company that does not exist, with nothing written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn }) => {
      // GIVEN: the pipeline's public deal intake form, asking for the company as
      // a standalone question the mapping files into the deal's company link
      await startServerWithSchema(mappedIntakeApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      await request.post('/api/auth/sign-out')
      const propose = (name: string, account: string) =>
        request.post('/api/forms/deal-intake/submissions', { data: { name, account } })

      // WHEN (control): a visitor proposes a deal for an active company
      const offered = await propose('Fleet tracking pilot', pipeline.acme)
      expect(offered.status(), await offered.text()).toBe(201)

      // WHEN (reference answer): for a company id that does not exist
      const missing = await propose('Bulk uniforms', '987654')

      // AND: for the churned company, outside the selection
      const churned = await propose('Uniform restock', pipeline.churned)

      // AND: for the company only the board may read
      const hidden = await propose('Treasury review', pipeline.boardOnly)

      // THEN: all three are refused alike, as the form answers a missing record,
      // naming nothing of either company
      expect([missing.status(), churned.status(), hidden.status()]).toEqual([400, 400, 400])
      const missingBody = await missing.json()
      const churnedBody = await churned.text()
      const hiddenBody = await hidden.text()
      expect(JSON.parse(churnedBody)).toEqual(missingBody)
      expect(JSON.parse(hiddenBody)).toEqual(missingBody)
      expect(churnedBody).not.toContain('Cobalt')
      expect(hiddenBody).not.toContain('Delta')

      // AND: only the offered deal was written
      await signIn(ADMIN)
      const deals = await request.get('/api/tables/deals/records')
      const names = ((await deals.json()) as { records: { fields: { name: string } }[] }).records
        .map((record) => record.fields.name)
        .toSorted()
      expect(names).toEqual(['Fleet tracking pilot'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-071: sovrium validate counts a form whose mapping files an answer into a link as a form writing that link, and refuses it on the same terms as a link question',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN (positive control): the intake form mapping its answer into the
      // company link, whose selection a form may publish, validates
      const control = await validateApp(mappedIntakeApp)
      expect(control.exitCode, control.output).toBe(0)

      // WHEN: the form's mapping files its answer into the contact link, whose
      // selection reads the deal's company
      const intake = (mappedIntakeApp as { forms: readonly Record<string, unknown>[] }).forms[0]!
      const mappedIntoContact = {
        ...mappedIntakeApp,
        forms: [{ ...intake, submitTo: { table: 'deals', mapping: { account: 'contact' } } }],
      } as unknown as AppEncoded

      // THEN: it is refused, naming the form, as a contact question would be
      await expectRefused(
        mappedIntoContact,
        'deals.contact: selection reads $record.company, and form "deal-intake" writes this link: a form\'s choices are drawn before its answers are typed'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-RELATIONSHIP-SELECTION-REGRESSION: a sales team links a deal to an active company and one of its contacts, sees a churned company and another company contact refused, and keeps an older link',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // The sales pipeline serves the first steps; the variants boot after it.
      await startServerWithSchema(salesPipelineApp)
      await createAuthenticatedAdmin(ADMIN)
      const pipeline = await seedPipeline(request)
      const pickerDeal = await createRow(request, 'deals', { name: 'Cold-chain pilot' })
      await createAuthenticatedMember(MEMBER)

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-054: the picker offers the view companies only', async () => {
        await page.goto(`/deals/${pickerDeal}/edit`)
        const companyControl = page.getByLabel(/company/i)
        await companyControl.click()
        await expect(page.getByRole('option')).toHaveText(['Acme Logistics', 'Borealis Foods'])
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-062: the offered-records read lists what a write accepts', async () => {
        expect(await offeredNames(request, 'companies', { offeredFor: 'deals.company' })).toEqual([
          'Acme Logistics',
          'Borealis Foods',
        ])
        const borealisDeal = await createRow(request, 'deals', {
          name: 'Frozen goods tender',
          company: pipeline.borealis,
        })
        expect(
          await offeredNames(request, 'contacts', {
            offeredFor: 'deals.contact',
            recordId: borealisDeal,
            values: JSON.stringify({ company: pipeline.acme }),
          })
        ).toEqual(['Priya Raman'])
        expect(await offeredNames(request, 'contacts', { offeredFor: 'deals.contact' })).toEqual([])
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-055: a company outside the view is refused, an older link kept', async () => {
        const dealId = await createRow(request, 'deals', {
          name: 'Warehouse automation',
          company: pipeline.borealis,
        })
        const refused = await request.post('/api/tables/deals/records', {
          data: { fields: { name: 'Uniform restock', company: pipeline.churned } },
        })
        expect(refused.status()).toBe(400)
        await signIn(ADMIN)
        await request.patch(`/api/tables/companies/records/${pipeline.borealis}`, {
          data: { fields: { status: 'churned' } },
        })
        await signIn(MEMBER)
        expect(
          (
            await request.patch(`/api/tables/deals/records/${dealId}`, {
              data: { fields: { name: 'Warehouse automation, phase 2' } },
            })
          ).status()
        ).toBe(200)
        expect((await storedLinks(request, dealId)).company).toBe(pipeline.borealis)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-056: a contact must belong to the deal company', async () => {
        const mismatched = await request.post('/api/tables/deals/records', {
          data: {
            fields: {
              name: 'Fleet telematics',
              company: pipeline.acme,
              contact: pipeline.borealisContact,
            },
          },
        })
        expect(mismatched.status()).toBe(400)
        await createRow(request, 'deals', {
          name: 'Fleet telematics',
          company: pipeline.acme,
          contact: pipeline.acmeContact,
        })
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-057: a company she may not read answers as a missing one', async () => {
        const missing = await request.patch(`/api/tables/deals/records/${pickerDeal}`, {
          data: { fields: { company: '987654' } },
        })
        const hidden = await request.patch(`/api/tables/deals/records/${pickerDeal}`, {
          data: { fields: { company: pipeline.boardOnly } },
        })
        expect(hidden.status()).toBe(missing.status())
        expect(await hidden.json()).toEqual(await missing.json())
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-069: a duplicate leaves out a link that left the selection', async () => {
        const dealId = await createRow(request, 'deals', {
          name: 'Dock scheduling',
          company: pipeline.acme,
        })
        await signIn(ADMIN)
        await request.patch(`/api/tables/companies/records/${pipeline.acme}`, {
          data: { fields: { status: 'churned' } },
        })
        await signIn(MEMBER)
        const duplicated = await request.post(`/api/tables/deals/records/${dealId}/duplicate`, {
          data: {},
        })
        expect(duplicated.status()).toBe(201)
        const copy = (await duplicated.json()) as { id: string }
        expect((await storedLinks(request, String(copy.id))).company).toBeNull()
        expect((await storedLinks(request, dealId)).company).toBe(pipeline.acme)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-058: validate refuses a selection naming a missing view', async () => {
        expect((await validateApp(salesPipelineApp)).exitCode).toBe(0)
        const refused = await validateApp(
          withDealFields([companyLink({ view: 'enterprise_accounts' })])
        )
        expect(refused.exitCode).toBe(1)
        expect(refused.output).toContain(
          'deals.company: selection.view "enterprise_accounts" is not a view of "companies"'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-059: validate refuses a masked compared field', async () => {
        const maskedCompanies = {
          ...companiesTable,
          fields: [
            ...companiesTable.fields,
            { id: 4, name: 'bank_account', type: 'single-line-text' },
          ],
          dataProtection: [{ detect: 'iban', fields: ['bank_account'], action: 'mask' }],
        }
        await expectRefused(
          {
            ...salesPipelineApp,
            tables: [
              maskedCompanies,
              contactsTable,
              dealsWithPayoutAccount(
                companyLink({
                  filter: { field: 'bank_account', operator: 'startsWith', value: 'FR76' },
                })
              ),
            ],
          } as unknown as AppEncoded,
          'deals.company: selection compares "companies.bank_account", which the role "member" may write this link but reads only masked'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-060: validate refuses a view sorting by a hidden field', async () => {
        await expectRefused(
          {
            ...salesPipelineApp,
            tables: [
              {
                ...companiesTable,
                fields: [...companiesTable.fields, { id: 4, name: 'revenue', type: 'number' }],
                permissions: {
                  ...companiesTable.permissions,
                  fields: [{ field: 'revenue', read: ['admin'], write: ['admin'] }],
                },
                views: [
                  { ...companiesTable.views[0], sorts: [{ field: 'revenue', direction: 'desc' }] },
                ],
              },
              contactsTable,
              dealsTable,
            ],
          } as unknown as AppEncoded,
          'deals.company: selection.view "active_companies" sorts by "companies.revenue", which the role "member" may write this link without being allowed to read'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-061: validate refuses a selection on a two-way many-to-many link', async () => {
        await expectRefused(
          {
            ...salesPipelineApp,
            tables: [
              {
                ...companiesTable,
                fields: [
                  ...companiesTable.fields,
                  {
                    id: 5,
                    name: 'partner_deals',
                    type: 'relationship',
                    relatedTable: 'deals',
                    relationType: 'many-to-many',
                    reciprocalField: 'partners',
                  },
                ],
              },
              contactsTable,
              {
                ...dealsTable,
                fields: [
                  ...dealsTable.fields,
                  {
                    id: 4,
                    name: 'partners',
                    type: 'relationship',
                    relatedTable: 'companies',
                    relationType: 'many-to-many',
                    displayField: 'name',
                    reciprocalField: 'partner_deals',
                    selection: { view: 'active_companies' },
                  },
                ],
              },
            ],
          } as unknown as AppEncoded,
          'deals.partners: selection applies to a many-to-many link no other field writes, and "companies.partner_deals" writes this one from the other side'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-068: validate refuses a form whose choices would read the record', async () => {
        expect((await validateApp(dealIntakeApp)).exitCode).toBe(0)
        const [intakeCompanies, intakeContacts] = (dealIntakeApp as { tables: readonly unknown[] })
          .tables
        await expectRefused(
          {
            ...dealIntakeApp,
            tables: [intakeCompanies, intakeContacts, dealsTable],
            forms: [
              {
                id: 1,
                name: 'deal-intake',
                title: 'Propose a deal',
                submitTo: { table: 'deals' },
                fields: [
                  { kind: 'table-field', column: 'name', label: 'Deal name' },
                  { kind: 'table-field', column: 'contact', label: 'Contact' },
                ],
                onSuccess: { type: 'message', message: 'Thank you, the deal is proposed.' },
              },
            ],
          } as unknown as AppEncoded,
          'deals.contact: selection reads $record.company, and form "deal-intake" writes this link: a form\'s choices are drawn before its answers are typed'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-071: validate counts a form whose mapping files an answer into a link as a writer', async () => {
        expect((await validateApp(mappedIntakeApp)).exitCode).toBe(0)
        const intake = (mappedIntakeApp as { forms: readonly Record<string, unknown>[] }).forms[0]!
        await expectRefused(
          {
            ...mappedIntakeApp,
            forms: [{ ...intake, submitTo: { table: 'deals', mapping: { account: 'contact' } } }],
          } as unknown as AppEncoded,
          'deals.contact: selection reads $record.company, and form "deal-intake" writes this link: a form\'s choices are drawn before its answers are typed'
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-063: the offered-records read answers one 404 and refuses values that are no object', async () => {
        await startServerWithSchema(boardHiddenApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        await seedPipeline(request)
        const boardDeal = await createRow(request, 'deals', { name: 'Board treasury review' })
        await createAuthenticatedMember(MEMBER)
        const unknownTable = await request.get('/api/tables/companies/records', {
          params: { offeredFor: 'invoices.company' },
        })
        expect(unknownTable.status()).toBe(404)
        const reference = await unknownTable.json()
        const cases: ReadonlyArray<Record<string, string>> = [
          { offeredFor: 'deals.name' },
          { offeredFor: 'contacts.company' },
          { offeredFor: 'deals.company', recordId: boardDeal },
        ]
        for (const params of cases) {
          const answer = await request.get('/api/tables/companies/records', { params })
          expect(answer.status()).toBe(404)
          expect(await answer.json()).toEqual(reference)
        }
        const malformed = await request.get('/api/tables/contacts/records', {
          params: { offeredFor: 'deals.contact', values: '["Acme"]' },
        })
        expect(malformed.status()).toBe(400)
        await createAuthenticatedViewer({ email: 'amara.okafor@northwind.example' })
        const viewer = await request.get('/api/tables/companies/records', {
          params: { offeredFor: 'deals.company' },
        })
        expect(await viewer.json()).toEqual(reference)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-064: a selection on the signed-in person offers what a write accepts', async () => {
        await startServerWithSchema(crossSellingApp, { freshDatabase: true })
        const admin = await createAuthenticatedAdmin(ADMIN)
        const member = await createAuthenticatedMember(MEMBER)
        await signIn(ADMIN)
        const acme = await createRow(request, 'companies', {
          name: 'Acme Logistics',
          status: 'active',
          visibility: 'team',
          account_manager: member.user.id,
        })
        const borealis = await createRow(request, 'companies', {
          name: 'Borealis Foods',
          status: 'active',
          visibility: 'team',
          account_manager: admin.user.id,
        })
        const dealId = await createRow(request, 'deals', { name: 'Cross-sell: cold storage' })
        await signIn(MEMBER)
        expect(await offeredNames(request, 'companies', { offeredFor: 'deals.company' })).toEqual([
          'Borealis Foods',
        ])
        const own = await request.patch(`/api/tables/deals/records/${dealId}`, {
          data: { fields: { company: acme } },
        })
        expect(own.status()).toBe(400)
        const other = await request.patch(`/api/tables/deals/records/${dealId}`, {
          data: { fields: { company: borealis } },
        })
        expect(other.status()).toBe(200)
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-065: a page carries none of the selection', async () => {
        await startServerWithSchema(limitedPipelineApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        await seedPipeline(request)
        const dealId = await createRow(request, 'deals', { name: 'Cold-chain pilot' })
        await createAuthenticatedMember(MEMBER)
        await page.goto(`/deals/${dealId}/edit`)
        await expect(page.getByLabel(/company/i)).toBeVisible()
        const html = await page.content()
        expect(html).not.toContain('active_companies')
        expect(html).not.toContain('$currentUser')
        expect(html).not.toContain('$record.')
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-066: link text, many-to-many and people conditions offer what a write accepts', async () => {
        await startServerWithSchema(accountPlanApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const member = await createAuthenticatedMember(MEMBER)
        await signIn(ADMIN)
        const logistics = await createRow(request, 'sectors', { name: 'Logistics' })
        const acme = await createRow(request, 'companies', {
          name: 'Acme Logistics',
          account_team: [member.user.id],
          sectors: [logistics],
        })
        const borealis = await createRow(request, 'companies', {
          name: 'Borealis Foods',
          account_team: [],
          sectors: [],
        })
        const meetingId = await createRow(request, 'meetings', { name: 'Quarterly review' })
        await signIn(MEMBER)
        for (const field of ['host_company', 'logistics_partner']) {
          const accepted = await request.patch(`/api/tables/meetings/records/${meetingId}`, {
            data: { fields: { [field]: acme } },
          })
          expect(accepted.status(), field).toBe(200)
          const refused = await request.patch(`/api/tables/meetings/records/${meetingId}`, {
            data: { fields: { [field]: borealis } },
          })
          expect(refused.status(), field).toBe(400)
          expect(
            await offeredNames(request, 'companies', { offeredFor: `meetings.${field}` })
          ).toEqual(['Acme Logistics'])
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-067: a hosted form offers the selection and refuses a churned company as a missing one', async () => {
        await startServerWithSchema(dealIntakeApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const intake = await seedPipeline(request)
        await request.post('/api/auth/sign-out')
        await page.goto('/forms/deal-intake')
        const html = await page.content()
        expect(html).toContain('Acme Logistics')
        expect(html).not.toContain('Cobalt Textiles')
        const missing = await request.post('/api/forms/deal-intake/submissions', {
          data: { name: 'Bulk uniforms', company: '987654' },
        })
        const churned = await request.post('/api/forms/deal-intake/submissions', {
          data: { name: 'Uniform restock', company: intake.churned },
        })
        expect(churned.status()).toBe(missing.status())
        expect(await churned.json()).toEqual(await missing.json())
      })

      await test.step('APP-TABLES-FIELD-TYPES-RELATIONSHIP-070: an answer mapped into a link is judged as a link question', async () => {
        await startServerWithSchema(mappedIntakeApp, { freshDatabase: true })
        await createAuthenticatedAdmin(ADMIN)
        const pipeline = await seedPipeline(request)
        await request.post('/api/auth/sign-out')
        const propose = (name: string, account: string) =>
          request.post('/api/forms/deal-intake/submissions', { data: { name, account } })
        expect((await propose('Fleet tracking pilot', pipeline.acme)).status()).toBe(201)
        const missing = await propose('Bulk uniforms', '987654')
        expect(missing.status()).toBe(400)
        const missingBody = await missing.json()
        for (const key of [pipeline.churned, pipeline.boardOnly]) {
          const refused = await propose('Uniform restock', key)
          expect(refused.status()).toBe(400)
          expect(await refused.json()).toEqual(missingBody)
        }
        await signIn(ADMIN)
        const deals = await request.get('/api/tables/deals/records')
        const names = (
          (await deals.json()) as { records: { fields: { name: string } }[] }
        ).records.map((record) => record.fields.name)
        expect(names).toEqual(['Fleet tracking pilot'])
      })
    }
  )
})
