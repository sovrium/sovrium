/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RUN_STATUS_LABELS } from './automation-run-status'
import {
  RUN_STATUS_LABEL_KEYS,
  localizeRunRecordInLanguage,
} from './automation-run-status-language'

const french: Readonly<Record<string, string>> = {
  'admin.automations.runs.status.skipped': 'Ignorée',
  'admin.automations.runs.step.filtered': 'Filtrée',
}
const translate = (key: string): string | undefined => french[key]
const RUN = '/api/admin/automations/runs/:runId'
const localize = (
  record: Readonly<Record<string, unknown>>,
  translator?: (key: string) => string | undefined
): Readonly<Record<string, unknown>> => localizeRunRecordInLanguage(RUN, record, translator)

describe('localizeRunRecordInLanguage', () => {
  test('every labelled status has a translation key', () => {
    expect(Object.keys(RUN_STATUS_LABEL_KEYS).toSorted()).toEqual(
      Object.keys(RUN_STATUS_LABELS).toSorted()
    )
  })

  test('relabels the run and its steps in the reader’s language', () => {
    expect(
      localizeRunRecordInLanguage(
        RUN,
        { status: 'skipped', steps: [{ name: 'onlyPremium', status: 'filtered' }] },
        translate
      ) as Readonly<Record<string, unknown>>
    ).toEqual({
      status: 'Ignorée',
      'status.raw': 'skipped',
      steps: [{ name: 'onlyPremium', status: 'Filtrée', 'status.raw': 'filtered' }],
    })
  })

  test('keeps the English label for a key the app does not translate, or with no translator', () => {
    expect(localize({ status: 'completed' }, translate)).toEqual({
      status: 'Success',
      'status.raw': 'completed',
    })
    expect(localize({ status: 'skipped' })).toEqual({
      status: 'Skipped',
      'status.raw': 'skipped',
    })
  })

  test('keeps an unlabelled engine status under status.raw too, so a gate on it always matches', () => {
    expect(localize({ status: 'brand-new' }, translate)).toEqual({
      status: 'brand-new',
      'status.raw': 'brand-new',
    })
  })

  test('leaves another endpoint’s record as it arrived', () => {
    const record = { status: 'skipped' }
    expect(localizeRunRecordInLanguage('/api/admin/mcp/tools', record, translate)).toBe(record)
  })
})
