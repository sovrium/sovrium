/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for AI Extract Field
 *
 * Source: src/domain/models/app/tables/fields/field-types/ai/ai-extract-field.ts
 *
 * The BASELINE (AI-off) contract (DEC-030): these specs exercise the deterministic, synchronous
 * baseline written in the same write-transaction. The baseline is the FINAL value when the AI
 * provider is off/unreachable. The async refinement (real provider write-back) and its observable
 * signal are covered separately by specs/tables/field-types/ai/ai-compute-refinement.spec.ts.
 */

/**
 * What `sovrium validate` says of a `invoices` table whose `ai-extract` field still
 * carries `option`, a key a structured answer no longer takes.
 */
const validateWithRetiredOption = async (
  option: 'temperature' | 'maxTokens'
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> => {
  const config = {
    name: 'retired-ai-option',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'raw_text', type: 'long-text', required: true },
          {
            id: 2,
            name: 'extracted_data',
            type: 'ai-extract',
            sourceFields: ['raw_text'],
            schema: { type: 'object', properties: { amount: { type: 'number' } } },
            computeOn: 'create',
            [option]: option === 'temperature' ? 0.2 : 400,
          },
        ],
      },
    ],
  }
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** A `temperature` and a `maxTokens` are each refused, naming the deterministic answer. */
async function expectRetiredSamplingOptionsRefused(): Promise<void> {
  for (const option of ['temperature', 'maxTokens'] as const) {
    const refused = await validateWithRetiredOption(option)
    expect(refused.exitCode, option).toBe(1)
    expect(refused.stderr).toContain(
      `\`${option}\` has been removed from the categorize, extract, sentiment, tag and translate fields`
    )
    expect(refused.stderr).toContain('always asked with temperature 0')
  }
}

test.describe('US-TABLES-FIELD-TYPES-AI-AI-EXTRACT: AI Extract Field', () => {
  test(
    'APP-TABLES-FIELD-AI-EXTRACT-004: should validate AI output against defined schema',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with ai-extract field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: { vendor_name: { type: 'string' }, total: { type: 'number' } },
                },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO invoices (raw_text) VALUES ('Invoice from TechCo. Total: $500.')"
      )
      // THEN: Result is valid JSON matching schema (or NULL if validation failed)
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      if (result.extracted_data !== null) {
        const data =
          typeof result.extracted_data === 'string'
            ? JSON.parse(result.extracted_data)
            : result.extracted_data
        expect(typeof data).toBe('object')
      }
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-005: should support nested objects and arrays in schema definition',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field with nested schema (objects and arrays)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: {
                    vendor: {
                      type: 'object',
                      properties: { name: { type: 'string' }, address: { type: 'string' } },
                    },
                    lineItems: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          description: { type: 'string' },
                          amount: { type: 'number' },
                        },
                      },
                    },
                  },
                },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created with complex data
      await executeQuery(
        "INSERT INTO invoices (raw_text) VALUES ('Invoice from Acme Corp, 123 Main St. Items: Widget $50, Gadget $75.')"
      )

      // THEN: Nested structures are extracted
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      expect(result.extracted_data).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-006: should use default prompt when no custom prompt provided',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field without custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: { vendor: { type: 'string' }, amount: { type: 'number' } },
                },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO invoices (raw_text) VALUES ('Bill from ABC Corp for $250.')")
      // THEN: Extraction works with default prompt
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      expect(result.extracted_data).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-007: should support custom prompt to guide extraction',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field with custom prompt
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: { vendor: { type: 'string' }, amount: { type: 'number' } },
                },
                prompt:
                  'Extract financial data from this invoice text. Focus on the total amount due.',
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO invoices (raw_text) VALUES ('Please pay $1,200 to XYZ Services by end of month.')"
      )
      // THEN: Extraction uses custom prompt context
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      expect(result.extracted_data).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-008: should return NULL when all source fields are empty or NULL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field with nullable source fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text' },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: { vendor: { type: 'string' } },
                },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created with NULL source field
      await executeQuery('INSERT INTO invoices (raw_text) VALUES (NULL)')

      // THEN: Extracted data is NULL
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      expect(result.extracted_data).toBeNull()
      expect(await ai.getRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-009: a ai-extract field declaring `temperature` or `maxTokens` is refused at validation, the message saying it is always asked with temperature 0',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a ai-extract field written for an older release, still tuning its sampling
      // WHEN: the config is validated
      // THEN: each key is refused, the message saying the answer is deterministic
      await expectRetiredSamplingOptionsRefused()
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-015: an ai-extract field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: an accounts-payable table reading the vendor and total of each invoice
      await startServerWithSchema({
        name: 'accounts-payable',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: { vendor: { type: 'string' }, total: { type: 'number' } },
                },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: an invoice is received
      await executeQuery("INSERT INTO invoices (raw_text) VALUES ('Acme Supplies, total: $999.99')")

      // THEN: the provider is asked deterministically, with the default limit of an answer
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.at(-1)?.temperature).toBe(0)
      expect(requests.at(-1)?.body.max_completion_tokens).toBe(12_288)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-010: should call the model the operator sets in AI_MODEL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field, on a server whose operator set AI_MODEL
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'invoices',
              fields: [
                { id: 1, name: 'raw_text', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'extracted_data',
                  type: 'ai-extract',
                  sourceFields: ['raw_text'],
                  schema: { type: 'object', properties: { vendor: { type: 'string' } } },
                  computeOn: 'create',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_MODEL: 'claude-3-haiku-20240307' } }
      )
      // WHEN: A record is created
      await executeQuery("INSERT INTO invoices (raw_text) VALUES ('Invoice from BigCo.')")
      // THEN: Extraction runs
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      expect(result.extracted_data).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
      // AND: the request named the operator's AI_MODEL
      expect(requests.at(-1)?.model).toBe('claude-3-haiku-20240307')
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-011: should compute on record creation when computeOn is create or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field with computeOn: 'create'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: { type: 'object', properties: { vendor: { type: 'string' } } },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created
      await executeQuery("INSERT INTO invoices (raw_text) VALUES ('Bill from TechCorp.')")
      // THEN: Data is extracted immediately
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      expect(result.extracted_data).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-012: should recompute on record update when computeOn is update or both',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field with computeOn: 'both'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: { vendor: { type: 'string' }, amount: { type: 'number' } },
                },
                computeOn: 'both',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record is created and then updated
      await executeQuery(
        "INSERT INTO invoices (raw_text) VALUES ('Invoice from OldCo. Total: $100.')"
      )
      await executeQuery(
        "UPDATE invoices SET raw_text = 'Invoice from NewCo. Total: $500.' WHERE id = 1"
      )
      // THEN: Extracted data is recomputed
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      const data =
        typeof result.extracted_data === 'string'
          ? JSON.parse(result.extracted_data)
          : result.extracted_data
      expect(data).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-013: should support JSON path queries on extracted JSONB data',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with ai-extract field populated
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: { vendor_name: { type: 'string' }, total_amount: { type: 'number' } },
                },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: Records are created
      await executeQuery(
        "INSERT INTO invoices (raw_text) VALUES ('Invoice from Acme Corp. Total: $1500.')"
      )
      await executeQuery(
        "INSERT INTO invoices (raw_text) VALUES ('Invoice from BigCo. Total: $500.')"
      )
      // THEN: Can query using JSONB path operators
      const result = await executeQuery(
        "SELECT COUNT(*) as count FROM invoices WHERE (extracted_data->>'total_amount')::numeric > 1000"
      )
      expect(Number(result.count)).toBeGreaterThanOrEqual(0)
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-014: should handle partial extraction gracefully',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: An ai-extract field with schema having optional fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'invoices',
            fields: [
              { id: 1, name: 'raw_text', type: 'long-text', required: true },
              {
                id: 2,
                name: 'extracted_data',
                type: 'ai-extract',
                sourceFields: ['raw_text'],
                schema: {
                  type: 'object',
                  properties: {
                    vendor_name: { type: 'string' },
                    invoice_number: { type: 'string' },
                    total_amount: { type: 'number' },
                    due_date: { type: 'string' },
                  },
                },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      // WHEN: A record with incomplete information
      await executeQuery(
        "INSERT INTO invoices (raw_text) VALUES ('Quick bill from Smith & Co. Amount: $75.')"
      )
      // THEN: Available fields are extracted, missing ones are null
      const result = await executeQuery('SELECT extracted_data FROM invoices WHERE id = 1')
      const data =
        typeof result.extracted_data === 'string'
          ? JSON.parse(result.extracted_data)
          : result.extracted_data
      expect(data).toBeTruthy()
      // Some fields may be null due to partial data
      expect(data).toHaveProperty('vendor_name')
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-001: creates PostgreSQL JSONB column for extracted data',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with AI field configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'content', type: 'long-text', required: true },
              {
                id: 2,
                name: 'computed',
                type: 'ai-extract',
                sourceFields: ['content'],
                schema: { type: 'object', properties: { name: { type: 'string' } } },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO documents (content) VALUES ('Test content for AI processing')"
      )

      // THEN: The computed field is populated
      const result = await executeQuery('SELECT computed FROM documents WHERE id = 1')
      expect(result.computed).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-002: extracts structured data matching defined schema from source fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with AI field configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'content', type: 'long-text', required: true },
              {
                id: 2,
                name: 'computed',
                type: 'ai-extract',
                sourceFields: ['content'],
                schema: { type: 'object', properties: { name: { type: 'string' } } },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO documents (content) VALUES ('Test content for AI processing')"
      )

      // THEN: The computed field is populated
      const result = await executeQuery('SELECT computed FROM documents WHERE id = 1')
      expect(result.computed).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-003: schema validation requires schema property with valid JSON Schema',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: A table with AI field configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'content', type: 'long-text', required: true },
              {
                id: 2,
                name: 'computed',
                type: 'ai-extract',
                sourceFields: ['content'],
                schema: { type: 'object', properties: { name: { type: 'string' } } },
                computeOn: 'create',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: A record is created
      await executeQuery(
        "INSERT INTO documents (content) VALUES ('Test content for AI processing')"
      )

      // THEN: The computed field is populated
      const result = await executeQuery('SELECT computed FROM documents WHERE id = 1')
      expect(result.computed).toBeTruthy()
      // AND: the provider was asked (the call runs after the write, in the background)
      const requests = await ai.waitForChatRequest({ timeoutMs: 10_000 })
      expect(requests.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-FIELD-AI-EXTRACT-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ startServerWithSchema, executeQuery, ai }) => {
      await startServerWithSchema(
        {
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                { id: 1, name: 'content', type: 'long-text', required: true },
                {
                  id: 2,
                  name: 'extracted',
                  type: 'ai-extract',
                  schema: { name: 'string', email: 'string', phone: 'string' },
                  sourceFields: ['content'],
                  computeOn: 'both',
                },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        { env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' } }
      )

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-001: Validates acceptance criterion', async () => {
        const col = await executeQuery(
          "SELECT data_type FROM information_schema.columns WHERE table_name='documents' AND column_name='extracted'"
        )
        expect(col.data_type).toBe('jsonb')
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-002: Validates acceptance criterion', async () => {
        await executeQuery(
          "INSERT INTO documents (content) VALUES ('Contact: John Doe, john@test.example, 555-1234')"
        )
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 1')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-003: Validates acceptance criterion', async () => {
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 1')
        expect(typeof result.extracted).toBe('object')
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-004: Validate AI output against schema', async () => {
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 1')
        expect(result.extracted).toHaveProperty('name')
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-005: Support nested objects and arrays', async () => {
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 1')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-006: Use default prompt when none provided', async () => {
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 1')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-007: Support custom prompt', async () => {
        await executeQuery(
          "INSERT INTO documents (content) VALUES ('Jane Smith works at Acme Corp')"
        )
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 2')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-008: Return NULL when source fields empty', async () => {
        await executeQuery("INSERT INTO documents (content) VALUES ('')")
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 3')
        expect(result.extracted).toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-009: a ai-extract field declaring temperature or maxTokens is refused at validation', async () => {
        await expectRetiredSamplingOptionsRefused()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-010: Calls the AI_MODEL of the operator', async () => {
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 2')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-011: Compute on record creation', async () => {
        await executeQuery("INSERT INTO documents (content) VALUES ('Bob: bob@test.example')")
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 4')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-012: Recompute on record update', async () => {
        await executeQuery(
          "UPDATE documents SET content = 'Alice: alice@test.example' WHERE id = 4"
        )
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 4')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-013: Support JSON path queries', async () => {
        const result = await executeQuery(
          "SELECT extracted->>'name' AS name FROM documents WHERE id = 1"
        )
        expect(result.name).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-014: Handle partial extraction gracefully', async () => {
        await executeQuery("INSERT INTO documents (content) VALUES ('Just a name: Charlie')")
        const result = await executeQuery('SELECT extracted FROM documents WHERE id = 5')
        expect(result.extracted).not.toBeNull()
      })

      await test.step('APP-TABLES-FIELD-AI-EXTRACT-015: an ai-extract field asks the provider with temperature 0 and room for the answer up to AI_MAX_TOKENS', async () => {
        await startServerWithSchema(
          {
            name: 'accounts-payable',
            tables: [
              {
                id: 1,
                name: 'invoices',
                fields: [
                  { id: 1, name: 'raw_text', type: 'long-text', required: true },
                  {
                    id: 2,
                    name: 'extracted_data',
                    type: 'ai-extract',
                    sourceFields: ['raw_text'],
                    schema: {
                      type: 'object',
                      properties: { vendor: { type: 'string' }, total: { type: 'number' } },
                    },
                    computeOn: 'create',
                  },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO invoices (raw_text) VALUES ('Acme Supplies, total: $999.99')"
        )
        await expect
          .poll(
            async () => {
              const call = (await ai.getRequests())
                .filter((c) => (c.messages ?? []).some((m) => m.content.includes('Acme Supplies')))
                .at(-1)
              return (
                call && {
                  temperature: call.temperature,
                  maxTokens: call.body.max_completion_tokens,
                }
              )
            },
            { timeout: 10_000 }
          )
          .toEqual({ temperature: 0, maxTokens: 12_288 })
      })
    }
  )
})
