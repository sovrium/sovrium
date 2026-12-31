/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { freezeAdminPreset } from './generate-admin-preset'

/**
 * The innermost container's refusal, as the decoder words it: the element enum
 * (whatever members it holds today), the refused value, and the path down to
 * the fourteenth level. The members are not pinned, so adding an element to
 * the schema does not break a test whose subject is the decoder's cost.
 */
const REFUSED_ELEMENT =
  /Expected "div"(?: \| "[a-z]+")*, got "p"\n\s+at \["pages"\]\[0\]\["components"\]\[0\](?:\["children"\]\[0\]){13}\["element"\]/

/**
 * `depth` containers, each beside a sibling text, the innermost carrying
 * `element: 'p'`. Fourteen levels is the shape that once cost the decoder
 * ~5^depth: every component-reference form re-walked the failing subtree.
 */
const chain = (depth: number, innermost: Record<string, unknown>): Record<string, unknown> =>
  depth === 1
    ? { type: 'container', ...innermost, children: [{ type: 'text', content: 'leaf' }] }
    : {
        type: 'container',
        children: [chain(depth - 1, innermost), { type: 'text', content: 'beside' }],
      }

const appWith = (component: unknown) => ({
  name: 'nested',
  pages: [{ name: 'home', path: '/', components: [component] }],
})

let outDir = ''
beforeEach(() => {
  outDir = mkdtempSync(join(tmpdir(), 'sovrium-admin-preset-'))
})
afterEach(() => {
  rmSync(outDir, { recursive: true, force: true })
})

describe('freezeAdminPreset', () => {
  test('refuses a deeply nested invalid config in bounded time and writes nothing', async () => {
    const target = join(outDir, 'preset.generated.ts')
    const started = performance.now()
    const outcome = await freezeAdminPreset(appWith(chain(14, { element: 'p' })), target)
    const elapsed = performance.now() - started

    expect(outcome.valid).toBe(false)
    if (outcome.valid) return
    expect(outcome.refusal.join('\n')).toMatch(REFUSED_ELEMENT)
    expect(elapsed).toBeLessThan(10_000)
    expect(existsSync(target)).toBe(false)
  }, 30_000)

  test('writes the module when the same nesting is valid', async () => {
    // The control that keeps "writes nothing" from passing vacuously: the seam
    // does write to the path it is handed once the config decodes.
    const target = join(outDir, 'preset.generated.ts')
    const outcome = await freezeAdminPreset(appWith(chain(14, { element: 'section' })), target)

    expect(outcome).toEqual({ valid: true, written: target })
    expect(existsSync(target)).toBe(true)
  }, 30_000)

  test('emits the declared languages as a constant, without the translation tables', async () => {
    // The server reads this constant at start instead of decoding the preset,
    // so it must carry the decoded languages and nothing the reader ignores.
    const target = join(outDir, 'preset.generated.ts')
    const outcome = await freezeAdminPreset(
      {
        name: 'with-languages',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: { en: { 'k.only': 'Only in the tables' }, fr: { 'k.only': 'Seulement' } },
        },
      },
      target
    )

    expect(outcome.valid).toBe(true)
    const emitted = readFileSync(target, 'utf8')
    const constant = emitted.slice(emitted.indexOf('export const ADMIN_PRESET_LANGUAGES'))
    expect(constant).toContain('fr-FR')
    expect(constant).not.toContain('Only in the tables')
  }, 30_000)
})
