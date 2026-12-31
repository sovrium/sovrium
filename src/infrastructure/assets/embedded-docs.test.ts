/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two payload readers, and the ASYMMETRY between them.
 *
 * One refuses an unknown key and the other answers an unknown slug with an
 * empty list. That is a deliberate pair rather than an inconsistency — the
 * module header argues it at length — and this file pins it: "harmonising" the
 * two would mean that either a missing fragment rendered as a blank article or
 * a reader started adjudicating a coverage question it cannot see the
 * denominator of.
 *
 * `embedded-docs-boot.test.ts` beside this file asserts the opposite property —
 * that a real `sovrium start` loads NEITHER module. It spawns a child to do it,
 * so importing the payload here cannot perturb that measurement.
 */

import { describe, expect, test } from 'bun:test'
import {
  embeddedBehaviourFor,
  embeddedDocPaths,
  readEmbeddedDoc,
} from '@/infrastructure/assets/embedded-docs'
import { EMBEDDED_DOCS } from '@/infrastructure/assets/embedded-docs.generated'

/** A fragment every build of the manual ships. */
const KNOWN_KEY = 'src/domain/models/app/llms/llms.docs.md'

/**
 * What the `with { type: 'file' }` import resolved to — an absolute on-disk
 * path here, a `/$bunfs/root/<name>-<hash>.md` one inside the compiled binary.
 */
const KNOWN_VALUE = (EMBEDDED_DOCS as unknown as Readonly<Record<string, string>>)[KNOWN_KEY] ?? ''

describe('readEmbeddedDoc', () => {
  test('answers a known key with the fragment’s own markdown', async () => {
    const body = await readEmbeddedDoc(KNOWN_KEY)
    expect(body.length).toBeGreaterThan(200)
    expect(body).toContain('llms.txt')
  })

  test('the key is the REPO-RELATIVE path, in dev and in the binary alike', () => {
    // The embedded value is an absolute path in dev and a `$bunfs/…` one in the
    // compiled binary; the KEY is neither. A caller holding a manifest's `body`
    // has to cut it back to this form, so the shape of the key is a contract.
    expect(embeddedDocPaths()).toContain(KNOWN_KEY)
    for (const path of embeddedDocPaths()) expect(path.startsWith('src/')).toBe(true)
  })

  test('ALSO answers the embedded value itself — the binary’s only handle', async () => {
    // Inside the standalone binary a manifest's `body` is a `$bunfs` path with
    // no directory, so nothing can cut it back to the repo-relative key and the
    // raw value is what reaches this reader. Two imports of one file share one
    // embedded name, so the value is an exact handle on the fragment; the
    // reverse lookup recovers it. This fires in dev too — the value here is an
    // absolute on-disk path, which is equally not a key — so the binary's read
    // path is exercised without a compile step.
    expect(KNOWN_VALUE).not.toBe('')
    expect(embeddedDocPaths()).not.toContain(KNOWN_VALUE)
    expect(await readEmbeddedDoc(KNOWN_VALUE)).toBe(await readEmbeddedDoc(KNOWN_KEY))
  })

  test('REFUSES an unknown key by name, rather than answering with silence', async () => {
    // An empty string here renders a blank article, and a reader cannot tell a
    // missing fragment from an empty one. The message names the key, the count
    // and the command that fixes it, because the cause is always the same: the
    // manifest and the payload have diverged.
    const failure = readEmbeddedDoc('src/nope/not-a-fragment.docs.md')
    await expect(failure).rejects.toThrow(/src\/nope\/not-a-fragment\.docs\.md/)
    await expect(failure).rejects.toThrow(/bun run build:docs/)
  })
})

describe('embeddedBehaviourFor', () => {
  test('answers a cited article with its stories and their criteria', () => {
    const stories = embeddedBehaviourFor('llms-txt')
    expect(stories.length).toBeGreaterThan(0)
    for (const story of stories) {
      expect(story.id).toMatch(/^US-/)
      expect(story.title.length).toBeGreaterThan(0)
      expect(story.criteria.length).toBeGreaterThan(0)
    }
  })

  test('answers an unknown slug with an EMPTY list, and never throws', () => {
    // The asymmetry with `readEmbeddedDoc` above, stated as a test. An article
    // citing no story renders no Behaviour block, and whether that is
    // acceptable is decided by the coverage analysis in `bun run progress` —
    // not here, where the denominator is invisible.
    expect(embeddedBehaviourFor('not-an-article')).toEqual([])
  })
})
