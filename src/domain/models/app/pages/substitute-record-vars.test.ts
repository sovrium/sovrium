/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RESERVED_TOKEN_NAMESPACES,
  isRecordFieldRef,
  isTokenNamespace,
  printableRecordFields,
  recordFieldRefsIn,
  repeatElementScalars,
  scopedTokensIn,
  substituteRecordVars,
  withDisplayLabels,
  substituteScopedVars,
  RECORD_TEXT_KEY,
  withRecordText,
  withScopesText,
} from './substitute-record-vars'

describe('substituteRecordVars', () => {
  test('substitutes a single $record.<field> placeholder', () => {
    expect(substituteRecordVars('$record.name', { name: 'Alpha' })).toBe('Alpha')
  })

  test('substitutes multiple placeholders interleaved with literals', () => {
    expect(substituteRecordVars('/portal/projects/$record.id', { id: 'p1' })).toBe(
      '/portal/projects/p1'
    )
  })

  test('substitutes multiple distinct placeholders in one template', () => {
    expect(
      substituteRecordVars('$record.first $record.last', { first: 'Ada', last: 'Lovelace' })
    ).toBe('Ada Lovelace')
  })

  test('coerces non-string values to strings', () => {
    expect(substituteRecordVars('$record.count', { count: 42 })).toBe('42')
    expect(substituteRecordVars('$record.flag', { flag: true })).toBe('true')
  })

  test('renders missing fields as empty string', () => {
    expect(substituteRecordVars('label=$record.missing', {})).toBe('label=')
  })

  test('treats null as missing (empty string), NOT the literal "null"', () => {
    expect(substituteRecordVars('$record.value', { value: null })).toBe('')
  })

  test('leaves non-matching text untouched', () => {
    expect(substituteRecordVars('plain text', { id: 'x' })).toBe('plain text')
  })

  test('only matches the documented [a-zA-Z0-9_] field-name charset', () => {
    // `$record.foo-bar` should match `$record.foo` and leave `-bar` literal.
    expect(substituteRecordVars('$record.foo-bar', { foo: 'X' })).toBe('X-bar')
  })
  test('applies transformValue to the substituted VALUE and never to the template', () => {
    expect(
      substituteRecordVars('<p>$record.bio</p>', { bio: '<b>x</b>' }, (v) =>
        v.replace(/</g, '&lt;').replace(/>/g, '&gt;')
      )
    ).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>')
  })
})

describe('substituteRecordVars fallback chain', () => {
  test('falls back to the next field when the first is null', () => {
    expect(
      substituteRecordVars('$record.title|$record.slug', { title: null, slug: 'my-link' })
    ).toBe('my-link')
  })

  test('falls back when the first field is an EMPTY string, not only when null', () => {
    expect(substituteRecordVars('$record.title|$record.slug', { title: '', slug: 'my-link' })).toBe(
      'my-link'
    )
  })

  test('keeps the first field when it has a value', () => {
    expect(
      substituteRecordVars('$record.title|$record.slug', { title: 'Docs', slug: 'my-link' })
    ).toBe('Docs')
  })

  test('resolves to empty when every candidate in the chain is empty', () => {
    expect(substituteRecordVars('[$record.a|$record.b]', { a: null })).toBe('[]')
  })

  test('chains more than two candidates', () => {
    expect(
      substituteRecordVars('$record.a|$record.b|$record.c', { a: null, b: '', c: 'third' })
    ).toBe('third')
  })

  test('a SPACED pipe is literal text, not a chain', () => {
    expect(substituteRecordVars('$record.name | Sovrium', { name: 'Docs', Sovrium: 'NO' })).toBe(
      'Docs | Sovrium'
    )
  })

  test('a pipe not followed by $record. is literal text', () => {
    expect(substituteRecordVars('$record.a|b', { a: 'X', b: 'NO' })).toBe('X|b')
  })

  test('applies transformValue to the WINNING candidate only', () => {
    expect(
      substituteRecordVars('$record.title|$record.slug', { title: null, slug: '<b>' }, (v) =>
        v.replace(/</g, '&lt;')
      )
    ).toBe('&lt;b>')
  })
})

describe('recordFieldRefsIn', () => {
  test('names every field a template references, in source order', () => {
    expect(recordFieldRefsIn('$record.type — $record.category')).toEqual(['type', 'category'])
  })

  test('is empty for a string that references none', () => {
    expect(recordFieldRefsIn('plain text with a $ and a record. in it')).toEqual([])
  })

  test('reads the SAME grammar the substituter resolves', () => {
    // The two share one literal, and this is what that buys: a name the reader
    // reports is a name the substituter replaces. Two spellings would drift in
    // exactly one direction — a reference nothing refuses and nothing resolves.
    const template = '$record.foo-bar/$record.a_1'
    for (const field of recordFieldRefsIn(template)) {
      expect(substituteRecordVars(template, { [field]: 'X' })).not.toContain(`$record.${field}`)
    }
    expect(recordFieldRefsIn(template)).toEqual(['foo', 'a_1'])
  })
})

describe('isRecordFieldRef', () => {
  test('accepts a value that is WHOLLY one reference', () => {
    expect(isRecordFieldRef('$record.type')).toBe(true)
  })

  test('rejects a template that merely CONTAINS one', () => {
    // The distinction is what lets a decode-time value check stand down: a
    // wholly-referential value has no value yet, while `Role: $record.name` is
    // still a string every existing check applies to.
    expect(isRecordFieldRef('Role: $record.name')).toBe(false)
    expect(isRecordFieldRef('$record.a$record.b')).toBe(false)
  })

  test('rejects a bare prefix, a dotted suffix, and a non-string', () => {
    expect(isRecordFieldRef('$record.')).toBe(false)
    expect(isRecordFieldRef('$record.a.b')).toBe(false)
    expect(isRecordFieldRef(undefined)).toBe(false)
  })
})

describe('repeatElementScalars', () => {
  test('passes a scalar through unchanged, whatever its type', () => {
    expect(repeatElementScalars({ name: 'fetch', attempts: 3, ok: false })).toEqual({
      name: 'fetch',
      attempts: 3,
      ok: false,
    })
  })

  test('leaves `null` alone, so the substituter still resolves it to the empty string', () => {
    // A null column MEANS nothing to a reader, and that rule is the
    // substituter's, not this projection's — so the projection must not
    // intercept it.
    expect(substituteRecordVars('$record.note', repeatElementScalars({ note: null }))).toBe('')
  })

  test('a key the element does not carry resolves to nothing rather than leaking the outer record', () => {
    // `scope` is on the DRAWER record and on no element. This is the assertion
    // that fails a build resolving a copy against the drawer.
    expect(substituteRecordVars('$record.scope', repeatElementScalars({ name: 'save' }))).toBe('')
  })

  test('maps an object- or array-valued key to its own token, so it survives VERBATIM', () => {
    const scalars = repeatElementScalars({ payload: { attempts: 1 }, tags: ['a'] })
    expect(substituteRecordVars('Charge : $record.payload', scalars)).toBe(
      'Charge : $record.payload'
    )
    expect(substituteRecordVars('$record.tags', scalars)).toBe('$record.tags')
  })

  test('never emits [object Object], the coercion this projection exists to avoid', () => {
    const rendered = substituteRecordVars(
      '$record.payload',
      repeatElementScalars({ payload: { attempts: 1 } })
    )
    expect(rendered).not.toContain('[object Object]')
  })

  test('a token it re-emits is one the substituter can still see', () => {
    // The projection writes the token back out; a second pass against an
    // element that DOES carry the key scalar must therefore resolve it. This is
    // what pins the two spellings together.
    const once = substituteRecordVars('$record.payload', repeatElementScalars({ payload: {} }))
    expect(substituteRecordVars(once, { payload: 'flat' })).toBe('flat')
  })

  test('a non-object element carries no keys at all', () => {
    expect(repeatElementScalars('fetch')).toEqual({})
    expect(repeatElementScalars(['fetch'])).toEqual({})
    expect(repeatElementScalars(null)).toEqual({})
    expect(repeatElementScalars(undefined)).toEqual({})
  })
})

describe('withDisplayLabels', () => {
  test('a relationship with a resolved label prints the label, and the key stays readable elsewhere', () => {
    const record = { id: 7, company: 1, _display: { company: 'Acme Robotics' } }
    expect(substituteRecordVars('$record.company', withDisplayLabels(record))).toBe('Acme Robotics')
    // An address site substitutes the record as stored, so it keeps the key.
    expect(substituteRecordVars('/companies/$record.company', record)).toBe('/companies/1')
  })

  test('a relationship with no label keeps its key', () => {
    const record = { company: 1, owner: 2, _display: { company: 'Acme Robotics' } }
    expect(withDisplayLabels(record)['owner']).toBe(2)
  })

  test('a to-many label list reads as a comma-separated list', () => {
    expect(withDisplayLabels({ tags: [1, 2], _display: { tags: ['Red', 'Blue'] } })['tags']).toBe(
      'Red, Blue'
    )
  })

  test('a record carrying no labels is returned as is', () => {
    const record = { company: 1 }
    expect(withDisplayLabels(record)).toBe(record)
    expect(withDisplayLabels({ company: 1, _display: null })['company']).toBe(1)
  })
})

describe('substituteRecordVars with a token namespace', () => {
  test('resolves `$<token>.` against the record and leaves `$record.` alone', () => {
    expect(substituteRecordVars('$leg.from → $record.to', { from: 'Lyon' }, undefined, 'leg')).toBe(
      'Lyon → $record.to'
    )
  })

  test('chains within the named namespace only', () => {
    expect(substituteRecordVars('$leg.a|$leg.b', { b: 'B' }, undefined, 'leg')).toBe('B')
    expect(substituteRecordVars('$leg.a|$record.b', { a: 'A' }, undefined, 'leg')).toBe(
      'A|$record.b'
    )
  })

  test('does not read a namespace that merely starts with the token', () => {
    expect(substituteRecordVars('$legs.from', { from: 'Lyon' }, undefined, 'leg')).toBe(
      '$legs.from'
    )
  })
})

describe('substituteScopedVars', () => {
  test('resolves every namespace it is handed in one pass, and no other', () => {
    expect(
      substituteScopedVars('$stop.city, leg from $leg.from, for $record.name, $param.id', {
        record: { name: 'Ada' },
        leg: { from: 'Lyon' },
        stop: { city: 'Modane' },
      })
    ).toBe('Modane, leg from Lyon, for Ada, $param.id')
  })

  test('never re-scans a substituted value for tokens', () => {
    // A value holding the TEXT of another token prints that text: one pass.
    expect(
      substituteScopedVars('$leg.note', {
        leg: { note: '$record.secret' },
        record: { secret: 'hunter2' },
      })
    ).toBe('$record.secret')
  })

  test('a digit cannot start a namespace, so a price is never a token', () => {
    expect(substituteScopedVars('$1.50', { 1: { 50: 'x' } })).toBe('$1.50')
  })
})

describe('an escaped token', () => {
  const record = { photo: 'alps.jpg', name: 'Alps crossing' }

  test('prints the token as written, without its backslash', () => {
    expect(substituteRecordVars('coverImage: \\$record.photo', record)).toBe(
      'coverImage: $record.photo'
    )
  })

  test('leaves an unescaped token beside it filled', () => {
    expect(substituteRecordVars('\\$record.name is $record.name', record)).toBe(
      '$record.name is Alps crossing'
    )
  })

  test('escapes one token, never a chain: the rest of the chain is still filled', () => {
    expect(substituteRecordVars('\\$record.missing|$record.name', record)).toBe(
      '$record.missing|Alps crossing'
    )
  })

  test('does not pass the printed token through transformValue', () => {
    expect(substituteRecordVars('\\$record.name', record, (v) => `<${v}>`)).toBe('$record.name')
  })

  test('is left exactly as written, backslash included, in a pass without its namespace', () => {
    expect(substituteScopedVars('\\$leg.from and \\$record.name', { record })).toBe(
      '\\$leg.from and $record.name'
    )
  })

  test('prints a named scope token as written in the pass that holds the scope', () => {
    expect(substituteScopedVars('\\$leg.from is $leg.from', { leg: { from: 'Lyon' } })).toBe(
      '$leg.from is Lyon'
    )
  })

  test('is not scanned again once printed', () => {
    const once = substituteRecordVars('\\$record.name', record)
    expect(once).toBe('$record.name')
    expect(substituteScopedVars(once, { leg: {} })).toBe('$record.name')
  })

  test('a doubled backslash is not special: the second backslash still escapes', () => {
    expect(substituteRecordVars('\\\\$record.name', record)).toBe('\\$record.name')
  })
})

describe('the readers skip an escaped token', () => {
  test('recordFieldRefsIn reports only the unescaped references', () => {
    expect(recordFieldRefsIn('\\$record.photo|$record.name')).toEqual(['name'])
  })

  test('scopedTokensIn reports only the unescaped tokens', () => {
    expect(scopedTokensIn('\\$leg.from is $leg.to').map(({ token }) => token)).toEqual(['$leg.to'])
  })
})

describe('scopedTokensIn', () => {
  test('names every token with its namespace and field, in source order', () => {
    expect(scopedTokensIn('$leg.from, first stop $stop.city')).toEqual([
      { namespace: 'leg', field: 'from', token: '$leg.from' },
      { namespace: 'stop', field: 'city', token: '$stop.city' },
    ])
  })
})

describe('isTokenNamespace and RESERVED_TOKEN_NAMESPACES', () => {
  test('accepts a plain identifier and refuses anything a token cannot spell', () => {
    expect(isTokenNamespace('leg')).toBe(true)
    expect(isTokenNamespace('_step2')).toBe(true)
    expect(isTokenNamespace('my-leg')).toBe(false)
    expect(isTokenNamespace('2leg')).toBe(false)
    expect(isTokenNamespace('')).toBe(false)
  })

  test('reserves the namespaces the page grammar already reads', () => {
    expect(RESERVED_TOKEN_NAMESPACES).toEqual(
      expect.arrayContaining(['record', 'parent', 'param', 'query', 't', 'currentUser', 'window'])
    )
  })
})

describe('repeatElementScalars with a token namespace', () => {
  test('re-emits an object-valued key under the named token', () => {
    expect(repeatElementScalars({ stops: [{ city: 'Modane' }], from: 'Lyon' }, 'leg')).toEqual({
      stops: '$leg.stops',
      from: 'Lyon',
    })
  })
})

describe('printableRecordFields', () => {
  test('maps a list holding an object, and keeps a plain object walkable', () => {
    const when = new Date('2026-09-25T00:00:00Z')
    expect(
      printableRecordFields({
        fare: { carrier: 'SNCF' },
        legs: [{ from: 'Lyon' }],
        tags: ['a', 'b'],
        when,
        name: 'Alps',
        missing: null,
      })
    ).toEqual({
      fare: { carrier: 'SNCF' },
      legs: '$record.legs',
      tags: ['a', 'b'],
      when,
      name: 'Alps',
      missing: null,
    })
  })
})

describe('a dotted path into a plain object', () => {
  const run = {
    name: 'Ada',
    failedStep: { number: 2, label: 'Send invoice', target: { city: 'Lyon' } },
    nothing: null,
  }

  test('walks each segment into the object the previous one named', () => {
    expect(
      substituteRecordVars('Step $record.failedStep.number failed · $record.failedStep.label', run)
    ).toBe('Step 2 failed · Send invoice')
    expect(substituteRecordVars('$record.failedStep.target.city', run)).toBe('Lyon')
  })

  test('a missing key or a null part-way down resolves to nothing', () => {
    expect(substituteRecordVars('[$record.failedStep.missing]', run)).toBe('[]')
    expect(substituteRecordVars('[$record.nothing.label]', run)).toBe('[]')
    expect(substituteRecordVars('[$record.absent.label]', run)).toBe('[]')
  })

  test('a scalar part-way down prints itself and the rest of the path, as before', () => {
    expect(substituteRecordVars('$record.name.suffix', run)).toBe('Ada.suffix')
    expect(substituteRecordVars('Hello $record.name. Bye', run)).toBe('Hello Ada. Bye')
  })

  test('an object at the end of the path prints as its own token, never [object Object]', () => {
    expect(substituteRecordVars('$record.failedStep.target', run)).toBe('$record.failedStep.target')
    expect(substituteRecordVars('$record.failedStep', run)).toBe('$record.failedStep')
  })

  test('a fallback chain and a named scope take paths too', () => {
    expect(substituteRecordVars('$record.failedStep.missing|$record.failedStep.label', run)).toBe(
      'Send invoice'
    )
    expect(
      substituteScopedVars('$step.target.city', {
        step: repeatElementScalars(run.failedStep, 'step'),
      })
    ).toBe('Lyon')
  })

  test('an escaped path prints as written, without its backslash', () => {
    expect(substituteRecordVars('\\$record.failedStep.label', run)).toBe('$record.failedStep.label')
  })
})

describe('the .raw suffix and the text projection', () => {
  const record = {
    paid_at: '2025-03-20T14:05:00.000Z',
    total: 1250.5,
    [RECORD_TEXT_KEY]: { paid_at: 'Mar 20, 2025 at 02:05 PM', total: '€1,250.50' },
  }

  test('a text site prints the formatted value, and .raw the stored one', () => {
    expect(substituteRecordVars('Paid $record.paid_at', withRecordText(record))).toBe(
      'Paid Mar 20, 2025 at 02:05 PM'
    )
    expect(substituteRecordVars('$record.total.raw', withRecordText(record))).toBe('1250.5')
  })

  test('an address site prints the stored value, and .raw is a no-op there', () => {
    expect(substituteRecordVars('/p?at=$record.paid_at', record)).toBe(
      '/p?at=2025-03-20T14:05:00.000Z'
    )
    expect(substituteRecordVars('$record.total.raw', record)).toBe('1250.5')
  })

  test('.raw is allowed in a fallback chain, and its suffix is never printed', () => {
    expect(substituteRecordVars('$record.missing.raw|$record.total.raw', record)).toBe('1250.5')
    expect(substituteRecordVars('$record.total.rawness', record)).toBe('1250.5.rawness')
  })

  test('an escaped .raw token prints as written', () => {
    expect(substituteRecordVars('\\$record.total.raw', record)).toBe('$record.total.raw')
  })

  test('a record with no text map is returned as is', () => {
    const plain = { total: 3 }
    expect(withRecordText(plain)).toBe(plain)
  })

  test('withScopesText projects every namespace', () => {
    expect(withScopesText({ record })['record']?.['total']).toBe('€1,250.50')
  })

  test('printableRecordFields keeps the text map for the text projection', () => {
    expect(printableRecordFields(record)[RECORD_TEXT_KEY]).toEqual(record[RECORD_TEXT_KEY])
  })

  test('the text map is not a field: a token naming it prints nothing', () => {
    const printable = printableRecordFields(record)
    expect(substituteRecordVars('[$record._text]', printable)).toBe('[]')
    expect(substituteRecordVars('[$record._text.raw]', withRecordText(printable))).toBe('[]')
    expect(substituteRecordVars('$record._text|$record.total', record)).toBe('1250.5')
  })
})

describe('substituteRecordVars — a list value', () => {
  test('joins a list of scalars with a comma and a space', () => {
    expect(
      substituteRecordVars('$record.deciders', { deciders: ['Camille Martin', 'Léa Bernard'] })
    ).toBe('Camille Martin, Léa Bernard')
  })

  test('prints a one-entry list as its entry', () => {
    expect(substituteRecordVars('$record.deciders', { deciders: ['Camille Martin'] })).toBe(
      'Camille Martin'
    )
  })
})
