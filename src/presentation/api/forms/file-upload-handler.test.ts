/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { checkMultipartFiles, transformMultipartFiles } from './file-upload-handler'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const form = {
  id: 1,
  name: 'autumn-survey',
  title: 'Autumn survey',
  submitTo: { table: 'survey_answers' },
  fields: [{ kind: 'table-field', column: 'portfolio', label: 'Your portfolio' }],
} as unknown as Form

const app = {
  name: 'atelier-marceau',
  tables: [
    {
      id: 1,
      name: 'survey_answers',
      fields: [{ id: 1, name: 'portfolio', type: 'single-attachment' }],
    },
  ],
  forms: [form],
} as unknown as App

const portfolio = () =>
  new File([Buffer.from('%PDF-1.4\n% Atelier Marceau portfolio\n')], 'portfolio-2026.pdf', {
    type: 'application/pdf',
  })

/** Run `program` against a store recording every upload it is asked for. */
const run = <A, E>(program: Effect.Effect<A, E, StorageService | OrganizationBoundary>) => {
  const uploads: string[] = []
  const storage = StorageService.of({
    upload: (key: string) => {
      uploads.push(key)
      return Effect.void
    },
    getTotalBytes: Effect.succeed(0),
  } as unknown as StorageService['Service'])
  return Effect.runPromise(
    Effect.result(program).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provideService(StorageService, storage)
    )
  ).then((result) => ({ result, uploads }))
}

describe('checkMultipartFiles', () => {
  test('checks a file and describes it without storing it', async () => {
    const { result, uploads } = await run(
      checkMultipartFiles(app, form, { portfolio: portfolio() })
    )
    expect(uploads).toEqual([])
    const body = Result.getOrThrow(result) as { readonly portfolio: { readonly name: string } }
    expect(body.portfolio.name).toBe('portfolio-2026.pdf')
  })

  test('refuses a file under a field the form does not declare, as a kept submission does', async () => {
    const { result, uploads } = await run(checkMultipartFiles(app, form, { cv: portfolio() }))
    expect(Result.isFailure(result)).toBe(true)
    expect(uploads).toEqual([])
  })

  test('groups as many names as a post carries in time with their number', async () => {
    const file = portfolio()
    const posted = Object.fromEntries(
      Array.from({ length: 200_000 }, (_, at) => [`extra${at}[0]`, file])
    )
    const { result, uploads } = await run(checkMultipartFiles(app, form, posted))
    expect(Result.isFailure(result)).toBe(true)
    expect(uploads).toEqual([])
  }, 10_000)

  test('a kept submission stores the same file', async () => {
    const { uploads } = await run(transformMultipartFiles(app, form, { portfolio: portfolio() }))
    expect(uploads).toHaveLength(1)
  })
})
