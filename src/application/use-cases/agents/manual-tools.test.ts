/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  EmbeddedManual,
  EmbeddedManualReadError,
} from '@/application/ports/services/embedded-manual'
import { readManual, runAdmittedAction, searchManual } from './manual-tools'
import type { ManualArticle, ManualSection } from '@/application/ports/services/embedded-manual'

const article = (slug: string, title: string): ManualArticle => ({
  slug,
  title,
  description: `About ${title}.`,
  keywords: [],
  order: 1,
  sidebarLabel: title,
  body: `/repo/src/docs/forms/${slug}.docs.md`,
  documents: [],
  stories: [],
})

/** Six articles all mentioning forms, and one long one. */
const SECTIONS: readonly ManualSection[] = [
  {
    slug: 'forms',
    title: 'Forms',
    order: 1,
    tab: 'guides',
    articles: [
      ...['one', 'two', 'three', 'four', 'five', 'six'].map((n) =>
        article(`form-${n}`, `Form ${n}`)
      ),
      article('long-read', 'Long read'),
    ],
  },
]

const BODIES: Readonly<Record<string, string>> = {
  'src/docs/forms/long-read.docs.md': `A long article. ${'x'.repeat(30_000)}`,
}

const stubManual = (fails = false) =>
  EmbeddedManual.of({
    sections: fails
      ? Effect.fail(new EmbeddedManualReadError({ cause: 'gone' }))
      : Effect.succeed(SECTIONS),
    readBody: (key) => Effect.succeed(BODIES[key] ?? `A form is placed on a page. (${key})`),
    behaviourFor: () => Effect.succeed([]),
  })

const run = <A, E>(program: Effect.Effect<A, E, EmbeddedManual>, fails = false) =>
  Effect.runPromise(Effect.provideService(program, EmbeddedManual, stubManual(fails)))

describe('searchManual', () => {
  test('answers at most five articles, each with its address, title and excerpt', async () => {
    const results = await run(searchManual('form'))
    expect(results).toHaveLength(5)
    expect(results[0]).toMatchObject({ address: 'forms/form-five', title: 'Form five' })
    expect(typeof results[0]?.excerpt).toBe('string')
  })
})

describe('readManual', () => {
  test('answers an address the manual lacks with a sentence naming it', async () => {
    expect(await run(readManual('forms/nowhere'))).toBe("No article at 'forms/nowhere'.")
  })

  test('cuts an article at 20,000 characters', async () => {
    const text = await run(readManual('forms/long-read'))
    expect(text).toContain('A long article.')
    expect(text).toHaveLength(20_000)
  })
})

const never = () => Effect.die('a manual tool never reaches the surface runner')

describe('runAdmittedAction', () => {
  test('answers a manual tool itself', async () => {
    const result = await run(
      runAdmittedAction(
        { id: 'c1', name: 'manual.read', arguments: { address: 'forms/nowhere' } },
        never
      )
    )
    expect(result).toEqual({ ok: true, output: { text: "No article at 'forms/nowhere'." } })
  })

  test('answers a manual that cannot be read as a failed call, not a failed turn', async () => {
    const result = await run(
      runAdmittedAction({ id: 'c2', name: 'manual.search', arguments: { query: 'form' } }, never),
      true
    )
    expect(result.ok).toBe(false)
  })

  test('hands every other action to the surface runner', async () => {
    const result = await run(
      runAdmittedAction(
        { id: 'c3', name: 'record.read', arguments: { table: 't', id: 7 } },
        (action, props) => Effect.succeed({ ok: true as const, output: { action, props } })
      )
    )
    expect(result).toEqual({
      ok: true,
      output: { action: 'record.read', props: { table: 't', id: '7' } },
    })
  })
})
