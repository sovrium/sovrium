/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emptyValuePlacesOf, FILL_PLACES, markupPlacesOf } from './markup-places-service'

/** The places of `markup` holding the token `$v`, as `[place, text]`. */
const placesHolding = (markup: string): readonly (readonly [string, string])[] =>
  emptyValuePlacesOf(markup)
    .filter((place) => markup.slice(place.start, place.end).includes('$v'))
    .map((place) => [place.place, markup.slice(place.start, place.end)] as const)

describe('emptyValuePlacesOf: where a value is not text', () => {
  test.each([
    ['a script', '<script>go("$v", `$v`)</script>', '<script> element', 'go("$v", `$v`)'],
    ['a style element', '<style>p{color:$v}</style>', '<style> element', 'p{color:$v}'],
    ['a style attribute', '<p style="color: $v">', 'style attribute', 'color: $v'],
    ['a handler', `<b onclick="go('$v')">`, 'event handler (onclick)', "go('$v')"],
    ['an unquoted handler', '<b ONCLICK=go($v)>', 'event handler (onclick)', 'go($v)'],
    ['an srcdoc', '<iframe srcdoc="<p>$v</p>">', 'srcdoc attribute', '<p>$v</p>'],
    ['a tag name', '<h-$v>', 'tag name', 'h-$v'],
    ['an attribute name', '<a href="/" $v>', 'attribute name', '$v'],
    ['a name after a quoted value', '<a title="t"$v>', 'attribute name', '$v'],
    ['an animation value', '<svg><animate to="$v"/>', 'SVG animation value (to)', '$v'],
    [
      'a handler after a quoted `>`',
      '<a title="a>b" onclick="$v">',
      'event handler (onclick)',
      '$v',
    ],
    ['a handler after an abrupt comment', '<!--><b onclick="$v">', 'event handler (onclick)', '$v'],
  ])('finds %s', (_what, markup, place, text) => {
    expect(placesHolding(markup)).toContainEqual([place, text])
  })

  test.each([
    ['text', '<p>$v</p>'],
    ['a quoted value', '<p title="$v">'],
    ['an unquoted value', '<p title=$v>'],
    ['an address', '<a href="$v">'],
    ['a comment', '<!-- $v -->'],
    ['a textarea', '<textarea><b $v></textarea>'],
    ['a title', '<title>$v</title>'],
    ['a noscript image', '<noscript><img src="/p?x=$v"></noscript><p>$v</p>'],
    ['an animation name', '<svg><set attributeName="$v"/>'],
  ])('finds nothing in %s (the control)', (_what, markup) => {
    expect(placesHolding(markup)).toEqual([])
  })
})

describe('emptyValuePlacesOf: where the markup can be read two ways', () => {
  test('a script whose body opens a comment, then a script, runs to the end', () => {
    const markup = '<script><!-- <script></script> $v </script><p>$v</p>'
    expect(placesHolding(markup)).toEqual([['<script> element', markup.slice(8)]])
  })

  test('a title inside possible SVG whose readings disagree runs to the end', () => {
    const markup = '<svg><title><a title="</title><b $v>"></title></svg><p>$v</p>'
    expect(placesHolding(markup).at(-1)?.[1]).toEndWith('<p>$v</p>')
  })

  test('a noscript whose readings disagree runs to the end', () => {
    const markup = '<noscript><a title="</noscript><b $v>"></a></noscript><p>$v</p>'
    expect(placesHolding(markup).at(-1)?.[1]).toEndWith('<p>$v</p>')
  })

  test('a CDATA section in possible SVG that ends past its first `>` runs to the end', () => {
    const markup = '<svg><![CDATA[ > <a onclick="]]> $v ">'
    expect(placesHolding(markup)).toEqual([['CDATA section', markup.slice(5)]])
  })

  test('a CDATA section that ends at its first `>` is a comment (the control)', () => {
    expect(placesHolding('<svg><![CDATA[ .a{fill:red} ]]></svg><p>$v</p>')).toEqual([])
  })

  test('a title inside SVG with no markup in its body is text (the control)', () => {
    expect(placesHolding('<svg><title>$v</title></svg>')).toEqual([])
  })
})

describe('emptyValuePlacesOf: a value that would open a tag', () => {
  test.each([
    ['after a `<` written as text', '<p><$v x', '$v'],
    ['after a `</` written as text', '<p></$v x', '$v'],
    ['in a raw-text body', '<xmp></$v-a <b>', '$v-a'],
  ])('finds the tag name %s', (_what, markup, text) => {
    expect(placesHolding(markup)).toContainEqual(['tag name', text])
  })

  test('finds nothing after a `<` inside a quoted value (the control)', () => {
    expect(placesHolding('<p title="<$v">')).toEqual([])
  })
})

/** The fill-only places of `markup`, as `[place, text]`. */
const fillPlaces = (markup: string): readonly (readonly [string, string])[] =>
  markupPlacesOf(markup)
    .filter((place) => Object.values<string>(FILL_PLACES).includes(place.place))
    .map((place) => [place.place, markup.slice(place.start, place.end)] as const)

describe('markupPlacesOf: the places the fill alone reads', () => {
  test('finds comments, bogus comments and unquoted values, none of them empty places', () => {
    const markup = '<!-- $v --><!x $v><p title=$v class="c">'
    expect(fillPlaces(markup)).toEqual([
      ['comment', '<!-- $v -->'],
      ['comment', '<!x $v>'],
      ['unquoted attribute value', '$v'],
    ])
    expect(emptyValuePlacesOf(markup)).not.toContainEqual(
      expect.objectContaining({ place: 'comment' })
    )
  })

  test('finds a comment inside a body read both ways', () => {
    expect(fillPlaces('<noscript><!-- $v --></noscript>')).toContainEqual([
      'comment',
      '<!-- $v -->',
    ])
  })
})
