/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseHtmlElementTree,
  type HtmlElementNode,
} from '@/domain/kernel/sanitize/html-element-tree'
import { elementsUnder, extractWebflowForm, foldedText, hasClass } from './webflow-site-forms'

const wrapperOf = (html: string): HtmlElementNode => {
  const tree = parseHtmlElementTree(html)
  if (!tree.ok) throw new Error(tree.reason)
  const wrapper = elementsUnder(tree.nodes).find((element) => hasClass(element, 'w-form'))
  if (wrapper === undefined) throw new Error('no w-form')
  return wrapper
}

const CONTACT = `<div class="w-form"><form id="email-form" name="email-form" data-name="Mooring request" method="get">
<label for="name">Name</label><input class="w-input" name="name" id="name" type="text" required="">
<label for="email">Email</label><input class="w-input" name="email" id="email" type="email" required="" placeholder="you@harbour.test">
<label for="berth-size">Boat length</label><select id="berth-size" name="berth-size"><option value="under-8">Under 8 metres</option><option value="over-8">8 metres and over</option></select>
<label for="message">Anything?</label><textarea id="message" name="message"></textarea>
<input type="submit" value="Send request" class="w-button"></form>
<div class="w-form-done"><div>Thank you.</div></div><div class="w-form-fail"><div>Something went wrong.</div></div></div>`

const titleOf = (html: string) =>
  extractWebflowForm(wrapperOf(html), '/contact', 0, new Set()).title

describe('extractWebflowForm', () => {
  const form = extractWebflowForm(wrapperOf(CONTACT), '/contact', 0, new Set())

  test('is identified by its page path and position (fact c7)', () => {
    expect(form.sourceId).toBe('/contact#form-0')
  })

  test('is named by the slug of its Designer name', () => {
    expect(form.name).toBe('mooring-request')
  })

  test('is titled by its Designer name as written, the slug kept as its name', () => {
    expect(form.title).toBe('Mooring request')
  })

  test('falls back to its name, then to the first heading of the form block, for a title', () => {
    expect(titleOf('<div class="w-form"><form name="Quote request"></form></div>')).toBe(
      'Quote request'
    )
    expect(
      titleOf('<div class="w-form"><h3>Book a  berth</h3><form><input name="email"></form></div>')
    ).toBe('Book a berth')
    expect(titleOf('<div class="w-form"><form><input name="email"></form></div>')).toBeUndefined()
  })

  test('writes token-like text of its title escaped', () => {
    expect(titleOf('<div class="w-form"><form data-name="Ask $app.name"></form></div>')).toBe(
      'Ask \\$app.name'
    )
  })

  test('holds each input, select and textarea in page order, the submit button left out', () => {
    expect(form.fields.map((field) => [field.name, field.inputType])).toEqual([
      ['name', 'text'],
      ['email', 'email'],
      ['berth-size', 'select'],
      ['message', 'textarea'],
    ])
  })

  test('reads labels, required flags, placeholders and options', () => {
    expect(form.fields[0]).toMatchObject({ label: 'Name', required: true })
    expect(form.fields[1]?.placeholder).toBe('you@harbour.test')
    expect(form.fields[2]?.options).toEqual([
      { value: 'under-8', label: 'Under 8 metres' },
      { value: 'over-8', label: '8 metres and over' },
    ])
    expect(form.fields[3]?.required).toBe(false)
  })

  test('reads the method and the messages shown after a submit', () => {
    expect(form).toMatchObject({
      method: 'get',
      successMessage: 'Thank you.',
      errorMessage: 'Something went wrong.',
    })
    expect(form.action).toBeUndefined()
  })

  test('takes a name the site does not already use', () => {
    const again = extractWebflowForm(wrapperOf(CONTACT), '/', 1, new Set(['mooring-request']))
    expect(again.name).toBe('mooring-request-2')
    expect(again.sourceId).toBe('/#form-1')
  })

  test('a radio group is one field with its options, a wrapping label naming each', () => {
    const radios = extractWebflowForm(
      wrapperOf(
        `<div class="w-form"><form data-name="1 Size"><label><input type="radio" name="size" value="s"><span>Small</span></label>` +
          `<label><input type="radio" name="size" value="l"><span>Large</span></label>` +
          `<label class="w-checkbox"><input type="checkbox" name="terms"><span>I agree</span></label></form></div>`
      ),
      '/',
      0,
      new Set()
    )
    expect(radios.name).toBe('form-1-size')
    expect(radios.fields).toEqual([
      {
        name: 'size',
        inputType: 'radio',
        required: false,
        options: [
          { value: 's', label: 'Small' },
          { value: 'l', label: 'Large' },
        ],
      },
      { name: 'terms', label: 'I agree', inputType: 'checkbox', required: false },
    ])
  })

  test('an unknown input type is a text field, and a nameless one is named by position', () => {
    const odd = extractWebflowForm(
      wrapperOf(
        '<div class="w-form"><form method="post" action="/subscribe"><input type="search"></form></div>'
      ),
      '/',
      0,
      new Set()
    )
    expect(odd).toMatchObject({ name: 'form', method: 'post', action: '/subscribe' })
    expect(odd.fields).toEqual([{ name: 'field-1', inputType: 'text', required: false }])
  })
})

describe('foldedText', () => {
  test('folds white space across the text of nested nodes', () => {
    const tree = parseHtmlElementTree('<p>Harbour\n   <strong>Studio</strong></p>')
    expect(tree.ok && foldedText(tree.nodes)).toBe('Harbour Studio')
  })
})
