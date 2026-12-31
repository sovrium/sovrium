/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { formatText } from '../lib/format'
import { DESIGN_MD_FILE, DesignMdGenerationError, renderDesignRecords } from './generate-design-md'
import type { App } from '@/domain/models/app'

const decode = (config: unknown): App => {
  const decoded = decodeAppConfigObject(config)
  if (!decoded.valid) throw new Error(decoded.errors.join('\n'))
  return decoded.app
}

const PROBE = decode({ name: 'probe-app' })

/** No formatting: what the renderers wrote, so a test reads their bytes. */
const asIs = (text: string): string => text

const emptySlot = (section: string): string =>
  `<!-- sovrium:narrative:begin section="${section}" -->\n<!-- sovrium:narrative:end -->`

const filledSlot = (section: string, prose: string): string =>
  `<!-- sovrium:narrative:begin section="${section}" -->\n\n${prose}\n\n<!-- sovrium:narrative:end -->`

/** The real formatter, as the generator runs it. */
const formatFile = (text: string, file: string): string => formatText(text, file)

const fresh = (app: App = PROBE): string =>
  renderDesignRecords(app, undefined, { format: asIs }).designMd

describe('renderDesignRecords: the narrative blocks', () => {
  test('what is written inside a block survives the next run', () => {
    const previous = fresh().replace(
      emptySlot('colors'),
      filledSlot('colors', '### Roles\n\n- **Ink** (`foreground`): body text.')
    )
    const next = renderDesignRecords(PROBE, previous, { format: asIs }).designMd
    expect(next).toBe(previous)
    expect(next).toContain('- **Ink** (`foreground`): body text.')
  })

  test('a block with no closing marker stops the run', () => {
    const previous = fresh().replace(
      emptySlot('typography'),
      '<!-- sovrium:narrative:begin section="typography" -->\nprose'
    )
    expect(() => renderDesignRecords(PROBE, previous, { format: asIs })).toThrow(
      DesignMdGenerationError
    )
  })

  test('a missing block stops the run and names its section', () => {
    const previous = fresh().replace(emptySlot('shapes'), '')
    expect(() => renderDesignRecords(PROBE, previous, { format: asIs })).toThrow(
      /section "shapes" is missing/
    )
  })

  test('a duplicated block stops the run', () => {
    const previous = fresh().replace(
      emptySlot('layout'),
      `${emptySlot('layout')}\n${emptySlot('layout')}`
    )
    expect(() => renderDesignRecords(PROBE, previous, { format: asIs })).toThrow(/duplicated/)
  })

  test('a DESIGN.md this generator did not write is refused, and adopted only with force', () => {
    const handWritten = '# Design System\n\nWritten by hand.\n'
    expect(() => renderDesignRecords(PROBE, handWritten, { format: asIs })).toThrow(
      /not written by this generator/
    )
    expect(renderDesignRecords(PROBE, handWritten, { format: asIs, force: true }).designMd).toBe(
      fresh()
    )
  })
})

describe('renderDesignRecords: the generated layer', () => {
  test('a token change in the config reaches the front matter and the sidecar', () => {
    const tinted = decode({ name: 'probe-app', design: { colors: { primary: '#ff0000' } } })
    const before = renderDesignRecords(PROBE, undefined, { format: asIs })
    const after = renderDesignRecords(tinted, undefined, { format: asIs })
    expect(before.designMd).not.toContain('primary: "#ff0000"')
    expect(after.designMd).toContain('primary: "#ff0000"')
    expect(after.sidecar).not.toBe(before.sidecar)
  })

  test('a run over its own output, formatted, is byte-identical', () => {
    const first = renderDesignRecords(PROBE, undefined, { format: formatFile })
    const second = renderDesignRecords(PROBE, first.designMd, { format: formatFile })
    expect(second.designMd).toBe(first.designMd)
    expect(second.sidecar).toBe(first.sidecar)
  }, 30_000)

  test('the formatter is handed the DESIGN.md path', () => {
    const seen: string[] = []
    renderDesignRecords(PROBE, undefined, {
      format: (text, file) => {
        seen.push(file)
        return text
      },
    })
    expect(seen).toEqual([DESIGN_MD_FILE])
  })
})

/** The Guidance bullet of the probe component. */
const guidanceLine = (designMd: string): string | undefined =>
  designMd.split('\n').find((line) => line.startsWith('- **probe-card**'))

describe('renderDesignRecords: translation keys', () => {
  const keyed = decode({
    name: 'probe-app',
    languages: {
      supported: [
        { code: 'en', label: 'English' },
        { code: 'fr', label: 'Français' },
      ],
      default: 'fr',
      fallback: 'en',
      translations: {
        en: { 'probe.usage': 'Use it once.', 'probe.when': 'Only in English.' },
        fr: { 'probe.usage': 'Utilise-le une fois.' },
      },
    },
    components: [
      {
        name: 'probe-card',
        type: 'container',
        guidance: { usage: '$t:probe.usage', when: '$t:probe.when', dont: 'Nest it.' },
      },
    ],
  })

  test('a $t: guidance string is written in the default language, else the fallback one', () => {
    expect(guidanceLine(renderDesignRecords(keyed, undefined, { format: asIs }).designMd)).toBe(
      "- **probe-card**: Utilise-le une fois. When: Only in English. Don't: Nest it."
    )
  })

  test('a key no language defines is written as the bare key, as the engine renders it', () => {
    const missing = decode({
      name: 'probe-app',
      components: [
        { name: 'probe-card', type: 'container', guidance: { usage: '$t:probe.nowhere' } },
      ],
    })
    expect(guidanceLine(renderDesignRecords(missing, undefined, { format: asIs }).designMd)).toBe(
      '- **probe-card**: probe.nowhere'
    )
  })
})
