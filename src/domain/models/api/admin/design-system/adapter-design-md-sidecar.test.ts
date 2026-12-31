/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { designMdSidecarSchema } from './adapter-design-md-sidecar'

/** The version 2 sidecar the format documents, transcribed. */
const FORMAT_SAMPLE = {
  schemaVersion: 2,
  generatedAt: '2026-11-02T09:00:00Z',
  title: 'Design System: Atelier',
  extensions: {
    colorMeta: {
      primary: {
        role: 'primary',
        displayName: 'Editorial Magenta',
        canonical: 'oklch(60% 0.25 350)',
        tonalRamp: ['oklch(20% 0.1 350)', 'oklch(90% 0.05 350)'],
      },
    },
    typographyMeta: { display: { displayName: 'Display', purpose: 'Hero headlines only.' } },
    shadows: [
      { name: 'ambient-low', value: '0 4px 24px rgba(0,0,0,0.12)', purpose: 'Hover glow.' },
    ],
    motion: [{ name: 'ease-standard', value: 'cubic-bezier(0.4, 0, 0.2, 1)' }],
    breakpoints: [{ name: 'sm', value: '640px' }],
  },
  components: [
    {
      name: 'Primary Button',
      kind: 'button',
      refersTo: 'button-primary',
      description: 'The one action of a form.',
      html: '<button class="ds-btn-primary">Save changes</button>',
      css: '.ds-btn-primary { background: #191c1d; color: #fff; }',
    },
  ],
  narrative: {
    northStar: 'The Editorial Sanctuary',
    overview: 'A quiet system.',
    keyCharacteristics: ['Flat surfaces'],
    rules: [{ name: 'The One Voice Rule', body: 'One accent per screen.', section: 'colors' }],
    dos: ['Do use the primary sparingly.'],
    donts: ["Don't add a second accent."],
  },
}

/** The same sidecar as Sovrium writes it, with its own extensions. */
const SOVRIUM_SAMPLE = {
  ...FORMAT_SAMPLE,
  generatedAt: '1970-01-01T00:00:00Z',
  extensions: {
    ...FORMAT_SAMPLE.extensions,
    colorMeta: {
      primary: {
        role: 'primary',
        dark: 'oklch(0.78 0.12 10)',
        provenance: 'declared',
        source: 'design.colors.primary',
      },
      border: { role: 'border', dark: 'oklch(1 0 0 / 10%)', provenance: 'inherited' },
    },
    typographyMeta: {
      headline: { displayName: 'Headline', rung: 'h1' },
      mono: { displayName: 'Mono', fontFamily: 'Geist Mono Variable, monospace' },
    },
    typeLadder: ['display', 'h1', 'h2', 'body', 'caption'],
    componentClasses: { button: 'rounded-full' },
    density: { default: 'compact', marketing: 'comfortable' },
  },
  narrative: {},
}

const decode = decodeSafe(designMdSidecarSchema)

describe('designMdSidecarSchema', () => {
  test('decodes the format sample', () => {
    expect(decode(FORMAT_SAMPLE).success).toBe(true)
  })

  test('decodes a sidecar carrying the Sovrium extensions and no narrative', () => {
    expect(decode(SOVRIUM_SAMPLE).success).toBe(true)
  })

  test('keeps a key another producer adds', () => {
    expect(decode({ ...FORMAT_SAMPLE, livePanel: { pinned: true } }).success).toBe(true)
  })

  test('refuses another schema version', () => {
    expect(decode({ ...FORMAT_SAMPLE, schemaVersion: 1 }).success).toBe(false)
  })

  test('refuses a provenance that is neither declared nor inherited', () => {
    const sample = {
      ...SOVRIUM_SAMPLE,
      extensions: {
        ...SOVRIUM_SAMPLE.extensions,
        colorMeta: { primary: { provenance: 'default' } },
      },
    }
    expect(decode(sample).success).toBe(false)
  })

  test('refuses a component without its snippet or with an unknown kind', () => {
    const [component] = FORMAT_SAMPLE.components
    const { css: _css, ...withoutCss } = component!
    expect(decode({ ...FORMAT_SAMPLE, components: [withoutCss] }).success).toBe(false)
    expect(
      decode({ ...FORMAT_SAMPLE, components: [{ ...component, kind: 'carousel' }] }).success
    ).toBe(false)
  })
})
