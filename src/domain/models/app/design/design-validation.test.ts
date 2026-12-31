/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '..'
import { validateAllDesignReferences } from './design-validation'

const decodeApp = Schema.decodeUnknownSync(AppSchema, { onExcessProperty: 'error' })

describe('validateAllDesignReferences — colour-role references', () => {
  test('accepts roles that name declared tokens in `design.colors`', () => {
    expect(
      validateAllDesignReferences({
        design: {
          colors: { primary: '#3b5bdb', error: '#dc3545' },
          colorRoles: { primary: { usage: 'CTA fill.' }, error: { usage: 'Failure only.' } },
        },
      })
    ).toBe(true)
  })

  test('resolves against `design.colors`, which is the one position a palette has', () => {
    expect(
      validateAllDesignReferences({
        design: {
          colors: { primary: '#3b5bdb' },
          colorRoles: { primary: { usage: 'CTA fill.' } },
        },
      })
    ).toBe(true)
  })

  test('refuses a role naming an undeclared token, and lists what IS declared', () => {
    const result = validateAllDesignReferences({
      design: {
        colors: { primary: '#3b5bdb', 'primary-fg': '#ffffff' },
        colorRoles: { 'primary-foreground': { usage: 'Text on the CTA.' } },
      },
    })

    expect(result).toContain("colour 'primary-foreground'")
    expect(result).toContain('primary-fg')
  })

  test('says so plainly when the palette is empty rather than listing nothing', () => {
    const result = validateAllDesignReferences({
      design: { colorRoles: { primary: { usage: 'CTA fill.' } } },
    })

    expect(result).toContain('No colours are declared')
  })

  test('accepts a config with no colour roles at all', () => {
    expect(validateAllDesignReferences({ design: { colors: { primary: '#3b5bdb' } } })).toBe(true)
  })
})

describe('validateAllDesignReferences — role values and ramp references', () => {
  test('a role carrying a `value` DEFINES the token, so it need not exist in the palette', () => {
    // The exemption that makes `colorRoles` usable as the home for the default
    // palette: its 40 role tokens have no `design.colors` entry at all. Without
    // this branch, the key could hold the ramps and not the roles that point at
    // them — half a palette, and the missing half is the half surfaces read.
    expect(
      validateAllDesignReferences({
        design: {
          ramps: { neutral: { '50': 'oklch(0.985 0 0)', '950': 'oklch(0.14 0 0)' } },
          colorRoles: { bg: { value: 'neutral-50', dark: 'neutral-950' } },
        },
      })
    ).toBe(true)
  })

  test('a role carrying only PROSE still has to name a declared token', () => {
    // Documentation attached to a token that does not exist renders nowhere,
    // and the cause is almost always a typo.
    const result = validateAllDesignReferences({
      design: {
        colors: { primary: '#3b5bdb' },
        colorRoles: { primry: { usage: 'CTA fill.' } },
      },
    })

    expect(result).toContain("colour 'primry'")
  })

  test('a ramp step referencing an undeclared ramp is REFUSED, naming what exists', () => {
    // An unresolved reference reaches CSS as a variable nothing defines: the
    // surface paints the initial value with no error anywhere.
    const result = validateAllDesignReferences({
      design: {
        ramps: { neutral: { '50': 'oklch(0.985 0 0)' }, info: { '50': 'neutrl-50' } },
      },
    })

    expect(result).toContain("'neutrl-50'")
    expect(result).toContain('Declared ramps: info, neutral')
  })

  test('a ramp step referencing a step the ramp does not declare is REFUSED', () => {
    const result = validateAllDesignReferences({
      design: { ramps: { neutral: { '50': 'oklch(0.985 0 0)' }, info: { '50': 'neutral-500' } } },
    })

    expect(result).toContain("'neutral-500'")
  })

  test("a role's `dark` value is checked as well as its light one", () => {
    // Both halves, because a dark value is the one an author verifies last and
    // a light-only check would let exactly that one through.
    const result = validateAllDesignReferences({
      design: {
        ramps: { neutral: { '50': 'oklch(0.985 0 0)' } },
        colorRoles: { bg: { value: 'neutral-50', dark: 'neutral-950' } },
      },
    })

    expect(result).toContain('design.colorRoles.bg.dark')
    expect(result).toContain("'neutral-950'")
  })

  test('a colour LITERAL is never read as a reference', () => {
    // Literals and references are told apart by SHAPE, so a config declaring no
    // ramps at all is untouched by this rule.
    expect(
      validateAllDesignReferences({
        design: { colorRoles: { bg: { value: 'oklch(0.985 0 0)', dark: '#0b0b0b' } } },
      })
    ).toBe(true)
  })

  test('a config with no ramps and no roles is untouched', () => {
    expect(validateAllDesignReferences({ design: {} })).toBe(true)
  })
})

describe('AppSchema — the design cross-key rules run at decode time', () => {
  test('a colour role naming an undeclared token is REFUSED by the decoder', () => {
    expect(() =>
      decodeApp({
        name: 'bad-role-app',
        design: {
          colors: { primary: '#3b5bdb' },
          colorRoles: { accent: { usage: 'Nothing points here.' } },
        },
      })
    ).toThrow(/colour 'accent'/)
  })

  test('a MALFORMED colour-role key is named, not silently swallowed', () => {
    // Why the record key is open. With a `ColorNameSchema` key, Effect v4 would
    // delete this entry during decode and `sovrium validate` would print `Valid
    // configuration` over guidance that no longer exists.
    expect(() =>
      decodeApp({
        name: 'shouty-role-app',
        design: {
          colors: { primary: '#3b5bdb' },
          colorRoles: { Primary: { usage: 'CTA fill.' } },
        },
      })
    ).toThrow(/declares 'Primary', which is not a usable key/)
  })

  test('a ramp chain that leads back to itself is refused, naming the loop in order', () => {
    expect(() =>
      decodeApp({
        name: 'looping-ramp-app',
        design: { ramps: { plum: { '500': 'berry-500' }, berry: { '500': 'plum-500' } } },
      })
    ).toThrow(/plum-500 → berry-500 → plum-500\. A step must end at a colour/)
  })

  test('an honest three-step ramp chain is accepted', () => {
    expect(() =>
      decodeApp({
        name: 'chained-ramp-app',
        design: {
          ramps: { a: { '500': 'b-500' }, b: { '500': 'c-500' }, c: { '500': '#010203' } },
          colorRoles: { accent: { value: 'a-500' } },
        },
      })
    ).not.toThrow()
  })

  test('a role with only a dark value must name a declared colour', () => {
    expect(() =>
      decodeApp({
        name: 'dark-only-role-app',
        design: { colors: { brand: '#0b6b6b' }, colorRoles: { ink: { dark: '#9fb8e8' } } },
      })
    ).toThrow(/colour 'ink'/)
  })

  test('component guidance travels with the template, so a stale key is inexpressible', () => {
    // Guidance is a property OF the template, so there is no second place
    // holding the name and nothing to leave stale. `design.components` refuses
    // a template's name as an unknown engine component type.
    const app = decodeApp({
      name: 'co-located-guidance-app',
      components: [
        {
          name: 'section-header',
          type: 'container',
          guidance: { usage: 'A titled band.' },
          children: [{ type: 'text', content: 'x' }],
        },
      ],
    })

    expect(app.components?.[0]?.guidance?.usage).toBe('A titled band.')
  })

  test('a fully coherent design config decodes clean', () => {
    const app = decodeApp({
      name: 'coherent-design-app',
      components: [
        {
          name: 'section-header',
          type: 'container',
          guidance: { usage: 'A titled band.' },
          children: [{ type: 'text', content: 'x' }],
        },
      ],
      design: {
        colors: { primary: '#3b5bdb' },
        colorRoles: { primary: { usage: 'CTA fill only.' } },
      },
    })

    expect(app.design?.colorRoles?.['primary']?.usage).toBe('CTA fill only.')
  })
})

describe('Rule 3 — `design.typeScale.steps.*.font` must name a declared font face', () => {
  test('refuses a typo, naming the step, the bad value AND the declared faces', () => {
    expect(() =>
      decodeApp({
        name: 'typo-face-app',
        design: {
          typeScale: {
            families: { title: { family: 'Bely Display' }, body: { family: 'Inter' } },
            steps: { h1: { size: '3rem', font: 'titel' } },
          },
        },
      })
    ).toThrow(/design\.typeScale\.steps\.h1\.font.*'titel'.*body, title/s)
  })

  /**
   * WHY THIS RULE EARNS ITS KEEP.
   *
   * An unresolvable face is not a visible break. The CSS generator emits
   * `--text-h1--font-family: var(--font-titel)`, which resolves to nothing and
   * falls back to the inherited family — so the heading renders at the right
   * size in the wrong face, and nothing looks broken enough to investigate.
   */
  test('accepts a face `families` actually declares', () => {
    const app = decodeApp({
      name: 'good-face-app',
      design: {
        typeScale: {
          families: { title: { family: 'Bely Display' } },
          steps: { h1: { size: '3rem', font: 'title' } },
        },
      },
    })
    expect(app.design?.typeScale?.steps?.h1?.font).toBe('title')
  })

  test('a step with no `font` at all is untouched by the rule', () => {
    const app = decodeApp({
      name: 'no-face-app',
      design: { typeScale: { steps: { body: { size: '1rem', lineHeight: 1.6 } } } },
    })
    expect(app.design?.typeScale?.steps?.body?.size).toBe('1rem')
  })

  test('says so plainly when the app declares no faces at all', () => {
    expect(() =>
      decodeApp({
        name: 'no-fonts-app',
        design: { typeScale: { steps: { h1: { size: '3rem', font: 'title' } } } },
      })
    ).toThrow(/No font categories are declared/)
  })
})

describe('validateAllDesignReferences — zone rules', () => {
  const APP_VOICE = { pronoun: 'tu', avoid: ['No exclamation marks in product chrome.'] }

  test('accepts a zone map with distinct patterns, and a real override', () => {
    expect(
      validateAllDesignReferences({
        design: {
          voice: APP_VOICE,
          zones: [
            { pattern: '/admin/*', zone: 'product' },
            {
              pattern: 'everything else',
              zone: 'marketing',
              voice: { pronoun: 'vous' },
            },
          ],
        },
      })
    ).toBe(true)
  })

  test('accepts an app with no zones at all — the key is optional', () => {
    expect(validateAllDesignReferences({ design: { voice: APP_VOICE } })).toBe(true)
  })

  test('5a — refuses a zone pronoun that merely restates the app pronoun', () => {
    // A second spelling of the same value has no way to stay the same: change
    // the app pronoun and the zone silently keeps the old one.
    const result = validateAllDesignReferences({
      design: {
        voice: APP_VOICE,
        zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'tu' } }],
      },
    })

    expect(result).not.toBe(true)
    expect(result).toContain("entry '/docs/*'")
    expect(result).toContain('already `design.voice.pronoun`')
  })

  test('5b — refuses a zone voice override when the app declares no `design.voice`', () => {
    const result = validateAllDesignReferences({
      design: {
        zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'vous' } }],
      },
    })

    expect(result).not.toBe(true)
    expect(result).toContain('the app declares no `design.voice`')
  })

  test('5c — refuses two entries claiming the same pattern', () => {
    // Entries rank by specificity, not declaration order, so duplicates are
    // equally specific and the winner is arbitrary.
    const result = validateAllDesignReferences({
      design: {
        zones: [
          { pattern: '/docs/*', zone: 'documentation' },
          { pattern: '/docs/*', zone: 'marketing' },
        ],
      },
    })

    expect(result).not.toBe(true)
    expect(result).toContain("declares the pattern '/docs/*' twice")
  })

  test('reaches the decode boundary, not just the helper', () => {
    // The rule is only real if the last `Schema.check` link actually calls it.
    expect(() =>
      decodeApp({
        name: 'zone-dup-app',
        design: {
          zones: [
            { pattern: 'everything else', zone: 'marketing' },
            { pattern: 'everything else', zone: 'product' },
          ],
        },
      })
    ).toThrow(/declares the pattern 'everything else' twice/)
  })
})

describe('Rule 3b — `design.density.byZone` must name a declared zone', () => {
  /**
   * The ladder the decode-boundary case needs. The helper cases below omit it:
   * `DesignValidationInput` projects only what the rules READ, so `steps` is
   * not a member of it — the same deliberate narrowness every sibling rule's
   * projection has.
   */
  const STEPS = {
    compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' },
    cozy: { rowY: '8px', controlH: '40px', buttonH: '32px', gap: '10px', text: '0.8125rem' },
    roomy: { rowY: '12px', controlH: '44px', buttonH: '36px', gap: '14px', text: '0.875rem' },
  } as const

  test('accepts an assignment naming declared zones', () => {
    expect(
      validateAllDesignReferences({
        design: {
          density: { byZone: { product: 'compact', marketing: 'roomy' } },
          zones: [
            { pattern: '/admin/*', zone: 'product' },
            { pattern: 'everything else', zone: 'marketing' },
          ],
        },
      })
    ).toBe(true)
  })

  test('refuses an assignment to a zone that does not exist, and lists what does', () => {
    // The failure this converts: the entry assigns a density to nothing, every
    // route keeps the step it had, and no error is raised anywhere.
    const result = validateAllDesignReferences({
      design: {
        density: { byZone: { producr: 'compact' } },
        zones: [{ pattern: '/admin/*', zone: 'product' }],
      },
    })

    expect(result).toContain("zone 'producr'")
    expect(result).toContain('product')
  })

  test('says so plainly when no zones are declared at all', () => {
    const result = validateAllDesignReferences({
      design: { density: { byZone: { product: 'compact' } } },
    })

    expect(result).toContain('No zones are declared')
  })

  test('accepts a density carrying no assignment', () => {
    expect(validateAllDesignReferences({ design: { density: {} } })).toBe(true)
  })

  test('reports a broken ZONE MAP before an unknown-zone assignment', () => {
    // Ordering matters: with two entries claiming one pattern, the zone map is
    // itself ambiguous, so an "unknown zone" message would send the author to
    // the wrong line. The duplicate must win.
    const result = validateAllDesignReferences({
      design: {
        density: { byZone: { nowhere: 'compact' } },
        zones: [
          { pattern: 'everything else', zone: 'marketing' },
          { pattern: 'everything else', zone: 'product' },
        ],
      },
    })

    expect(result).toContain("pattern 'everything else' twice")
  })

  test('reaches the decode boundary, not just the helper', () => {
    // The rule is only real if the last `Schema.check` link actually calls it.
    expect(() =>
      decodeApp({
        name: 'density-zone-app',
        design: {
          density: { steps: STEPS, byZone: { nowhere: 'compact' } },
          zones: [{ pattern: 'everything else', zone: 'marketing' }],
        },
      })
    ).toThrow(/assigns a density to zone 'nowhere'/)
  })
})

describe('validateAllDesignReferences — code token colours', () => {
  test('refuses a code role naming an undeclared colour, after the colour rules', () => {
    expect(
      validateAllDesignReferences({
        design: { colors: { clay: '#9a3b1f' }, code: { tokens: { keyword: 'moss' } } },
      })
    ).toContain('`design.code.tokens.keyword`')
  })

  test('a whole app decode refuses an illegible code role', () => {
    expect(() =>
      decodeApp({
        name: 'code-colours',
        design: { colors: { mist: '#7c8a82' }, code: { tokens: { comment: 'mist' } } },
      })
    ).toThrow(/design\.code\.tokens\.comment.*light scheme/)
  })
})

/** A ladder whose compact small-button height is the given value. */
const ladder = (compactButtonH: string, compactControlH = '40px') => ({
  compact: {
    rowY: '5px',
    controlH: compactControlH,
    buttonH: compactButtonH,
    gap: '7px',
    text: '11px',
  },
  cozy: { rowY: '12px', controlH: '48px', buttonH: '44px', gap: '8px', text: '15px' },
  roomy: { rowY: '16px', controlH: '56px', buttonH: '48px', gap: '16px', text: '17px' },
})

describe('Rule 2b — the control floors under `density.controls: scaled`', () => {
  test('refuses a `controlH` below 24px, naming the step, the member and the floor', () => {
    const result = validateAllDesignReferences({
      design: { density: { controls: 'scaled', steps: ladder('36px', '20px') } },
    })
    expect(result).not.toBe(true)
    expect(result).toContain('`design.density.steps.compact.controlH`')
    expect(result).toContain('24px')
  })

  test('accepts a `controlH` of exactly 24px', () => {
    expect(
      validateAllDesignReferences({
        design: { density: { controls: 'scaled', steps: ladder('36px', '24px') } },
      })
    ).toBe(true)
  })

  test('refuses a `buttonH` below 28px, naming the step, the member and the 28px floor', () => {
    const result = validateAllDesignReferences({
      design: { density: { controls: 'scaled', steps: ladder('26px') } },
    })
    expect(result).not.toBe(true)
    expect(result).toContain('`design.density.steps.compact.buttonH`')
    expect(result).toContain('28px')
  })

  test('accepts a `buttonH` of exactly 28px', () => {
    expect(
      validateAllDesignReferences({
        design: { density: { controls: 'scaled', steps: ladder('28px') } },
      })
    ).toBe(true)
  })

  test('reads a rem value at 16px to the rem', () => {
    expect(
      validateAllDesignReferences({
        design: { density: { controls: 'scaled', steps: ladder('1.625rem') } },
      })
    ).toContain('compact.buttonH')
    expect(
      validateAllDesignReferences({
        design: { density: { controls: 'scaled', steps: ladder('1.75rem') } },
      })
    ).toBe(true)
  })

  test('stays silent under `fixed` and when `controls` is absent', () => {
    expect(
      validateAllDesignReferences({
        design: { density: { controls: 'fixed', steps: ladder('20px') } },
      })
    ).toBe(true)
    expect(validateAllDesignReferences({ design: { density: { steps: ladder('20px') } } })).toBe(
      true
    )
  })

  test('is enforced at decode time', () => {
    expect(() =>
      decodeApp({
        name: 'under-floor',
        design: { density: { controls: 'scaled', steps: ladder('20px') } },
      })
    ).toThrow(/compact\.buttonH/)
  })
})
