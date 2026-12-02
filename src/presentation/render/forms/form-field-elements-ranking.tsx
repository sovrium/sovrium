/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hosted form's ranking question: its options listed in order, each with a
 * Move up and a Move down button named after the option, so the order is set
 * with a pointer, a keyboard or a screen reader alike. Each item carries the
 * option's hidden input, so the order posted is the order of the items; the
 * inline runtime (`form-runtime-ranking.ts`) moves them, ticks the "Keep this
 * order" box under the list, and announces where the option landed.
 *
 * A ranking is answered once it is set: moved, or its box ticked, which works
 * without a script too. The box posts beside a hidden `no` marker under
 * `rankingSetKey(name)`, so the server tells a page that left the ranking
 * untouched from a client that sends only the list.
 */

import { ChevronDown, ChevronUp } from 'lucide-react'
import {
  RANKING_SET_VALUE,
  RANKING_UNSET_VALUE,
  rankingSetKey,
} from '@/domain/models/app/forms/form-question-answers-service'
import { computeFormCheckboxClasses } from '@/presentation/design/forms-default-classes'
import { FieldLabelText } from './form-answer-recall'
import {
  ariaRequired,
  controlsOff,
  describedByHelpOf,
  FIELD_LABEL_CLASS,
  FIELD_WRAPPER_CLASS,
  fieldWrapperAttributes,
} from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { HelpText } from './form-help-text'
import { FormMediaItem } from './form-media'
import type { ResolvedFormField } from './form-resolved-field'

/** One item: its place, its option, and its two buttons. */
const RANKING_ITEM_CLASS =
  'flex items-center gap-3 rounded-md border border-input bg-background px-3 py-1.5 text-sm'

/** A Move button: shadcn's small ghost icon button. */
const RANKING_MOVE_CLASS =
  'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50'

/** The English words of a ranking, when a field reaches the input unresolved. */
const RANKING_WORDS = {
  moveUp: 'Move {label} up',
  moveDown: 'Move {label} down',
  moved: '{label}, position {position} of {count}',
  keepOrder: 'Keep this order',
} as const

/** The words of a Move button for one option. */
const moveWords = (template: string, label: string): string => template.split('{label}').join(label)

/** An option's words, which a move announces. */
const OptionLabel = ({ label }: { readonly label: string }) => (
  <span
    className="flex-1"
    data-ranking-label=""
  >
    {label}
  </span>
)

/** One option of the ranking, at `index` of `count`. */
function RankingItem({
  field,
  option,
  index,
  count,
}: {
  readonly field: ResolvedFormField
  readonly option: { readonly value: string; readonly label: string }
  readonly index: number
  readonly count: number
}) {
  const words = field.ranking ?? RANKING_WORDS
  return (
    <li
      className={RANKING_ITEM_CLASS}
      data-ranking-item=""
    >
      <input
        type="hidden"
        name={field.name}
        value={option.value}
        disabled={controlsOff(field)}
      />
      <span
        className="text-muted-foreground w-5 text-end"
        data-ranking-position=""
      >
        {index + 1}
      </span>
      <OptionLabel label={option.label} />
      <button
        type="button"
        className={RANKING_MOVE_CLASS}
        data-ranking-move="up"
        aria-label={moveWords(words.moveUp, option.label)}
        disabled={index === 0}
      >
        <ChevronUp
          aria-hidden="true"
          size={16}
        />
      </button>
      <button
        type="button"
        className={RANKING_MOVE_CLASS}
        data-ranking-move="down"
        aria-label={moveWords(words.moveDown, option.label)}
        disabled={index === count - 1}
      >
        <ChevronDown
          aria-hidden="true"
          size={16}
        />
      </button>
    </li>
  )
}

/**
 * The options in the order an answer already given lists them (an edit, a
 * resumed draft, a refused page, a starting value), any it leaves out after
 * them in the order shown; the order shown when there is none.
 */
const inAnsweredOrder = (
  options: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  order: ReadonlyArray<string> | undefined
) => {
  if (order === undefined) return options
  const placed = order.flatMap((value) => options.filter((option) => option.value === value))
  return [...placed, ...options.filter((option) => !order.includes(option.value))]
}

/** The box under the list that answers the ranking with the order shown; ticked once set. */
function KeepOrderBox({
  field,
  set,
  words,
}: {
  readonly field: ResolvedFormField
  readonly set: boolean
  readonly words: string
}) {
  const name = rankingSetKey(field.name)
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="hidden"
        name={name}
        value={RANKING_UNSET_VALUE}
        disabled={controlsOff(field)}
      />
      <input
        type="checkbox"
        name={name}
        value={RANKING_SET_VALUE}
        defaultChecked={set}
        disabled={controlsOff(field)}
        className={computeFormCheckboxClasses()}
        data-ranking-keep=""
      />
      {words}
    </label>
  )
}

/**
 * A `ranking` question: a list named by the question, its options in the order
 * this visit starts from (the written one, or shuffled), or in the order of the
 * answer `order` already gives, its box then ticked. Untouched and unticked, it
 * is unanswered.
 *
 * @cssPart form:ranking
 */
export function RankingInput({
  field,
  order,
}: {
  readonly field: ResolvedFormField
  readonly order?: ReadonlyArray<string> | undefined
}) {
  const legendId = `field-${field.name}-legend`
  const options = inAnsweredOrder(field.options ?? [], order)
  const words = field.ranking ?? RANKING_WORDS
  return (
    <div
      className={`${FIELD_WRAPPER_CLASS} form-field-ranking`}
      {...fieldWrapperAttributes(field)}
    >
      <div
        id={legendId}
        className={`form-field-legend ${FIELD_LABEL_CLASS}`}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </div>
      <FormMediaItem media={field.media} />
      <ol
        role="list"
        aria-labelledby={legendId}
        {...describedByHelpOf(field)}
        {...ariaRequired(field.required)}
        className="flex flex-col gap-1.5"
        data-ranking-list=""
      >
        {options.map((option, index) => (
          <RankingItem
            key={option.value}
            field={field}
            option={option}
            index={index}
            count={options.length}
          />
        ))}
      </ol>
      <KeepOrderBox
        field={field}
        set={order !== undefined}
        words={words.keepOrder}
      />
      <span
        role="status"
        className="sr-only"
        data-ranking-status={words.moved}
      />
      <HelpText field={field} />
    </div>
  )
}
