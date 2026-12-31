/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { figmaDtcgDocumentSchema } from '@/domain/models/api/admin/design-system/adapter-figma-dtcg'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import { exportFigma } from './figma-export'

const CONTRACT = join(
  import.meta.dir,
  '../../../../../../../scripts/baselines/design-system-adapters/figma-dtcg/2026-10-17'
)

/**
 * A config holding exactly the values of the pinned emit profile, written the
 * way an author writes them: rem lengths, a ms duration, a family stack.
 */
const PROFILE_APP = Schema.decodeSync(AppSchema)({
  name: 'profile',
  design: {
    colors: {
      background: '#ffffff',
      foreground: '#0a0a0a',
      primary: '#171717',
      'primary-foreground': '#fafafa',
      border: '#e5e5e5',
    },
    darkColors: {
      background: '#0a0a0a',
      foreground: '#fafafa',
      primary: '#e5e5e5',
      'primary-foreground': '#171717',
      border: '#262626',
    },
    radius: { md: '0.625rem' },
    spacing: { '4': '1rem' },
    typeScale: { families: { sans: { family: 'Geist', fallback: 'system-ui, sans-serif' } } },
    motion: { durations: { fast: '150ms' } },
  },
})

const exported = () => {
  const [light, dark] = exportFigma({
    light: buildDesignSystem(PROFILE_APP, 'light'),
    dark: buildDesignSystem(PROFILE_APP, 'dark'),
  })
  return { light, dark }
}

type Tree = { readonly [key: string]: unknown }

/** `path → token` for every leaf carrying `$value`. */
const flatten = (node: unknown, prefix: readonly string[] = []): ReadonlyMap<string, Tree> => {
  if (node === null || typeof node !== 'object') return new Map()
  const record = node as Tree
  if ('$value' in record) return new Map([[prefix.join('.'), record]])
  return new Map(
    Object.entries(record).flatMap(([key, child]) => [...flatten(child, [...prefix, key])])
  )
}

const readFixture = async (file: string): Promise<unknown> =>
  (await Bun.file(join(CONTRACT, file)).json()) as unknown

describe('exportFigma', () => {
  test('the pinned import example and emit profile decode with the Figma schema', async () => {
    for (const file of [
      'import-contract.tokens.json',
      'emit-profile.light.tokens.json',
      'emit-profile.dark.tokens.json',
    ]) {
      const fixture = await readFixture(file)
      expect(() => decodeOrThrow(figmaDtcgDocumentSchema)(fixture), file).not.toThrow()
    }
  })

  test('writes exactly one file per mode, light first, both decoding with the Figma schema', () => {
    const { light, dark } = exported()
    expect([light?.path, dark?.path]).toEqual([
      'adapters/figma/light.tokens.json',
      'adapters/figma/dark.tokens.json',
    ])
    decodeOrThrow(figmaDtcgDocumentSchema)(JSON.parse(light?.content ?? ''))
    decodeOrThrow(figmaDtcgDocumentSchema)(JSON.parse(dark?.content ?? ''))
  })

  test('every token of the pinned emit profile is emitted with the same type and value', async () => {
    const { light, dark } = exported()
    for (const [mode, file] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const profile = flatten(await readFixture(`emit-profile.${mode}.tokens.json`))
      const emitted = flatten(JSON.parse(file?.content ?? ''))
      for (const [path, token] of profile) {
        const actual = emitted.get(path)
        expect(actual?.['$type'], `${mode} ${path}`).toBe(token['$type'])
        if (token['$type'] === 'color') {
          const expected = token['$value'] as { hex: string; components: readonly number[] }
          const value = actual?.['$value'] as { hex: string; components: readonly number[] }
          expect(value.hex.toLowerCase(), `${mode} ${path}`).toBe(expected.hex.toLowerCase())
          value.components.forEach((component, index) =>
            expect(component).toBeCloseTo(expected.components[index] ?? -1, 5)
          )
        } else {
          expect(actual?.['$value'], `${mode} ${path}`).toEqual(token['$value'])
        }
      }
    }
  })

  test('rem becomes px at a 16px base and ms becomes seconds; no rem or ms is left', () => {
    const { light } = exported()
    const emitted = flatten(JSON.parse(light?.content ?? ''))
    expect(emitted.get('radius.md')?.['$value']).toEqual({ value: 10, unit: 'px' })
    expect(emitted.get('spacing.4')?.['$value']).toEqual({ value: 16, unit: 'px' })
    expect(emitted.get('duration.fast')?.['$value']).toEqual({ value: 0.15, unit: 's' })
    expect(emitted.get('font.sans')?.['$value']).toBe('Geist')
    expect(light?.content).not.toContain('"rem"')
    expect(light?.content).not.toContain('"ms"')
  })

  test('both mode files hold the same token paths with the same types', () => {
    const { light, dark } = exported()
    const lightTokens = flatten(JSON.parse(light?.content ?? ''))
    const darkTokens = flatten(JSON.parse(dark?.content ?? ''))
    expect([...darkTokens.keys()].sort()).toEqual([...lightTokens.keys()].sort())
    for (const [path, token] of lightTokens) {
      expect(darkTokens.get(path)?.['$type'], path).toBe(token['$type'])
    }
  })

  test('an Oklch platform colour is converted to sRGB with its hex', () => {
    const app = Schema.decodeSync(AppSchema)({ name: 'bare' })
    const [light] = exportFigma({
      light: buildDesignSystem(app, 'light'),
      dark: buildDesignSystem(app, 'dark'),
    })
    const card = flatten(JSON.parse(light?.content ?? '')).get('color.card')?.['$value']
    expect(card).toEqual({ colorSpace: 'srgb', components: [1, 1, 1], alpha: 1, hex: '#ffffff' })
  })

  test('a token one mode lacks is dropped from both files', () => {
    const light = buildDesignSystem(PROFILE_APP, 'light')
    const dark = buildDesignSystem(PROFILE_APP, 'dark')
    const { border: _border, ...darkColors } = dark.color
    const [lightFile, darkFile] = exportFigma({ light, dark: { ...dark, color: darkColors } })
    expect(flatten(JSON.parse(lightFile?.content ?? '')).has('color.border')).toBe(false)
    expect(flatten(JSON.parse(darkFile?.content ?? '')).has('color.border')).toBe(false)
  })

  test('the same input gives the same bytes', () => {
    expect(exported()).toEqual(exported())
  })
})
