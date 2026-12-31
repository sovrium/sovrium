/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { surveyLines, type OrganizationSurvey } from './report'

const survey: OrganizationSurvey = {
  organizations: [],
  unassigned: [],
  mismatches: undefined,
}

describe('surveyLines', () => {
  test('an app with none says how to open one', () => {
    expect(surveyLines(undefined, survey)).toEqual([
      'No organisation yet. Open one with `sovrium organizations create <name> --owner <email>`.',
    ])
  })

  test('what needs an act follows the organisations', () => {
    const lines = surveyLines('customers', {
      ...survey,
      unassigned: [{ table: 'projects', count: 1 }],
      mismatches: {
        withoutRecord: { shown: [{ id: 'o1', name: 'Nord' }], total: 3 },
        withoutOrganization: { shown: ['7'], total: 1 },
      },
    })
    expect(lines.slice(1)).toEqual([
      'Records of no organisation (`sovrium organizations assign <id>` gives them to one):',
      '  projects: 1 record',
      '3 organisations with no record in customers:',
      '  o1  Nord',
      '  and 2 more',
      '1 record of customers with no organisation:',
      '  record 7',
    ])
  })
})
