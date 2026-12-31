/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FIELD_LABEL_CLASS } from './form-field-chrome'
import { applyPlacedFormStyle } from './form-own-style'
import { applyFormPartClasses } from './form-part-classes'
import type { Form } from '@/domain/models/app/forms'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

const styles = (
  parts: Readonly<Record<string, string>>,
  partFloors: Readonly<Record<string, string>> = {}
): ComponentDesignResolution => ({ replace: false, root: '', parts, floor: '', partFloors })

const FORM = [
  '<h2 class="form-title">Book a demo</h2>',
  '<p class="form-description">Ten minutes.</p>',
  '<form class="flex flex-col" data-form-name="demo">',
  '<span style="display:contents"><input type="text" name="_hp" tabindex="-1"/></span>',
  `<label for="field-name" class="${FIELD_LABEL_CLASS}">Name</label>`,
  '<input id="field-name" type="text" name="name"/>',
  '<select id="field-covers" name="covers"></select>',
  '<input id="field-ok" type="checkbox" name="ok"/>',
  '<label for="field-ok-yes">Yes</label>',
  '<button type="submit" class="h-9 px-4">Send</button>',
  '</form>',
].join('')

describe('applyFormPartClasses', () => {
  test('a form whose node names no part comes back byte for byte', () => {
    expect(applyFormPartClasses(FORM, undefined)).toBe(FORM)
    expect(applyFormPartClasses(FORM, styles({}))).toBe(FORM)
  })

  test('puts each part on the elements it names', () => {
    const html = applyFormPartClasses(
      FORM,
      styles({
        title: 'text-lg',
        description: 'text-sm',
        body: 'grid',
        label: 'uppercase',
        input: 'h-10',
        submit: 'h-10',
      })
    )
    expect(html).toContain('<h2 class="form-title text-lg">')
    expect(html).toContain('<p class="form-description text-sm">')
    expect(html).toContain('<form class="flex-col grid"')
    expect(html).toContain(`class="${FIELD_LABEL_CLASS} uppercase">Name</label>`)
    expect(html).toContain('<input id="field-name" type="text" name="name" class="h-10"/>')
    expect(html).toContain('<select id="field-covers" name="covers" class="h-10">')
    expect(html).toContain('<button type="submit" class="px-4 h-10">')
  })

  test('puts the optional part on the word after an optional label, and on nothing else', () => {
    const html = `<label class="${FIELD_LABEL_CLASS}">Note <span class="text-muted-foreground" data-form-optional-mark="">Optional</span></label>`
    const styled = applyFormPartClasses(html, styles({ optional: 'italic' }))
    expect(styled).toContain(
      '<span class="text-muted-foreground italic" data-form-optional-mark="">Optional</span>'
    )
    expect(styled).toContain(`<label class="${FIELD_LABEL_CLASS}">`)
    expect(applyFormPartClasses(html, styles({ label: 'uppercase' }))).not.toContain('italic')
  })

  test('leaves the honeypot, a box and an option label alone', () => {
    const html = applyFormPartClasses(FORM, styles({ input: 'h-10', label: 'uppercase' }))
    expect(html).toContain('<input type="text" name="_hp" tabindex="-1"/>')
    expect(html).toContain('<input id="field-ok" type="checkbox" name="ok"/>')
    expect(html).toContain('<label for="field-ok-yes">Yes</label>')
  })

  test('the submit floor lands after the author’s classes', () => {
    const html = applyFormPartClasses(
      FORM,
      styles({ submit: 'focus-visible:ring-0' }, { submit: 'focus-visible:ring-2' })
    )
    expect(html).toContain('class="h-9 px-4 focus-visible:ring-2"')
  })

  test('sizes a Select by the input part: its skeleton trigger and its island props', () => {
    const select = [
      '<form>',
      '<div data-island="form-field" data-island-props="{&quot;kind&quot;:&quot;select&quot;,&quot;name&quot;:&quot;covers&quot;}">',
      '<button type="button" role="combobox" class="rounded-lg data-[size=default]:h-8 w-full" data-slot="select-trigger" data-size="default" data-name="covers">',
      '</button></div>',
      '<div data-island="form-field" data-island-props="{&quot;kind&quot;:&quot;date&quot;}"></div>',
      '</form>',
    ].join('')
    const html = applyFormPartClasses(select, styles({ input: 'h-10 w-full' }))
    expect(html).toContain(
      'class="rounded-lg data-[size=default]:h-8 h-10 w-full" data-slot="select-trigger" data-name="covers">'
    )
    expect(html).not.toContain('data-size="default"')
    expect(html).toContain(
      'data-island-props="{&quot;triggerClassName&quot;:&quot;h-10 w-full&quot;,&quot;kind&quot;:&quot;select&quot;,'
    )
    expect(html).toContain('data-island-props="{&quot;kind&quot;:&quot;date&quot;}"')
  })

  test('carries the error part on the form for the runtime to apply', () => {
    const html = applyFormPartClasses(FORM, styles({ error: 'text-error' }))
    expect(html).toContain('<form data-error-class="text-error" class="flex flex-col"')
  })

  test('carries the summary part on the form for the error banner the runtime draws', () => {
    const html = applyFormPartClasses(FORM, styles({ summary: 'border-4 p-6' }))
    expect(html).toContain('<form data-summary-class="border-4 p-6" class="flex flex-col"')
  })
})

const DEMO = { name: 'demo', fields: [] } as unknown as Form

describe('applyPlacedFormStyle', () => {
  test("leaves the placing node's props.className off the <form>: it belongs to the wrapper", () => {
    expect(
      applyPlacedFormStyle(FORM, undefined, DEMO, { props: { className: 'max-w-xl px-6' } })
    ).toBe(FORM)
  })

  test("lays the <form> out with the node's body part", () => {
    const html = applyPlacedFormStyle(FORM, undefined, DEMO, {
      classes: { parts: { body: 'grid grid-cols-2 gap-4' } },
    })
    expect(html).toContain('<form class="flex-col grid grid-cols-2 gap-4"')
  })
})

describe("a form's own parts and questions", () => {
  const QUESTIONS = [
    '<form class="flex" data-form-name="demo">',
    '<div class="form-field flex"><input type="text" name="email"/></div>',
    '<div class="form-field flex"><div class="form-radio-option"><input type="radio" name="budget" value="s"/></div></div>',
    '</form>',
  ].join('')

  test("draws a question's own className after the field part, on that question alone", () => {
    const html = applyFormPartClasses(QUESTIONS, styles({ field: 'p-2' }), {
      classNames: { budget: 'p-4' },
    })
    expect(html).toContain('<div class="form-field flex p-2"><input type="text" name="email"/>')
    expect(html).toContain('<div class="form-field flex p-4"><div class="form-radio-option">')
  })

  test('puts the option part on each choice, and carries the ending to the runtime', () => {
    const html = applyFormPartClasses(QUESTIONS, styles({ option: 'rounded-full', ending: 'p-8' }))
    expect(html).toContain('<div class="form-radio-option rounded-full">')
    expect(html).toContain('<form data-ending-class="p-8" class="flex"')
  })

  test("writes a form's own design on its root alone", () => {
    const form = {
      name: 'demo',
      fields: [],
      design: { colors: { primary: '#0f766e' }, radius: { lg: '0px' } },
    } as unknown as Form
    const html = applyPlacedFormStyle(QUESTIONS, undefined, form, undefined)
    expect(html).toStartWith(
      '<style data-form-design-style="">[data-form-design="demo"]{--color-primary:#0f766e;--primary:#0f766e;--radius-lg:0px}</style><div data-form-root="" data-form-design="demo">'
    )
  })
})
