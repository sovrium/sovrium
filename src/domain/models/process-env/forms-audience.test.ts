/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formsAudienceRefusal, readFormsAudience } from './forms-audience'

describe('readFormsAudience', () => {
  test('unset, blank and everyone read as everyone', () => {
    expect(readFormsAudience({})).toEqual({ ok: true, audience: 'everyone' })
    expect(readFormsAudience({ SOVRIUM_FORMS_AUDIENCE: '  ' })).toEqual({
      ok: true,
      audience: 'everyone',
    })
    expect(readFormsAudience({ SOVRIUM_FORMS_AUDIENCE: 'everyone' })).toEqual({
      ok: true,
      audience: 'everyone',
    })
  })

  test('signed-in reads as signed-in', () => {
    expect(readFormsAudience({ SOVRIUM_FORMS_AUDIENCE: ' signed-in ' })).toEqual({
      ok: true,
      audience: 'signed-in',
    })
  })

  test('any other value is refused, naming the variable and its two values', () => {
    const reading = readFormsAudience({ SOVRIUM_FORMS_AUDIENCE: 'members-only' })
    expect(reading.ok).toBe(false)
    if (reading.ok) return
    expect(reading.refusal).toContain('SOVRIUM_FORMS_AUDIENCE')
    expect(reading.refusal).toContain('everyone or signed-in')
  })
})

describe('formsAudienceRefusal', () => {
  const open = ['"volunteers" (everyone may answer it)', '"seeds" (everyone may answer it)']

  test('nothing is refused without the variable, or with everyone', () => {
    expect(formsAudienceRefusal({}, open)).toBeUndefined()
    expect(formsAudienceRefusal({ SOVRIUM_FORMS_AUDIENCE: 'everyone' }, open)).toBeUndefined()
  })

  test('signed-in names every open form and the variable', () => {
    const refusal = formsAudienceRefusal({ SOVRIUM_FORMS_AUDIENCE: 'signed-in' }, open) ?? ''
    expect(refusal).toContain('SOVRIUM_FORMS_AUDIENCE')
    expect(refusal).toContain('"volunteers"')
    expect(refusal).toContain('"seeds"')
  })

  test('signed-in with no open form passes', () => {
    expect(formsAudienceRefusal({ SOVRIUM_FORMS_AUDIENCE: 'signed-in' }, [])).toBeUndefined()
  })

  test('a value the variable does not take is refused even with no open form', () => {
    expect(formsAudienceRefusal({ SOVRIUM_FORMS_AUDIENCE: 'yes' }, [])).toContain(
      'everyone or signed-in'
    )
  })
})
