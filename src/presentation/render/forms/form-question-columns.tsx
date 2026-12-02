/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Questions side by side (`width`): the rows a form's questions share, drawn
 * by the stylesheet alone, so a browser without scripts lays them out alike.
 *
 * The questions sit in a six-column grid: `half` spans three columns, `third`
 * two, `two-thirds` four, and every other item (a question at full width, a
 * section, a repeating group, a question with media) the whole row. Grid
 * auto-placement keeps the declared order and starts the next row for a
 * question that does not fit; a question hidden (`hidden` attribute) takes no
 * cell, so the ones after it move up. The spans apply only from 480 pixels of
 * the GRID's own width (a container query), so a phone, or a narrow column of
 * a page holding the form, gets one question a row. Columns follow the page's
 * direction: a right-to-left page fills a row from the right.
 *
 * The grid is drawn only when a question of the list sets a width: a form
 * without one keeps its markup as before.
 */

import type { ResolvedFormField } from './form-resolved-field'
import type { ReactNode } from 'react'

/**
 * The grid holding a form's questions. `[&>*]` gives every item the whole row
 * and `min-w-0` lets a column shrink below its content; the width marks win on
 * a wide enough grid, being more specific.
 */
const QUESTION_COLUMNS_CLASS =
  'form-question-columns @container grid grid-cols-6 items-start gap-x-4 gap-y-3.5 [&>*]:col-span-full [&>*]:min-w-0 @min-[480px]:[&>[data-width=half]]:col-span-3 @min-[480px]:[&>[data-width=third]]:col-span-2 @min-[480px]:[&>[data-width=two-thirds]]:col-span-4'

/**
 * The questions in their rows when one of them sets a width; as they are,
 * without a wrapper, otherwise.
 *
 * @cssPart form:question-columns
 */
export function QuestionColumns({
  fields,
  children,
}: {
  readonly fields: ReadonlyArray<Pick<ResolvedFormField, 'width'>>
  readonly children: ReactNode
}) {
  if (!fields.some((field) => field.width !== undefined)) return children
  return <div className={QUESTION_COLUMNS_CLASS}>{children}</div>
}
