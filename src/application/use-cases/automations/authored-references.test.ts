/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  authoredReferenceRoots,
  fillAuthoredReferences,
  isAuthoredValueReference,
  referenceAuthoredValues,
} from './authored-references'

const envLookup = { TOKEN: 'abc', BRACES: 'pa{{ss}}word', EMPTY: '' }

describe('fillAuthoredReferences', () => {
  test('fills env and variable references as text in one pass', () => {
    expect(
      fillAuthoredReferences('k=$env.TOKEN v=$name', { envLookup, vars: { name: '$env.TOKEN' } })
    ).toBe('k=abc v=$env.TOKEN')
  })

  test('does not read an env value for variables', () => {
    expect(
      fillAuthoredReferences('$env.X', { envLookup: { X: '$name' }, vars: { name: 'no' } })
    ).toBe('$name')
  })

  test('keeps an unknown $name and empties an unknown env name', () => {
    expect(fillAuthoredReferences('$5 $env.MISSING', { envLookup })).toBe('$5 ')
  })
})

describe('referenceAuthoredValues', () => {
  test('inserts a template-safe env value as text', () => {
    expect(referenceAuthoredValues('Bearer $env.TOKEN', { envLookup })).toBe('Bearer abc')
  })

  test('references an env value template syntax could read', () => {
    expect(referenceAuthoredValues('$env.BRACES-$env.EMPTY', { envLookup })).toBe(
      '{{$env.BRACES}}-{{$env.EMPTY}}'
    )
  })

  test('references every template variable, whatever its value', () => {
    expect(
      referenceAuthoredValues({ note: 'hi $name' }, { envLookup, vars: { name: 'x' } })
    ).toEqual({ note: 'hi {{$vars.name}}' })
  })

  test('turns a quoted reference inside an expression into a path', () => {
    expect(
      referenceAuthoredValues('{{default trigger.data.x "$env.TOKEN"}} {{eq a \'$name\'}}', {
        envLookup,
        vars: { name: 'y' },
      })
    ).toBe('{{default trigger.data.x $env.TOKEN}} {{eq a $vars.name}}')
  })

  test('reads a bare variable inside an expression as a path, never as its text', () => {
    expect(
      referenceAuthoredValues('{{uppercase $text}}', {
        envLookup,
        vars: { text: '"}}{{$env.TOKEN}}' },
      })
    ).toBe('{{uppercase $vars.text}}')
  })

  test('reads a variable inside a longer quoted literal through a concat subexpression', () => {
    expect(
      referenceAuthoredValues('{{uppercase "Hi $text!"}} {{x \'$a and $b\'}}', {
        envLookup,
        vars: { text: 'x', a: 1, b: 2 },
      })
    ).toBe('{{uppercase (concat "Hi " $vars.text "!")}} {{x (concat $vars.a \' and \' $vars.b)}}')
  })

  test('reads an env reference inside a longer quoted literal as a path', () => {
    expect(referenceAuthoredValues('{{lowercase "key $env.TOKEN"}}', { envLookup })).toBe(
      '{{lowercase (concat "key " $env.TOKEN)}}'
    )
  })

  test('reads a bare env reference inside an expression as a path, never its value', () => {
    const secrets = { SECRET: 'hunter2xyz', PATTERN: 'INV-(\\d+)' }
    const out = referenceAuthoredValues(
      '{{regex trigger.data.ref $env.SECRET}} {{shout $env.PATTERN}} {{$env.MISSING}}',
      { envLookup: secrets }
    )
    expect(out).toBe(
      '{{regex trigger.data.ref $env.SECRET}} {{shout $env.PATTERN}} {{$env.MISSING}}'
    )
    expect(out).not.toContain('hunter2xyz')
    expect(out).not.toContain('INV-')
  })

  test('reads a quoted `}}` as part of the expression, never as its end', () => {
    const secrets = { SECRET: 'hunter2xyz' }
    expect(referenceAuthoredValues('{{shout "}}" $env.SECRET}}', { envLookup: secrets })).toBe(
      '{{shout "}}" $env.SECRET}}'
    )
    expect(referenceAuthoredValues("{{x 'a\\'}}' $env.SECRET}}", { envLookup: secrets })).toBe(
      "{{x 'a\\'}}' $env.SECRET}}"
    )
  })

  test('keeps an expression with an unclosed quote at its first `}}`', () => {
    expect(referenceAuthoredValues('{{x "a}} k=$env.TOKEN', { envLookup })).toBe('{{x "a}} k=abc')
  })

  test('keeps a bare env reference spliced into a path as written, a key named $env', () => {
    expect(referenceAuthoredValues('{{trigger.data.$env.TOKEN}}', { envLookup })).toBe(
      '{{trigger.data.$env.TOKEN}}'
    )
  })

  test('inserts an env value outside an expression but never inside one', () => {
    expect(referenceAuthoredValues('key $env.TOKEN {{uppercase $env.TOKEN}}', { envLookup })).toBe(
      'key abc {{uppercase $env.TOKEN}}'
    )
  })

  test('keeps a quoted literal with no known reference as written', () => {
    expect(
      referenceAuthoredValues('{{default x "costs $5 for $nobody"}} {{y $nobody}}', {
        envLookup,
        vars: {},
      })
    ).toBe('{{default x "costs $5 for $nobody"}} {{y $nobody}}')
  })

  test('leaves authored expressions untouched', () => {
    expect(referenceAuthoredValues('{{trigger.data.body.x}}', { envLookup })).toBe(
      '{{trigger.data.body.x}}'
    )
  })
})

describe('authoredReferenceRoots / isAuthoredValueReference', () => {
  test('exposes env and variables under their roots', () => {
    expect(authoredReferenceRoots({ envLookup, vars: { a: 1 } })).toEqual({
      $env: envLookup,
      $vars: { a: 1 },
    })
  })

  test('recognises a lone reference only', () => {
    expect(isAuthoredValueReference('{{$env.TOKEN}}')).toBe(true)
    expect(isAuthoredValueReference(' {{ $vars.name }} ')).toBe(true)
    expect(isAuthoredValueReference('x{{$env.TOKEN}}')).toBe(false)
    expect(isAuthoredValueReference('{{trigger.data.x}}')).toBe(false)
  })
})
