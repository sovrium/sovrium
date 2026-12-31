/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { FormFieldElement } from './form-field-elements'
import { QuestionColumns } from './form-question-columns'
import type { ResolvedFormField } from './form-resolved-field'

/** A help text holding a list, as `renderInlineMarkdown` draws it. */
const LIST_HELP = '<p>Bring:</p><ul><li>your passport</li><li>your ticket</li></ul>'

const question = (overrides: Partial<ResolvedFormField>): ResolvedFormField =>
  ({
    name: 'holiday',
    inputElement: 'input',
    htmlInputType: 'text',
    label: 'Holiday',
    placeholder: '',
    helpText: '',
    required: true,
    hidden: false,
    ...overrides,
  }) as ResolvedFormField

const drawn = (fields: readonly ResolvedFormField[]): string =>
  renderToStaticMarkup(
    <QuestionColumns fields={fields}>
      {fields.map((field) => (
        <FormFieldElement
          key={field.name}
          field={field}
          prefillValue={undefined}
          lockPrefill={false}
        />
      ))}
    </QuestionColumns>
  )

/** The element whose opening tag carries `marker`, as its opening tag. */
const openingTagWith = (html: string, marker: string): string => {
  const at = html.indexOf(marker)
  return html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1)
}

describe('a duration and a date range in the question columns', () => {
  const duration = question({
    name: 'break_length',
    inputElement: 'duration',
    label: 'Break length',
    width: 'third',
    dateParts: {
      kind: 'duration',
      first: 'Hours',
      second: 'Minutes',
      value: '{hours} h {minutes} min',
    },
  })
  const range = question({
    inputElement: 'date-range',
    width: 'half',
    helpTextHtml: LIST_HELP,
    dateParts: { kind: 'range', first: 'Start', second: 'End', value: '{start} to {end}' },
  })
  const html = drawn([duration, range])

  test('each group is the grid item that takes its share of the row', () => {
    expect(html).toStartWith('<div class="form-question-columns')
    expect(openingTagWith(html, 'data-date-parts="duration"')).toContain('data-width="third"')
    expect(openingTagWith(html, 'data-date-parts="range"')).toContain('data-width="half"')
  })

  test('the two boxes wrap inside the group rather than widen its cell', () => {
    expect(html.match(/<div class="flex flex-wrap gap-3">/g)).toHaveLength(2)
  })

  test("the range's help, a list, is a div keeping the id the group names", () => {
    expect(openingTagWith(html, 'data-date-parts="range"')).toContain(
      'aria-describedby="field-holiday-help"'
    )
    expect(openingTagWith(html, 'id="field-holiday-help"')).toStartWith('<div ')
    expect(html).toContain('<li>your passport</li>')
  })

  test('a group without help names none', () => {
    expect(openingTagWith(html, 'data-date-parts="duration"')).not.toContain('aria-describedby')
  })
})

describe('a question in a column whose help holds a list', () => {
  const html = drawn([
    question({ name: 'postcode', label: 'Postcode', width: 'third', helpTextHtml: LIST_HELP }),
  ])

  test('its control names the help, drawn as a div with that id', () => {
    expect(openingTagWith(html, 'name="postcode"')).toContain(
      'aria-describedby="field-postcode-help"'
    )
    expect(openingTagWith(html, 'id="field-postcode-help"')).toStartWith('<div ')
  })
})
