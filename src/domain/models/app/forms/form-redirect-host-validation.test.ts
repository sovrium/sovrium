/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectRedirectHostWarnings } from './form-redirect-host-validation'

const formWith = (onSuccess: object, endings?: readonly object[]) => ({
  forms: [{ name: 'sign-up', onSuccess, ...(endings === undefined ? {} : { endings }) }],
})

describe('collectRedirectHostWarnings', () => {
  test('warns about an answer against the host, naming the form and where to put it', () => {
    const [warning] = collectRedirectHostWarnings(
      formWith({ type: 'redirect', url: 'https://partner.example$form.team/thanks' })
    )
    expect(warning?.path).toBe('forms[0].onSuccess.url')
    expect(warning?.message).toContain('"sign-up"')
    expect(warning?.message).toContain('after the first slash')
  })

  test("a success-page button's address that navigates is read too", () => {
    const warnings = collectRedirectHostWarnings(
      formWith({
        type: 'successPage',
        actions: [
          { label: 'Team page', action: 'navigate', url: 'https://partner.example/$form.team' },
          { label: 'Team site', action: 'navigate', url: 'https://partner.example$form.team/' },
          { label: 'Again', action: 'reset' },
        ],
      })
    )
    expect(warnings.map((warning) => warning.path)).toEqual(['forms[0].onSuccess.actions[1].url'])
  })

  test('warns about an absolute address that carries a user name or password', () => {
    const [warning] = collectRedirectHostWarnings(
      formWith({ type: 'redirect', url: 'https://user:pw@partner.example/thanks' })
    )
    expect(warning?.message).toContain('may not carry a user name or password')
    expect(warning?.message).toContain('"sign-up"')
  })

  test('reads every translation of a $t: address, naming the language', () => {
    const warnings = collectRedirectHostWarnings({
      ...formWith({ type: 'redirect', url: '$t:thanks_url' }),
      languages: {
        translations: {
          en: { thanks_url: 'https://partner.example/thanks/$form.team' },
          fr: { thanks_url: 'https://partner.example$form.team/merci' },
        },
      },
    })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('"fr" translation')
    expect(warnings[0]?.message).toContain('after the first slash')
  })

  test("reads each ending's redirect too", () => {
    const warnings = collectRedirectHostWarnings(
      formWith({ type: 'message', message: 'Thanks' }, [
        { when: {}, onSuccess: { type: 'redirect', url: 'https://$form.city.example/' } },
      ])
    )
    expect(warnings.map((warning) => warning.path)).toEqual(['forms[0].endings[0].onSuccess.url'])
  })

  test('says nothing of an answer in the path or the query, nor of a path on this site', () => {
    expect(
      collectRedirectHostWarnings(
        formWith({ type: 'redirect', url: 'https://partner.example/thanks/$form.team?x=$form.y' })
      )
    ).toEqual([])
    expect(
      collectRedirectHostWarnings(formWith({ type: 'redirect', url: '/thanks/$form.team' }))
    ).toEqual([])
    expect(collectRedirectHostWarnings({})).toEqual([])
  })
})
