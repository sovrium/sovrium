/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { answerReadFile, readFileParts } from '@/application/use-cases/config/config-mcp-answers'
import { ReadPartsLedger } from './mcp-read-parts'
import type { ConfigWriteOperations } from '@/application/use-cases/config/config-mcp-tool-call'

const FILE = {
  path: 'config/tables.yaml',
  content: `${'# a line of the tables file\n'.repeat(6000)}tables: []\n`,
  sha256: 'ab'.repeat(32),
}

/** A writer whose every spelling of the file answers under the one path it opens. */
const write = {
  readFile: async () => ({ kind: 'result', payload: FILE }),
} as unknown as ConfigWriteOperations

const parts = readFileParts(FILE)

/** The answer a read of part `index` gives, as the transport notes it. */
const noted = (ledger: ReadPartsLedger, index: number, asked: string) => {
  const args = { path: asked, offset: parts[index]!.start }
  ledger.note(answerReadFile({ kind: 'result', payload: FILE }, args), args)
}

describe('ReadPartsLedger', () => {
  test('refuses a file read in part, whichever spelling the read and the write used', async () => {
    expect(parts.length).toBeGreaterThan(1)
    for (const path of [FILE.path, './config/tables.yaml', 'config/desk/tables.yaml']) {
      const ledger = new ReadPartsLedger()
      noted(ledger, 0, 'Config/Tables.yaml')
      const refusal = await ledger.refusalFor(write, { path, expectedSha: FILE.sha256 })
      expect(refusal?.kind).toBe('refused')
      const upper = await ledger.refusalFor(write, {
        path,
        expectedSha: ` ${FILE.sha256.toUpperCase()}`,
      })
      expect(upper?.kind).toBe('refused')
    }
  })

  test('lets the write go on once every part was served, or when none was', async () => {
    const ledger = new ReadPartsLedger()
    const args = { path: 'config/desk/tables.yaml', expectedSha: FILE.sha256 }
    expect(await ledger.refusalFor(write, args)).toBeUndefined()
    for (const [index] of parts.entries()) noted(ledger, index, FILE.path)
    expect(await ledger.refusalFor(write, args)).toBeUndefined()
  })
})
