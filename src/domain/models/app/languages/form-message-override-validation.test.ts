/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormMessageOverrides } from './form-message-override-validation'
import type { Languages } from './language'

const withFrench = (translations: Record<string, string>) =>
  ({
    default: 'fr',
    supported: [{ code: 'fr', label: 'Français' }],
    translations: { fr: translations },
  }) as unknown as Languages

describe('validateFormMessageOverrides', () => {
  test('accepts a known key keeping to its placeholders, or leaving them out', () => {
    expect(
      validateFormMessageOverrides(
        withFrench({
          'sovrium.form.aboveMaxNamed': 'Pas plus de {max} pour {label}',
          'sovrium.form.requiredNamed': 'Ce champ manque',
        })
      )
    ).toEqual([])
  })

  test('refuses an unknown key, naming the language, the key and the nearest known key', () => {
    const [refusal] = validateFormMessageOverrides(
      withFrench({ 'sovrium.form.requird': 'Champ à remplir' })
    )
    expect(refusal).toContain('fr')
    expect(refusal).toContain("'sovrium.form.requird'")
    expect(refusal).toContain("'sovrium.form.required'")
  })

  test('refuses a placeholder the message does not take, naming it', () => {
    const [refusal] = validateFormMessageOverrides(
      withFrench({ 'sovrium.form.requiredNamed': 'Merci de renseigner {column}' })
    )
    expect(refusal).toContain('sovrium.form.requiredNamed')
    expect(refusal).toContain('{column}')
  })

  test('leaves other prefixes and bare keys alone', () => {
    expect(
      validateFormMessageOverrides(
        withFrench({ 'sovrium.datatable.zzz': 'x', 'form.requird': 'y' })
      )
    ).toEqual([])
  })
})
