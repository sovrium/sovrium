/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormBusyTimes } from './form-appointment-busy-validation'

const formWith = (sources: ReadonlyArray<{ readonly name: string; readonly url: string }>) => [
  { name: 'consultation', fields: [{ kind: 'appointment', name: 'slot', busyTimes: { sources } }] },
]

const ENV = [{ key: 'HOST_WORK_CALENDAR' }, { key: 'HOST_PERSONAL_CALENDAR' }]

describe('validateFormBusyTimes', () => {
  test('sources read from declared variables, each named once, pass', () => {
    expect(
      validateFormBusyTimes(
        formWith([
          { name: 'work', url: '$env.HOST_WORK_CALENDAR' },
          { name: 'personal', url: '$env.HOST_PERSONAL_CALENDAR' },
        ]),
        ENV
      )
    ).toBeUndefined()
  })

  test('an address written in the config, whole or around a variable, is refused', () => {
    for (const url of [
      'https://calendar.google.com/calendar/ical/private-88aa/basic.ics',
      'https://calendar.example.com/$env.HOST_WORK_CALENDAR',
    ]) {
      expect(validateFormBusyTimes(formWith([{ name: 'work', url }]), ENV)).toBe(
        "Form 'consultation': appointment question 'slot' writes the address of busy source 'work' in the config; put it in an environment variable declared under env and write $env.NAME, since a calendar's feed address is a secret"
      )
    }
  })

  test('a variable env does not declare is refused', () => {
    expect(validateFormBusyTimes(formWith([{ name: 'work', url: '$env.NOT_DECLARED' }]), ENV)).toBe(
      "Form 'consultation': appointment question 'slot' reads busy source 'work' from $env.NOT_DECLARED, which env does not declare"
    )
  })

  test('two sources of one name are refused', () => {
    expect(
      validateFormBusyTimes(
        formWith([
          { name: 'work', url: '$env.HOST_WORK_CALENDAR' },
          { name: 'work', url: '$env.HOST_PERSONAL_CALENDAR' },
        ]),
        ENV
      )
    ).toBe("Form 'consultation': appointment question 'slot' names two busy sources 'work'")
  })

  test('a form without busy times is never read', () => {
    expect(
      validateFormBusyTimes([{ name: 'contact', fields: [{ kind: 'table-field' }] }], undefined)
    ).toBeUndefined()
  })
})
