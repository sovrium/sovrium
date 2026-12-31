/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { planTableEdits } from './match-edits'
import type { CliExit } from '@/cli/runtime/run-command'

const CHANGE = {
  table: 'companies',
  position: 0,
  fields: [{ id: 3, name: 'staff', type: 'integer' }],
  options: [{ field: 'status', options: ['Paused'] }],
  lifted: [{ field: 'status', rule: 'required' as const }],
}
const TABLE = {
  id: 1,
  name: 'companies',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'status', type: 'single-select', options: ['Customer'], required: true },
  ],
}

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sovrium-match-edits-'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

/** The table's file once the change is made. */
const changed = async (name: string, text: string): Promise<string> => {
  const path = join(dir, name)
  await writeFile(path, text, 'utf-8')
  const texts = await planTableEdits(join(dir, 'app.yaml'), new Map([['tables[0]', path]]), [
    CHANGE,
  ])
  return texts.get(path) ?? ''
}

describe('planTableEdits', () => {
  test('writes a table kept in a JSON file back as JSON, in its own layout', async () => {
    const wanted = {
      ...TABLE,
      fields: [
        TABLE.fields[0],
        { ...TABLE.fields[1], options: ['Customer', 'Paused'], required: false },
        ...CHANGE.fields,
      ],
    }
    await writeFile(join(dir, 'app.yaml'), 'name: app\n', 'utf-8')
    const spread = await changed('spread.json', `${JSON.stringify(TABLE, undefined, 4)}\n`)
    expect(spread).toBe(`${JSON.stringify(wanted, undefined, 4)}\n`)
    expect(await changed('line.json', JSON.stringify(TABLE))).toBe(JSON.stringify(wanted))
  })

  test('refuses a table whose fields are written twice, naming the lines and what to change', async () => {
    const twice = `name: companies\nfields:\n  - { id: 1, name: name }\nfields:\n  - { id: 2, name: status, options: [a] }\n`
    const refusal = await changed('twice.yaml', twice).catch(
      (stop: unknown) => (stop as CliExit).stderr ?? ''
    )
    expect(refusal).toContain('`fields` is written twice, on lines 2 and 4')
    expect(refusal).toContain('Merge the two, then import again.')
  })
})
