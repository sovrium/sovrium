/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormAccessGates } from './form-access-gate-validation'

const formWith = (access: Record<string, unknown>) => ({
  forms: [{ name: 'volunteers', access: access as never }],
})

describe('validateFormAccessGates', () => {
  test('accepts one well-formed list and a well-formed expiry', () => {
    expect(
      validateFormAccessGates(
        formWith({
          require: ['member', 'contractor'],
          countries: { allow: ['GB', 'FR'] },
          expires: [{ role: 'contractor', on: '2026-12-31' }],
        })
      )
    ).toEqual([])
  })

  test('refuses both lists, neither, and a code that is not assigned, naming the form', () => {
    const [both] = validateFormAccessGates(
      formWith({ require: 'all', countries: { block: ['SE'], allow: ['FR'] } })
    )
    expect(both).toContain('volunteers')
    expect(validateFormAccessGates(formWith({ require: 'all', countries: {} }))).toHaveLength(1)
    const [unassigned] = validateFormAccessGates(
      formWith({ require: 'all', countries: { block: ['UK'] } })
    )
    expect(unassigned).toContain('"UK"')
  })

  test('refuses an expiry beside a require that is no role list, an unlisted role, a role twice and a day that does not exist', () => {
    expect(
      validateFormAccessGates(
        formWith({ require: 'all', expires: [{ role: 'contractor', on: '2026-12-31' }] })
      )[0]
    ).toContain('access.expires')
    expect(
      validateFormAccessGates(
        formWith({ require: ['member'], expires: [{ role: 'contractor', on: '2026-12-31' }] })
      )[0]
    ).toContain('"contractor"')
    expect(
      validateFormAccessGates(
        formWith({
          require: ['contractor'],
          expires: [
            { role: 'contractor', on: '2026-12-31' },
            { role: 'contractor', on: '2027-06-30' },
          ],
        })
      )[0]
    ).toContain('twice')
    expect(
      validateFormAccessGates(
        formWith({ require: ['contractor'], expires: [{ role: 'contractor', on: '2026-13-45' }] })
      )[0]
    ).toContain('2026-13-45')
  })
})
