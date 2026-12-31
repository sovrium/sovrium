/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  guidanceListResponseSchema,
  guidanceQuerySchema,
  guidanceRowSchema,
} from './facets-guidance'

// ---------------------------------------------------------------------------
// Guidance, split into the two registers
// ---------------------------------------------------------------------------

const rule = {
  kind: 'voice.prefer',
  index: 0,
  ordinal: '01',
  path: 'design.voice.prefer[0]',
  label: '',
  instruction: 'Lead a CTA with its verb.',
  reason: 'A verb tells the reader what happens next.',
}

describe('guidanceRowSchema', () => {
  test('accepts a two-register rule', () => {
    expect(decodeSafe(guidanceRowSchema)(rule).success).toBe(true)
  })

  test('accepts a one-sentence rule with no reason', () => {
    // ABSENT, never empty. A blank second register would draw an empty
    // paragraph under every one-line rule, and inventing a rationale to fill it
    // would be a worse lie than no second register at all.
    const { reason: _dropped, ...withoutReason } = rule
    expect(decodeSafe(guidanceRowSchema)(withoutReason).success).toBe(true)
  })

  test('accepts a colour role carrying the role it sits against', () => {
    expect(
      decodeSafe(guidanceRowSchema)({
        kind: 'colorRole',
        index: 0,
        ordinal: '01',
        path: 'design.colorRoles.primary',
        label: 'primary',
        instruction: 'The one colour a page may use to mean “act here”.',
        pairsWith: 'on-primary',
      }).success
    ).toBe(true)
  })

  test('accepts each of the three component registers as its own kind', () => {
    // Three different questions under three headings, so three kinds rather
    // than three fields — a row carrying two empty sentences would need a
    // filter in the page to avoid drawing blank ones.
    for (const kind of ['component.usage', 'component.when', 'component.dont']) {
      expect(
        decodeSafe(guidanceRowSchema)({
          kind,
          index: 0,
          ordinal: '01',
          path: `components[section-header].guidance.${kind.slice('component.'.length)}`,
          label: 'section-header',
          instruction: 'A titled band introducing a page section.',
        }).success
      ).toBe(true)
    }
  })

  test('accepts a zone override as its own kind, never merged into the house rules', () => {
    expect(
      decodeSafe(guidanceRowSchema)({
        kind: 'zone.voice.avoid',
        index: 0,
        ordinal: '01',
        path: 'design.zones[portal].voice.avoid[0]',
        label: 'portal',
        instruction: 'Never address the reader as “tu”.',
      }).success
    ).toBe(true)
  })

  test('refuses a kind outside the closed set', () => {
    // Unlike a token group, the set of kinds is named here. A caller asking for
    // `voice.forbid` has made a mistake the contract can name, and answering it
    // with zero rows would let that mistake ship as an empty table.
    expect(decodeSafe(guidanceRowSchema)({ ...rule, kind: 'voice.forbid' }).success).toBe(false)
  })

  test('refuses an unknown key', () => {
    expect(decodeSafe(guidanceRowSchema)({ ...rule, severity: 'high' }).success).toBe(false)
  })

  test('refuses a row with no instruction', () => {
    const { instruction: _dropped, ...withoutInstruction } = rule
    expect(decodeSafe(guidanceRowSchema)(withoutInstruction).success).toBe(false)
  })
})

describe('guidanceQuerySchema', () => {
  test('accepts an absent kind — every sentence the app declares', () => {
    expect(decodeSafe(guidanceQuerySchema)({}).success).toBe(true)
  })

  test('accepts one kind', () => {
    expect(decodeSafe(guidanceQuerySchema)({ kind: 'voice.avoid' }).success).toBe(true)
  })

  test('refuses a kind outside the closed set', () => {
    expect(decodeSafe(guidanceQuerySchema)({ kind: 'principles' }).success).toBe(false)
  })

  test('accepts a label, which is what a per-component card narrows on', () => {
    expect(decodeSafe(guidanceQuerySchema)({ label: 'site-header' }).success).toBe(true)
  })

  test('composes the two narrowings', () => {
    // A card wanting only "what is this for" asks for both; one wanting every
    // register asks for the label alone.
    expect(
      decodeSafe(guidanceQuerySchema)({ kind: 'component.usage', label: 'site-header' }).success
    ).toBe(true)
  })

  test('leaves the label OPEN, unlike the kind beside it', () => {
    // A label is a component name, a colour role or a zone — the operator's own
    // words, with no closed set to check against. An unknown one answers zero
    // rows at the facet rather than 400 here, matching `usageQuery.name`.
    expect(decodeSafe(guidanceQuerySchema)({ label: 'no-such-component' }).success).toBe(true)
  })

  test('still refuses a label that is not a string', () => {
    expect(decodeSafe(guidanceQuerySchema)({ label: 7 }).success).toBe(false)
  })
})

describe('the published ordinal', () => {
  test('is required, so a row template always has a position to print', () => {
    // A config page has no arithmetic and no list counter, and a
    // `components[x].guidance.usage` address carries no number to parse — so an
    // optional ordinal would be absent exactly where it is needed.
    const { index: _omitted, ...withoutIndex } = rule
    expect(decodeSafe(guidanceRowSchema)(withoutIndex).success).toBe(false)
  })

  test('is an integer, never a formatted label', () => {
    // `01` is the presentation of the ordinal, not the ordinal: publishing the
    // string would put the padding decision on the server for every reader.
    expect(decodeSafe(guidanceRowSchema)({ ...rule, index: '01' }).success).toBe(false)
    expect(decodeSafe(guidanceRowSchema)({ ...rule, index: 1.5 }).success).toBe(false)
  })
})

describe('guidanceListResponseSchema', () => {
  test('accepts the rows envelope', () => {
    expect(decodeSafe(guidanceListResponseSchema)({ items: [rule], total: 1 }).success).toBe(true)
  })

  test('accepts an app that declares nothing', () => {
    expect(decodeSafe(guidanceListResponseSchema)({ items: [], total: 0 }).success).toBe(true)
  })

  test('carries the voice preview row, declared or not', () => {
    const decode = decodeSafe(guidanceListResponseSchema)
    expect(
      decode({
        items: [],
        total: 0,
        voicePreview: [{ state: 'declared', line: 'Lead with the verb.' }],
      }).success
    ).toBe(true)
    expect(decode({ items: [], total: 0, voicePreview: [{ state: 'undeclared' }] }).success).toBe(
      true
    )
    expect(decode({ items: [], total: 0, voicePreview: [{ state: 'maybe' }] }).success).toBe(false)
  })
})

describe('the widened guidance kinds', () => {
  test.each(['imagery.principles', 'imagery.photography', 'imagery.iconSet', 'imagery.patterns'])(
    'accepts %s, which the Brand page draws and no kind carried',
    (kind) => {
      expect(decodeSafe(guidanceRowSchema)({ ...rule, kind }).success).toBe(true)
    }
  )

  test('accepts logo.misuse', () => {
    expect(decodeSafe(guidanceRowSchema)({ ...rule, kind: 'logo.misuse' }).success).toBe(true)
  })

  test('keeps the union CLOSED, so a typo is still refused by name', () => {
    expect(decodeSafe(guidanceRowSchema)({ ...rule, kind: 'imagery.photos' }).success).toBe(false)
  })
})
