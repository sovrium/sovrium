/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'

/**
 * `sovrium seed` is the one writer a table's business rules do not bind: it
 * writes through the record programs directly, BELOW the write orchestrations
 * that call the rules' door (`business-rule-gate.ts`). These checks keep it
 * there — a seeder routed through an orchestration would refuse the very
 * fixtures (a paid invoice, a validated order) a rule protects.
 */
const source = async () =>
  [
    await Bun.file(new URL('./write.ts', import.meta.url)).text(),
    await Bun.file(new URL('./create-rows.ts', import.meta.url)).text(),
    await Bun.file(new URL('./upsert-rows.ts', import.meta.url)).text(),
  ].join('\n')

describe('seed writes below the business rules', () => {
  test('writes through the record programs, never an orchestration or a write road', async () => {
    const text = await source()
    expect(text).toContain("from '@/application/use-cases/tables/write-record-programs'")
    expect(text).toContain("from '@/application/use-cases/tables/batch-operations'")
    expect(text).not.toMatch(/record-(create|update|delete|batch)-orchestration|record-write-roads/)
    expect(text).not.toContain('business-rule-gate')
  })

  test('the record programs it calls do not judge the rules themselves', async () => {
    const programs = await Bun.file(
      new URL('../../../application/use-cases/tables/write-record-programs.ts', import.meta.url)
    ).text()
    const batch = await Bun.file(
      new URL('../../../application/use-cases/tables/batch-operations.ts', import.meta.url)
    ).text()
    expect(programs).not.toContain('authorizeBusinessRules')
    expect(batch).not.toContain('authorizeBusinessRules')
  })
})
