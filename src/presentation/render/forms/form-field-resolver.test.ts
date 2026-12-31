/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The control a resolved field is drawn with, against the stylesheet part the
 * runtime declares for it (ADR-059 Amendment 3).
 *
 * `FormFieldElement` draws a scale, a matrix, a ranking, a rating, a file or a
 * signature through a door tagged `@cssPart`, whose classes are served only to
 * an app declaring that part. `declaredFormCssParts` declares it from the
 * config, by its own reading of the same keys. This test resolves every column
 * type and every standalone input type through the real resolver and fails the
 * day the two readings disagree: a field drawn with a part its app is not sent.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { StandaloneInputTypeSchema } from '@/domain/models/app/forms/fields/standalone'
import { declaredFeatureCssTypes } from '@/infrastructure/css/feature-css-types'
import { resolveAllFields } from './form-field-resolver'
import type { App } from '@/domain/models/app'

/** The `inputElement` each tagged door of `FormFieldElement` is drawn for. */
const PART_OF_INPUT_ELEMENT: Readonly<Record<string, string>> = {
  scale: 'form:scale',
  matrix: 'form:matrix',
  ranking: 'form:ranking',
  rating: 'form:rating',
  signature: 'form:signature',
  file: 'form:file',
  'file-multi': 'form:file',
}

/** Every column type the form control table knows, read from its source. */
const COLUMN_TYPES: readonly string[] = [
  ...readFileSync(
    join(import.meta.dir, '..', '..', 'design', 'field-type-behavior.ts'),
    'utf8'
  ).matchAll(/^ {2}'?([a-z][a-z-]*)'?: (?:\{ widget:|[A-Z_]+,)/gm),
].map((match) => match[1] as string)

const appWith = (field: Record<string, unknown>, columnType?: string): App =>
  ({
    name: 'parts',
    tables:
      columnType === undefined
        ? []
        : [{ id: 1, name: 'answers', fields: [{ id: 1, name: 'q', type: columnType }] }],
    forms: [
      {
        id: 1,
        name: 'probe',
        title: 'Probe',
        submitTo: columnType === undefined ? {} : { table: 'answers' },
        fields: [field],
      },
    ],
  }) as unknown as App

/** The part the resolved field is drawn with, and whether the app declares it. */
const check = (app: App): { readonly drawn?: string; readonly declared: boolean } => {
  const form = app.forms?.[0]
  if (form === undefined) throw new Error('no form')
  const [resolved] = resolveAllFields(app, form)
  const drawn = resolved === undefined ? undefined : PART_OF_INPUT_ELEMENT[resolved.inputElement]
  if (drawn === undefined) return { declared: true }
  return { drawn, declared: declaredFeatureCssTypes(app).has(drawn) }
}

describe('a field drawn through a part door declares that part', () => {
  test('the column-type list is read', () => {
    expect(COLUMN_TYPES.length).toBeGreaterThan(40)
    expect(COLUMN_TYPES).toContain('rating')
  })

  test('every column type, bound plainly and with each question shape', () => {
    const shapes: readonly Record<string, unknown>[] = [
      {},
      { scale: { min: 1, max: 5 } },
      { matrix: { rows: [{ value: 'a' }], columns: [{ value: 'b' }] } },
      { ranking: true },
    ]
    const missed = COLUMN_TYPES.flatMap((type) =>
      shapes.flatMap((shape) => {
        const { drawn, declared } = check(
          appWith({ kind: 'table-field', column: 'q', ...shape }, type)
        )
        return declared ? [] : [`${type} ${JSON.stringify(shape)} → ${drawn}`]
      })
    )
    expect(missed).toEqual([])
  })

  test('every standalone input type', () => {
    const missed = StandaloneInputTypeSchema.literals.flatMap((inputType) => {
      const { drawn, declared } = check(
        appWith({
          kind: 'standalone',
          name: 'q',
          inputType,
          scale: inputType === 'scale' ? { preset: 'nps' } : undefined,
          matrix:
            inputType === 'matrix'
              ? { rows: [{ value: 'a' }], columns: [{ value: 'b' }] }
              : undefined,
        })
      )
      return declared ? [] : [`${inputType} → ${drawn}`]
    })
    expect(missed).toEqual([])
  })

  test('a signature field', () => {
    expect(check(appWith({ kind: 'signature', name: 'sig', label: 'Sign' }))).toEqual({
      drawn: 'form:signature',
      declared: true,
    })
  })
})

/** The parts a resolved field draws through a door of its own, whatever its control. */
const extraPartsOf = (app: App): readonly string[] => {
  const form = app.forms?.[0]
  if (form === undefined) throw new Error('no form')
  return resolveAllFields(app, form).flatMap((resolved) => [
    ...(resolved.media === undefined ? [] : ['form:media']),
    ...(resolved.pictureChoice === true ? ['form:picture-choice'] : []),
  ])
}

const undeclared = (app: App): readonly string[] =>
  extraPartsOf(app).filter((part) => !declaredFeatureCssTypes(app).has(part))

describe('media and picture cards declare their parts', () => {
  const media = { type: 'image', src: '/a.avif', alt: '' }
  const options = [
    { value: 'a', label: 'A', image: '/a.avif' },
    { value: 'b', label: 'B', image: '/b.avif' },
  ]

  test('a field drawn with media declares the media part', () => {
    const apps = [
      appWith({ kind: 'standalone', name: 'q', inputType: 'short-text', media }),
      appWith({ kind: 'table-field', column: 'q', media }, 'single-line-text'),
      appWith({ kind: 'section', heading: 'Kitchen', media }),
    ]
    expect(apps.map(extraPartsOf).filter((drawn) => drawn.length > 0).length).toBeGreaterThan(1)
    expect(apps.flatMap(undeclared)).toEqual([])
  })

  test('a field drawn as picture cards declares the picture-choice part', () => {
    const apps = [
      appWith({ kind: 'standalone', name: 'q', inputType: 'radio', options }),
      appWith({ kind: 'standalone', name: 'q', inputType: 'multi-select', options }),
      ...['single-select', 'multi-select'].map((type) => {
        const app = appWith({ kind: 'table-field', column: 'q', options }, type)
        const [table] = app.tables ?? []
        return {
          ...app,
          tables: [{ ...table, fields: [{ id: 1, name: 'q', type, options: ['a', 'b'] }] }],
        } as unknown as App
      }),
    ]
    expect(apps.map(extraPartsOf)).toEqual(apps.map(() => ['form:picture-choice']))
    expect(apps.flatMap(undeclared)).toEqual([])
  })
})
