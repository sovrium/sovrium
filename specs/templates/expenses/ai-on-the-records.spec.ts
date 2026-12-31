/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AiTestHelper } from '@/specs/fixtures/ai'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NADIA,
  SEED_DAY,
  TOM,
  apiAs,
  dataGrid,
  listRecords,
  recordBy,
  signIn,
  useSeededTemplate,
} from './harbourline'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: AI on the records (area AI)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-012)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, AI-03 to AI-06
 *
 * The AI that builds the spreadsheet (AI-01, AI-02) is out of scope by product
 * design and has no criterion. Each of the four rows in scope has a criterion,
 * and the regression folds them all.
 *
 * The app boots against the E2E AI mock, never a real provider.
 */

const ai = new AiTestHelper()

async function removeExpense(page: Page, url: string, merchant: string): Promise<void> {
  for (const row of (await listRecords(page.request, url, 'expenses')).filter(
    (r) => r.fields['merchant'] === merchant
  )) {
    await page.request.delete(`${url}/api/tables/expenses/records/${row.id}`)
  }
}

/** Add a 64-euro expense at `merchant` under the Travel budget line. */
async function addTravelExpense(
  page: Page,
  url: string,
  merchant: string,
  notes: string
): Promise<void> {
  const travel = await recordBy(page.request, url, 'budgets', ['category', 'Travel'])
  await page.request.post(`${url}/api/tables/expenses/records`, {
    data: { fields: { date: SEED_DAY, merchant, category: travel.id, amount: 64, notes } },
  })
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-067 — AI-03 */
async function expectAssistantAnswers(page: Page, url: string): Promise<void> {
  await ai.seedResponse('over budget', 'Travel is over budget by €34.90 this month.')
  await page.goto(`${url}/assistant`)
  const chat = page.locator('[data-component-type="ai-chat"]')
  await chat.getByTestId('chat-input').fill('Which budget line is over budget?')
  await chat.getByTestId('chat-input').press('Enter')
  await expect(chat.getByTestId('chat-messages')).toContainText('Travel is over budget')
}

/**
 * A one-page supplier invoice in PDF, its text in a real text layer, so a text
 * extraction reads it as a person would: the supplier, the amount and the date.
 */
function invoicePdf(lines: readonly string[]): Buffer {
  const text = lines
    .map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${line}) Tj ET`)
    .join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const chunks: string[] = ['%PDF-1.4\n']
  const offsets: number[] = []
  for (const [i, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(chunks.join('')))
    chunks.push(`${i + 1} 0 obj\n${body}\nendobj\n`)
  }
  const xref = Buffer.byteLength(chunks.join(''))
  chunks.push(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  )
  return Buffer.from(chunks.join(''), 'latin1')
}

/** A one-pixel PNG, standing for the photo of a till receipt. */
const RECEIPT_PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** Tom files an expense with `file` attached as its receipt, and answers its id. */
async function tomFilesWithReceipt(
  tom: APIRequestContext,
  url: string,
  merchant: string,
  file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }
): Promise<string> {
  const upload = await tom.post('/api/buckets/receipts/files', { multipart: { file } })
  expect(upload.status()).toBe(201)
  const key = ((await upload.json()) as { key: string }).key
  const office = await recordBy(tom, url, 'budgets', ['category', 'Office'])
  const created = await tom.post('/api/tables/expenses/records', {
    data: { fields: { date: SEED_DAY, merchant, category: office.id, amount: 1, receipt: key } },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/** The Read the invoice button of the expense sheet's row for `merchant`, in its Invoice column. */
const readInvoiceButton = (page: Page, merchant: string): Locator =>
  dataGrid(page)
    .getByRole('row')
    .filter({ hasText: merchant })
    .getByRole('button', { name: 'Read the invoice', exact: true })

/** APP-TEMPLATE-EXPENSES-068 — AI-04 */
async function expectInvoiceRead(page: Page, url: string): Promise<void> {
  await ai.seedResponse(
    'Atelier Typo',
    '{"supplier":"Atelier Typo","amount":120.5,"date":"2026-11-02"}'
  )
  await signIn(page, url, TOM)
  const tom = await apiAs(url, TOM)
  try {
    // Tom attaches the supplier's PDF invoice to an expense and presses Read the invoice on its row of the sheet
    const invoice = await tomFilesWithReceipt(tom, url, 'Invoice to read', {
      name: 'atelier-typo-2026-118.pdf',
      mimeType: 'application/pdf',
      buffer: invoicePdf([
        'Atelier Typo - Invoice 2026-118',
        'Date: 2026-11-02',
        'Lettering workshop for Harbourline Studio',
        'Total due: EUR 120.50',
      ]),
    })
    await page.goto(`${url}/expenses`)
    await readInvoiceButton(page, 'Invoice to read').click()
    await expect(
      page.getByText('The invoice is read. Its supplier, amount and date are now on the expense.')
    ).toBeVisible()
    // The expense now holds what the AI read from the invoice's text
    await expect
      .poll(async () => {
        const read = await tom.get(`/api/tables/expenses/records/${invoice}`)
        const { fields } = (await read.json()) as { fields: Record<string, unknown> }
        return [fields['merchant'], Number(fields['amount']), fields['date']]
      })
      .toEqual(['Atelier Typo', 120.5, '2026-11-02'])

    // A photo attached instead is refused with the reason, and nothing is filled
    const photo = await tomFilesWithReceipt(tom, url, 'Photo to read', {
      name: 'till-receipt.png',
      mimeType: 'image/png',
      buffer: RECEIPT_PHOTO,
    })
    await page.goto(`${url}/expenses`)
    await readInvoiceButton(page, 'Photo to read').click()
    await expect(
      page.getByText(
        'The invoice could not be read. It needs a PDF with text in it, and an AI provider set up for the app (AI_PROVIDER).'
      )
    ).toBeVisible()
    const after = (await (await tom.get(`/api/tables/expenses/records/${photo}`)).json()) as {
      fields: Record<string, unknown>
    }
    expect([after.fields['merchant'], Number(after.fields['amount'])]).toEqual(['Photo to read', 1])
  } finally {
    await tom.dispose()
    await signIn(page, url, NADIA)
    for (const merchant of ['Invoice to read', 'Atelier Typo', 'Photo to read']) {
      await removeExpense(page, url, merchant)
    }
  }
}

/** The AI's state for one field of one expense, as an admin reads the record. */
async function aiEntry(
  page: Page,
  url: string,
  id: string,
  field: string
): Promise<{ readonly status?: string; readonly proposal?: unknown } | undefined> {
  const read = await page.request.get(`${url}/api/tables/expenses/records/${id}`)
  return (
    (await read.json()) as {
      _aiCompute?: Record<string, { status?: string; proposal?: unknown }>
    }
  )._aiCompute?.[field]
}

/** APP-TEMPLATE-EXPENSES-069 — AI-05 */
async function expectCategoryProposedThenAccepted(page: Page, url: string): Promise<void> {
  await ai.seedResponse('Rail Europe', 'Travel')
  await ai.seedResponse('Papeterie du Port', 'Office')
  const tom = await apiAs(url, TOM)
  try {
    // Tom files a train ticket: the AI proposes its budget line, and the cell stays empty
    const travel = await recordBy(tom, url, 'budgets', ['category', 'Travel'])
    const created = await tom.post('/api/tables/expenses/records', {
      data: {
        fields: {
          date: SEED_DAY,
          merchant: 'Rail Europe',
          category: travel.id,
          amount: 64,
          notes: 'Train to Bordeaux for the client workshop',
        },
      },
    })
    expect(created.status()).toBe(201)
    const ticket = String(((await created.json()) as { id: string | number }).id)
    await expect
      .poll(async () => (await aiEntry(page, url, ticket, 'suggested_category'))?.status)
      .toBe('proposed')
    expect((await aiEntry(page, url, ticket, 'suggested_category'))?.proposal).toBe('Travel')
    const before = await recordBy(page.request, url, 'expenses', ['merchant', 'Rail Europe'])
    expect(before.fields['suggested_category'] ?? null).toBeNull()

    // Tom accepts it: the expense keeps that budget line, and nothing waits any more
    const accepted = await tom.patch(`/api/tables/expenses/records/${ticket}`, {
      data: { fields: { suggested_category: 'Travel' } },
    })
    expect(accepted.status()).toBe(200)
    const kept = await recordBy(page.request, url, 'expenses', ['merchant', 'Rail Europe'])
    expect(kept.fields['suggested_category']).toBe('Travel')
    expect((await aiEntry(page, url, ticket, 'suggested_category'))?.proposal).toBeUndefined()

    // Nadia dismisses the proposal on another expense: its cell stays empty
    const office = await recordBy(page.request, url, 'budgets', ['category', 'Office'])
    const paper = await page.request.post(`${url}/api/tables/expenses/records`, {
      data: {
        fields: {
          date: SEED_DAY,
          merchant: 'Papeterie du Port',
          category: office.id,
          amount: 18.6,
        },
      },
    })
    const paperId = String(((await paper.json()) as { id: string | number }).id)
    await expect
      .poll(async () => (await aiEntry(page, url, paperId, 'suggested_category'))?.status)
      .toBe('proposed')
    const dismissed = await page.request.post(`${url}/api/tables/expenses/proposals/dismiss`, {
      data: { field: 'suggested_category', recordIds: [paperId] },
    })
    expect(dismissed.ok()).toBe(true)
    const left = await recordBy(page.request, url, 'expenses', ['merchant', 'Papeterie du Port'])
    expect(left.fields['suggested_category'] ?? null).toBeNull()
    expect((await aiEntry(page, url, paperId, 'suggested_category'))?.proposal).toBeUndefined()
  } finally {
    await tom.dispose()
    await removeExpense(page, url, 'Rail Europe')
    await removeExpense(page, url, 'Papeterie du Port')
  }
}

/** APP-TEMPLATE-EXPENSES-070 — AI-06 */
async function expectJustificationWritten(page: Page, url: string): Promise<void> {
  await ai.seedResponse('Le Comptoir', 'Lunch with the client after the workshop.')
  await addTravelExpense(page, url, 'Le Comptoir', 'Lunch with the client')
  try {
    await expect
      .poll(async () =>
        String(
          (await recordBy(page.request, url, 'expenses', ['merchant', 'Le Comptoir'])).fields[
            'justification'
          ] ?? ''
        )
      )
      .toContain('after the workshop')
  } finally {
    await removeExpense(page, url, 'Le Comptoir')
  }
}

test.describe('US-TEMPLATE-EXPENSES-012: AI on the records', () => {
  const app = useSeededTemplate(() => ai.getEnv())

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-067: AI-03 · the template adds an Assistant page where the studio asks questions about its spending',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /assistant offers an agent over the sheets
      // WHEN: Nadia asks which budget line is over
      // THEN: the answer names Travel
      await expectAssistantAnswers(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-EXPENSES-068: AI-04 · Read the invoice, on an expense's row of the sheet, turns the supplier PDF attached to it into its supplier, amount and date, the AI reading them from the invoice's text; a photo attached instead is refused with the reason, and nothing is filled",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the expense sheet, whose Invoice column offers Read the invoice on each row with a receipt, running read-an-invoice on it
      // WHEN: Tom attaches a supplier's PDF invoice and presses the button on its row, then does the same with a photo
      // THEN: the expense takes the supplier, the amount and the date; the photo is refused with the reason and nothing is filled
      await expectInvoiceRead(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-069: AI-05 · on a new expense the AI proposes its budget line and the cell stays empty; once Tom accepts the proposal the expense keeps that budget line, and a proposal Nadia dismisses on another expense leaves its cell empty',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where suggested_category is an AI field declaring review: true
      // WHEN: Tom files a train ticket and accepts the proposal; Nadia dismisses the proposal on a stationery expense
      // THEN: the proposal waits with the cell empty, Travel is kept once accepted, and the dismissed cell stays empty
      await expectCategoryProposedThenAccepted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-070: AI-06 · the template adds a Justification field to expenses that the AI writes from the merchant and the notes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where expenses carry an AI field justification
      // WHEN: Nadia adds a client lunch
      // THEN: its justification is written
      await expectJustificationWritten(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-AI-REGRESSION: AI answers, reads and fills on the expense sheet',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-068: an invoice read from its row of the sheet', async () => {
        await expectInvoiceRead(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-067: the assistant', async () => {
        await expectAssistantAnswers(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-069: a budget line proposed and accepted', async () => {
        await expectCategoryProposedThenAccepted(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-070: a justification', async () => {
        await expectJustificationWritten(page, url)
      })
    }
  )
})
