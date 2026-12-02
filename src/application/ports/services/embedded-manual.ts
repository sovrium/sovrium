/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/** One article, as a section manifest declares it. */
export interface ManualArticle {
  readonly slug: string
  readonly title: string
  readonly description: string
  readonly keywords: readonly string[]
  readonly order: number
  readonly sidebarLabel: string
  /** Repo-relative path to the fragment, as the embedded payload keys it. */
  readonly body: string
  /** The schemas this article's directives name, in directive order. */
  readonly documents: readonly unknown[]
  readonly stories: readonly string[]
}

/** One section of the manual. */
export interface ManualSection {
  readonly slug: string
  readonly title: string
  readonly order: number
  readonly tab: string
  readonly articles: readonly ManualArticle[]
}

/** One story's contribution to an article's Behaviour block. */
export interface ManualBehaviourStory {
  readonly id: string
  readonly title: string
  /** One line per acceptance criterion, in the order the story lists them. */
  readonly criteria: readonly string[]
}

/** The manual the binary carries could not be read. */
export class EmbeddedManualReadError extends Data.TaggedError('EmbeddedManualReadError')<{
  readonly cause: unknown
}> {}

/**
 * The manual the binary carries, the one `sovrium docs` prints: its sections,
 * one fragment's markdown, and an article's Behaviour stories.
 *
 * A port because the section registry and the fragment bodies are embedded in
 * the binary, which belongs to the infrastructure, and an agent's manual tools
 * run in the application layer, inside a server that may never pass through
 * the CLI. Searching, addressing and rendering stay in the application layer,
 * on the projection `sovrium docs` uses, so the two cannot disagree about an
 * article.
 */
export class EmbeddedManual extends Context.Service<
  EmbeddedManual,
  {
    /** Every section of the manual, in declaration order. */
    readonly sections: Effect.Effect<ReadonlyArray<ManualSection>, EmbeddedManualReadError>
    /** One fragment's markdown, by the key `embeddedDocKey` gives an article's `body`. */
    readonly readBody: (key: string) => Effect.Effect<string, EmbeddedManualReadError>
    /** The Behaviour stories of the article with this slug; none when it has none. */
    readonly behaviourFor: (
      slug: string
    ) => Effect.Effect<ReadonlyArray<ManualBehaviourStory>, EmbeddedManualReadError>
  }
>()('EmbeddedManual') {}
