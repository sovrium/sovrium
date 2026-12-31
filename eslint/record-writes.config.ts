/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The single record write road (DEC-396): no road writes a record quietly.
 *
 * Two `sovrium/*` rules hold the two layers under the record orchestrations
 * shut, so a write can only reach the database through an orchestration that
 * fires the record's webhooks and automations:
 *
 * - `sovrium/no-raw-record-write-import` — the raw write PROGRAMS
 *   (`createRecordProgram`, `batchCreateProgram`, …) are importable only by
 *   the orchestration that wraps each one, and by the seed writer, the named
 *   silent exception.
 * - `sovrium/no-direct-record-repository-write` — the REPOSITORY write methods
 *   (`TableRepository.createRecord`, `BatchRepository.upsert`, …) are callable
 *   only from the modules that define the raw programs and from the
 *   repository implementations.
 *
 * Each rule carries its own allowlist and exemptions; this file states only
 * WHERE they apply. Every file under `src/` except tests: a unit test that
 * drives a raw program against a fixture writes nothing a subscriber could
 * miss. There is no baseline.
 *
 * NO `plugins` KEY — see `eslint/rules/plugin.ts`.
 */

import type { Linter } from 'eslint'

export default [
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-raw-record-write-import': 'error',
      'sovrium/no-direct-record-repository-write': 'error',
    },
  },
] satisfies Linter.Config[]
