/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { templateFeed } from './template-feed-service'

const STEPS = new Set(['review', 'signOff', 'lookupClient'])

const known = (trigger: boolean, steps: readonly string[]) => ({
  kind: 'known' as const,
  trigger,
  steps: new Set(steps),
})

describe('templateFeed', () => {
  test('a literal reads nothing of the run', () => {
    expect(templateFeed('Sign off the quarterly payroll review?', STEPS)).toEqual(known(false, []))
  })

  test('a trigger path reads the trigger only', () => {
    expect(templateFeed('Sign off the {{trigger.data.period}} payroll review?', STEPS)).toEqual(
      known(true, [])
    )
  })

  test('a step read by its name or under steps is named', () => {
    expect(templateFeed('{{review.output.text}} / {{steps.lookupClient.output}}', STEPS)).toEqual(
      known(false, ['review', 'lookupClient'])
    )
    expect(templateFeed('{{steps/review/output}}', STEPS)).toEqual(known(false, ['review']))
  })

  test('helpers, literals, hash keys and loop metadata read nothing', () => {
    expect(
      templateFeed(
        '{{uppercase (default trigger.data.name "review")}} {{truncate review.output length=40}} {{#if true}}{{@index}}{{else}}x{{/if}} {{{trigger.data.id}}}',
        STEPS
      )
    ).toEqual(known(true, ['review']))
  })

  test('a quoted step name is a literal, not a read', () => {
    expect(templateFeed('{{default trigger.data.x "review"}}', STEPS)).toEqual(known(true, []))
  })

  test.each([
    ['the whole context', '{{json this}}'],
    ['the root context', '{{@root.review.output}}'],
    ['a parent context', '{{#each trigger.data.items}}{{../review.output}}{{/each}}'],
    ['a dynamic lookup', "{{lookup steps 'review'}}"],
    ['a partial', '{{> summary}}'],
    ['a bracketed segment', '{{steps.[review].output}}'],
    ['the whole steps map', '{{json steps}}'],
    ['a step that is not declared', '{{steps.other.output}}'],
    ['a loop item', '{{loop.item.name}}'],
    ['an unknown root', '{{client.name}}'],
    ['a block param', '{{#each trigger.data.items as |item|}}{{item}}{{/each}}'],
    ['a comment', '{{!-- {{review.output}} --}}'],
    ['an unclosed tag', 'Sign off {{review.output'],
    ['an env value in a tag', 'Sign off {{$env.TEAM}}?'],
    ['an env value outside a tag', 'Sign off for $env.TEAM?'],
    ['a template variable', 'Sign off {{$vars.team}} for $team?'],
    ['a raw block', '{{{{raw}}}}{{review}}{{{{/raw}}}}'],
    ['an escaped quote', "{{concat 'a\\\\'}}' review.output}}"],
    ['a nested call given no argument', '{{json (values)}}'],
    [
      'a nested call handed to a helper that takes values apart',
      '{{json (pick (default trigger.data.x) "data")}}',
    ],
    ['a nested call flattened then joined', '{{join (flatten (default trigger.data.x)) ","}}'],
  ])('%s is unknown (fail closed)', (_label, template) => {
    expect(templateFeed(template, STEPS)).toEqual({ kind: 'unknown' as const })
  })

  test('steps is the map of steps even when a step bears that name', () => {
    const named = new Set(['steps', 'review'])
    expect(templateFeed('{{steps.review.output}}', named)).toEqual(known(false, ['review']))
    expect(templateFeed('{{steps.other}}', named)).toEqual({ kind: 'unknown' as const })
  })

  test('trigger next to a step so named names neither', () => {
    expect(templateFeed('{{trigger.data.x}}', new Set(['trigger']))).toEqual({
      kind: 'unknown' as const,
    })
  })

  test('a nullary helper nested, or a nested call given to a scalar helper, stays known', () => {
    expect(
      templateFeed('{{formatDate (now) "yyyy"}} {{uppercase (default trigger.data.x "y")}}', STEPS)
    ).toEqual(known(true, []))
  })

  test('a word merely starting with this or lookup is not opaque', () => {
    expect(templateFeed('{{lookupClient.output}}', STEPS)).toEqual(known(false, ['lookupClient']))
  })
})
