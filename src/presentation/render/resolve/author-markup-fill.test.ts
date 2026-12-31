/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { fillAuthorMarkup, opensOnHeld, type MarkupFill } from './author-markup-fill'

/** A `$param.x` pass whose segment is `value`. */
const passFor = (value: string): MarkupFill => ({
  fill: (text, encode) => text.replaceAll('$param.x', encode === undefined ? value : encode(value)),
  held: (namespace) => namespace === 'param',
})

const fillWith = (markup: string, value: string): string =>
  fillAuthorMarkup(markup, passFor(value), escapeHtmlAttribute)

const SCRIPT = 'javascript:alert(1)'

describe('fillAuthorMarkup: an address a held value begins', () => {
  test.each([
    ['after a space', '<a href="$param.x">', '<a href="">'],
    ['in any case', '<a HREF="$param.x">', '<a HREF="">'],
    ['after a slash', '<a/href="$param.x">', '<a/href="">'],
    ['after a closing quote', '<a title="z"href="$param.x">', '<a title="z"href="">'],
    ['after a quoted `>`', '<a title="a>b" href="$param.x">', '<a title="a>b" href="">'],
    ['in an SVG link', '<svg><a xlink:href="$param.x">', '<svg><a xlink:href="">'],
    ['in an object', '<object data="$param.x">', '<object data="">'],
    ['unquoted, written quoted', '<a href=$param.x title=t>', '<a href="" title=t>'],
    ['after author spaces', '<a href="\n $param.x">', '<a href="">'],
    ['after a space reference', '<a href="&#32;$param.x">', '<a href="">'],
    ['after a tab reference', '<a href="&Tab;$param.x">', '<a href="">'],
    ['past a held address', '<a href="$param.x"src="$param.x">', '<a href=""src="">'],
  ])('is left empty %s', (_where, markup, expected) => {
    expect(fillWith(markup, SCRIPT)).toBe(expected)
  })

  test.each(['https://partner.example/welcome', '/welcome'])(
    'is written when it is %s',
    (value) => {
      expect(fillWith('<a href="$param.x"><img src=$param.x>', value)).toBe(
        `<a href="${value}"><img src=${value}>`
      )
    }
  )

  test('is filled as written after the author’s own text', () => {
    expect(fillWith('<a href="/go/$param.x">', SCRIPT)).toBe(`<a href="/go/${SCRIPT}">`)
  })

  test('holds each image candidate, keeping its descriptor', () => {
    expect(fillWith('<img srcset="$param.x 2x, /a.avif 1x">', SCRIPT)).toBe(
      '<img srcset="/a.avif 1x">'
    )
    expect(fillWith('<img srcset="$param.x 2x">', '/b.avif')).toBe('<img srcset="/b.avif 2x">')
  })
})

describe('fillAuthorMarkup: where else a value lands', () => {
  test('writes the spaces of a value in an unquoted attribute as references', () => {
    expect(fillWith('<span title=$param.x>', 'x autofocus onfocus=alert(1)')).toBe(
      '<span title=x&#32;autofocus&#32;onfocus=alert(1)>'
    )
  })

  test('keeps the spaces of a value in a quoted attribute or in text', () => {
    expect(fillWith('<p title="$param.x">$param.x</p>', 'a b')).toBe('<p title="a b">a b</p>')
  })

  test.each([
    ['a script', '<script>go("$param.x", `$param.x`)</script>', '<script>go("", ``)</script>'],
    ['a style element', '<style>p{color:$param.x}</style>', '<style>p{color:}</style>'],
    ['a style attribute', '<p style="color: $param.x">', '<p style="color: ">'],
    ['an event handler', `<button onclick="go('$param.x')">`, `<button onclick="go('')">`],
    ['an unquoted handler', '<b onclick=go($param.x)>', '<b onclick=go()>'],
    ['an srcdoc', '<iframe srcdoc="<p>$param.x</p>">', '<iframe srcdoc="<p></p>">'],
    ['a tag name', '<h-$param.x>T</h-$param.x>', '<h->T</h->'],
    ['an attribute name', '<a href="/home" $param.x>', '<a href="/home" >'],
    [
      'an SVG animation value',
      '<svg><set attributeName="href" to="$param.x"/>',
      '<svg><set attributeName="href" to=""/>',
    ],
    [
      'a script inside SVG',
      '<svg><script>go("$param.x")</script></svg>',
      '<svg><script>go("")</script></svg>',
    ],
    [
      'an address inside an srcdoc',
      `<iframe srcdoc="<a href='$param.x'>">`,
      `<iframe srcdoc="<a href=''>">`,
    ],
  ])('writes a value in %s empty, the author’s text kept', (_where, markup, expected) => {
    expect(fillWith(markup, 'red onload=alert(1)')).toBe(expected)
  })

  test('writes the same values in text and attribute values (the control)', () => {
    expect(
      fillWith(
        '<p title="$param.x" data-step=$param.x>$param.x</p><textarea>$param.x</textarea>',
        'a b'
      )
    ).toBe('<p title="a b" data-step=a&#32;b>a b</p><textarea>a b</textarea>')
  })

  test('leaves a token it does not fill as written, in a script too', () => {
    expect(fillWith('<script>go($el.value, `${x}`)</script>', 'v')).toBe(
      '<script>go($el.value, `${x}`)</script>'
    )
  })

  test('writes a value empty from where the markup can be read two ways', () => {
    expect(
      fillWith('<svg><title><a title="</title><b $param.x>"></title></svg><p>$param.x</p>', 'v')
    ).toBe('<svg><title><a title="</title><b >"></title></svg><p></p>')
  })

  test.each([
    ['after a `<` written as text', '<p><$param.x x</p>', 'p', '<p>< x</p>'],
    ['after a `</` written as text', '<p></$param.x x</p>', 'p', '<p></ x</p>'],
    [
      'after a `</` in a raw-text body',
      '<xmp></$param.x <b>t</b></xmp>',
      'xmp',
      '<xmp></ <b>t</b></xmp>',
    ],
  ])('writes a value that would open a tag %s empty', (_where, markup, value, expected) => {
    expect(fillWith(markup, value)).toBe(expected)
  })

  test.each([
    ['closes it with `!`', '<!-- a --$param.x> <b>t</b> -->', '!', '<!-- a --&#33;> <b>t</b> -->'],
    ['closes it with `-`', '<!--$param.x> <b>t</b> -->', '-', '<!--&#45;> <b>t</b> -->'],
    ['opens one', '<!-$param.x> <b>t</b> -->', '-', '<!-&#45;> <b>t</b> -->'],
    ['is empty', '<!-- a --$param.x> <b>t</b> -->', '', '<!-- a -- > <b>t</b> -->'],
  ])('keeps a comment one where a value %s', (_where, markup, value, expected) => {
    expect(fillWith(markup, value)).toBe(expected)
  })

  test.each([
    ['an attribute', '<p title=$param.x class=c>', '<p title="" class=c>'],
    ['a style attribute', '<p style=$param.x class=c>', '<p style="" class=c>'],
    ['a handler', '<p onclick=$param.x class=c>', '<p onclick="" class=c>'],
  ])('writes `""` for %s an empty value leaves unquoted', (_where, markup, expected) => {
    expect(fillWith(markup, '')).toBe(expected)
  })

  test('keeps the author text of an unquoted value an empty value is part of (the control)', () => {
    expect(fillWith('<p title=a$param.x class=c><!-- $param.x -->', '')).toBe(
      '<p title=a class=c><!--   -->'
    )
  })

  test('fills prose with `prose` and a tag with `fill`', () => {
    const pass: MarkupFill = {
      fill: (text) => text.replaceAll('$param.x', 'stored'),
      prose: (text) => text.replaceAll('$param.x', 'formatted'),
      held: () => false,
    }
    expect(fillAuthorMarkup('<a title="$param.x">$param.x</a>', pass, (v) => v)).toBe(
      '<a title="stored">formatted</a>'
    )
  })
})

const held = (namespace: string): boolean => namespace === 'param'

describe('opensOnHeld', () => {
  test('reads the namespace past what the address parser strips', () => {
    expect(opensOnHeld(' \t&#x09;&#32;&NewLine;$param.x', held)).toBe(true)
  })

  test('does not hold a value the author begins', () => {
    expect(opensOnHeld('/go/$param.x', held)).toBe(false)
    expect(opensOnHeld('&amp;$param.x', held)).toBe(false)
    expect(opensOnHeld('$record.x', held)).toBe(false)
  })
})
