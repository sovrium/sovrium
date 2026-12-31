/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { GENERATED_FOLDERS } from '../lib/console-design-reference'
import {
  evaluateConsoleDesignReference,
  readConsoleDesignReference,
} from './check-console-design-reference'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-console-design-reference-check-test-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const clean = { added: [], removed: [], changed: [] }

describe('Console Design Reference Drift', () => {
  test('an absent reference passes and says how to create it, without exporting', async () => {
    const reading = await readConsoleDesignReference(scratch)
    expect(reading).toEqual({ kind: 'absent' })
    const outcome = evaluateConsoleDesignReference(reading)
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('bun run design:console')
  })

  test('a matching reference passes quietly', () => {
    const outcome = evaluateConsoleDesignReference({
      kind: 'compared',
      folders: GENERATED_FOLDERS.map((folder) => ({ folder, diff: clean })),
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('match a fresh export')
  })

  test('a drifted reference is REPORTED, never failed, with the files and the command', () => {
    const changed = Array.from({ length: 7 }, (_, index) => `page-${index}/Page.dc.html`)
    const outcome = evaluateConsoleDesignReference({
      kind: 'compared',
      folders: [
        { folder: 'design-system', diff: clean },
        { folder: 'canvas', diff: { added: ['new.css'], removed: [], changed } },
        { folder: 'prototype', diff: clean },
      ],
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('1 of 3 generated folder(s)')
    expect(outcome.report).toContain('src/admin/design/canvas/')
    expect(outcome.report).not.toContain('src/admin/design/design-system/')
    expect(outcome.report).not.toContain('src/admin/design/prototype/')
    expect(outcome.report).toContain('exported but not committed (1): new.css')
    expect(outcome.report).toContain('different bytes (7)')
    expect(outcome.report).toContain('and 2 more')
    expect(outcome.report).toContain('bun run design:console')
    expect(outcome.report).toContain('sovrium design-system import')
  })

  test('an export that cannot run is reported, never failed', () => {
    const outcome = evaluateConsoleDesignReference({ kind: 'export-failed', reason: 'exited 1' })
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('exited 1')
  })
})
