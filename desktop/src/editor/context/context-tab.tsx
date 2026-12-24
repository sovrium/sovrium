/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Context tab: the words and the rules the app has learned, read from the
 * builder (`builder_read { what: 'context' }`, answered by a `context` frame).
 *
 * Read-only: nothing here writes. A word or a rule is changed only by asking
 * in the chat ([internal ref] A1).
 */

import {
  computeItemClasses,
  computeItemContentClasses,
  computeItemDescriptionClasses,
  computeItemTitleClasses,
} from '@/presentation/design/item-default-classes'
import { EmptyState, Reading, SectionLabel, When } from '../ui'
import type { EditorCopy, EditorLocale } from '../copy'
import type { ContextFrame, ReadState } from '../model'
import type { ReactElement } from 'react'

export function ContextTab({
  read,
  locale,
  copy,
}: {
  readonly read: ReadState<ContextFrame>
  readonly locale: EditorLocale
  readonly copy: EditorCopy['context']
}): ReactElement {
  if (read.kind !== 'read') return <Reading label={copy.loading} />
  const { terms, rules } = read.value
  if (terms.length === 0 && rules.length === 0)
    return (
      <EmptyState
        title={copy.emptyTitle}
        body={copy.emptyBody}
      />
    )
  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto p-3">
      <p className="text-muted-foreground px-1 text-sm">{copy.intro}</p>
      {terms.length > 0 && (
        <section className="flex flex-col gap-1">
          <SectionLabel>{copy.words}</SectionLabel>
          <ul className="flex flex-col">
            {terms.map((term) => (
              <li
                key={term.term}
                data-testid="context-term"
                data-slot="item"
                data-size="sm"
                className={`${computeItemClasses()} items-start`}
              >
                <div className={computeItemContentClasses()}>
                  <p className={computeItemTitleClasses()}>{term.term}</p>
                  <p className={`${computeItemDescriptionClasses()} line-clamp-none`}>
                    {term.meaning}
                  </p>
                  {term.learnedAt !== undefined && (
                    <When
                      at={term.learnedAt}
                      locale={locale}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {rules.length > 0 && (
        <section className="flex flex-col gap-1">
          <SectionLabel>{copy.rules}</SectionLabel>
          <ul className="flex flex-col">
            {rules.map((rule) => (
              <li
                key={rule.text}
                data-testid="context-rule"
                data-slot="item"
                data-size="sm"
                className={`${computeItemClasses()} items-start`}
              >
                <div className={computeItemContentClasses()}>
                  <p className="text-sm leading-snug">{rule.text}</p>
                  {rule.learnedAt !== undefined && (
                    <When
                      at={rule.learnedAt}
                      locale={locale}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
