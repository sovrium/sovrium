/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { sovriumExtension } from './design-system-extension-service'

const appOf = (design?: unknown, extra: Record<string, unknown> = {}) =>
  Schema.decodeSync(AppSchema)({
    name: 'harbour-ops',
    ...(design ? { design } : {}),
    ...extra,
  })

describe('sovriumExtension', () => {
  test('omits the report sections and every guidance key nobody declared', () => {
    const app = appOf()
    const extension = sovriumExtension(app, app.design, {}, [])
    expect(Object.keys(extension).sort()).toEqual(['catalogue', 'shadows'])
  })

  test('mirrors the declared guidance and carries the reports it is handed', () => {
    const app = appOf({ principles: ['Calm by default.'], voice: { prefer: ['Plain words'] } })
    const extension = sovriumExtension(
      app,
      app.design,
      { 'design.spacing.x': 'clamp(1px, 2vw, 3px)' },
      [{ path: 'design.typeScale.families.body.size', declared: '16px', reason: 'unused' }]
    )
    expect(extension['principles']).toEqual(['Calm by default.'])
    expect(extension['voice']).toEqual({ prefer: ['Plain words'] })
    expect(extension['unmappable']).toEqual({ 'design.spacing.x': 'clamp(1px, 2vw, 3px)' })
    expect(extension['inert']).toHaveLength(1)
  })

  describe('voiceLanguage', () => {
    const fr = { code: 'fr', locale: 'fr-FR', label: 'Français' }
    const en = { code: 'en', locale: 'en-GB', label: 'English' }
    const bilingual = { languages: { default: 'fr', supported: [fr, en] } }

    test('names the default language when the app declares several', () => {
      const app = appOf({ voice: { pronoun: 'tu' } }, bilingual)
      const extension = sovriumExtension(app, app.design, {}, [])
      expect(extension['voiceLanguage']).toBe('fr')
      expect(extension['voice']).toEqual({ pronoun: 'tu' })
    })

    test('a pronoun declared only on a zone is enough', () => {
      const app = appOf(
        {
          voice: { prefer: ['Plain words'] },
          zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'vous' } }],
        },
        bilingual
      )
      expect(sovriumExtension(app, app.design, {}, [])['voiceLanguage']).toBe('fr')
    })

    test('is absent with one language, with none declared, and with no pronoun', () => {
      const single = appOf(
        { voice: { pronoun: 'tu' } },
        { languages: { default: 'fr', supported: [fr] } }
      )
      const none = appOf({ voice: { pronoun: 'tu' } })
      const noPronoun = appOf({ voice: { prefer: ['Plain words'] } }, bilingual)
      for (const app of [single, none, noPronoun]) {
        expect(sovriumExtension(app, app.design, {}, [])).not.toHaveProperty('voiceLanguage')
      }
    })
  })

  test('every shadow says whether the author chose it or the platform supplied it', () => {
    const app = appOf({ elevation: { card: '0 1px 2px #0003' } })
    const shadows = sovriumExtension(app, app.design, {}, [])['shadows'] as Record<
      string,
      { value: string; provenance: string }
    >
    expect(shadows['card']).toEqual({ value: '0 1px 2px #0003', provenance: 'declared' })
    expect(Object.values(shadows).some((shadow) => shadow.provenance === 'inherited')).toBe(true)
  })

  test('component guidance is gathered off the templates and keyed by name', () => {
    const app = appOf(undefined, {
      components: [{ name: 'hero', type: 'card', guidance: { usage: 'Top of a landing page' } }],
    })
    expect(sovriumExtension(app, app.design, {}, [])['components']).toEqual({
      hero: { usage: 'Top of a landing page' },
    })
  })
})
