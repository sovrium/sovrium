/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { markRefusedFields, withFormNotice } from './form-refused-markup'

const page = [
  '<main><p>Intro</p>',
  '<form method="POST" data-form-name="join">',
  '<div class="form-field"><label for="field-email">Email</label>',
  '<input id="field-email" type="email" name="email"/></div>',
  '<div class="form-field"><label for="field-slug">Address</label>',
  '<input id="field-slug" type="text" name="slug" aria-describedby="help-slug"/></div>',
  '<input type="hidden" name="_idempotency" value="k"/>',
  '</form>',
  '<form data-form-name="other"><input type="text" name="slug"/></form></main>',
].join('')

describe('markRefusedFields', () => {
  const refusal = {
    errors: [{ name: 'slug', message: 'Address is already in use' }],
    answers: { email: 'g.hopper@navy.example', slug: 'grace-<hopper>', _idempotency: 'x' },
  }

  test('marks the refused field and draws its reason under it, inside the posted form only', () => {
    const html = markRefusedFields(page, 'join', refusal) ?? ''
    expect(html).toContain('aria-invalid="true" aria-describedby="help-slug field-error-join-slug"')
    expect(html).toContain('data-field-error="slug"')
    expect(html).toContain('>Address is already in use</div>')
    expect(html.match(/aria-invalid/g)?.length).toBe(1)
    expect(html).toContain('<form data-form-name="other"><input type="text" name="slug"/></form>')
  })

  test("finds the posted form on a form's own page, whose <main> names the form too", () => {
    const own = page.replace('<main>', '<main class="form-page" data-form-name="join">')
    const html = markRefusedFields(own, 'join', refusal) ?? ''
    expect(html).toContain('data-field-error="slug"')
    expect(withFormNotice(own, 'join', 'Too many answers')).toContain('role="alert"')
  })

  test('writes typed answers back, escaped, and leaves hidden fields alone', () => {
    const html = markRefusedFields(page, 'join', refusal) ?? ''
    expect(html).toContain('value="g.hopper@navy.example"')
    expect(html).toContain('value="grace-&lt;hopper&gt;"')
    expect(html).toContain('name="_idempotency" value="k"')
  })

  test('answers nothing for a page that does not draw the form', () => {
    expect(markRefusedFields('<main></main>', 'join', refusal)).toBeUndefined()
  })
})

describe('withFormNotice', () => {
  test('draws the notice, escaped, right above the posted form only', () => {
    const html = withFormNotice(page, 'join', 'Too <many> submissions') ?? ''
    expect(html).toContain(
      '<p>Intro</p><div data-form-error-message="join" role="alert" class="form-error-banner">' +
        'Too &lt;many&gt; submissions</div><form method="POST" data-form-name="join">'
    )
    expect(html.match(/data-form-error-message/g)?.length).toBe(1)
  })

  test('draws nothing on a page without the form', () => {
    expect(withFormNotice(page, 'absent', 'Too many submissions')).toBeUndefined()
  })

  test('marks a matrix on its group, its reason after its label, and posts back to the page', () => {
    const grid = [
      '<form method="POST" action="/api/forms/join/submissions?surface=embed" data-form-name="join">',
      '<div class="form-field" role="group" aria-labelledby="field-grid-legend">',
      '<div id="field-grid-legend">Rate it</div>',
      '<input type="radio" name="grid[a]" value="good" data-answer-of="grid"/>',
      '</div></form>',
    ].join('')
    const html =
      markRefusedFields(grid, 'join', {
        errors: [{ name: 'grid', message: 'Rate it is required' }],
        answers: {},
        page: '/pulse',
      }) ?? ''
    expect(html).toContain('role="group" aria-labelledby="field-grid-legend" aria-invalid="true"')
    expect(html).toContain('Rate it</div><div id="field-error-join-grid"')
    expect(html).toContain(
      'action="/api/forms/join/submissions?surface=embed&amp;returnTo=%2Fpulse"'
    )
  })

  test("writes a text area's answer back, escaped, in place of what it held", () => {
    const letter = [
      '<form method="POST" data-form-name="join">',
      '<textarea id="field-cover_letter" name="cover_letter"></textarea>',
      '</form>',
    ].join('')
    const html =
      markRefusedFields(letter, 'join', {
        errors: [],
        answers: { cover_letter: 'I bake rye & <strong>spelt</strong>' },
      }) ?? ''
    expect(html).toContain(
      '<textarea id="field-cover_letter" name="cover_letter">I bake rye &amp; &lt;strong&gt;spelt&lt;/strong&gt;</textarea>'
    )
  })
})
