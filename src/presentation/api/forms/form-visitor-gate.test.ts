/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

/**
 * Every road into a named form resolves it through `servedFormOf`, which runs
 * the country rule and the role expiry (`admittedByFormGate`) before anything
 * is read or written. A new road registered in any file of this folder fails
 * this list until it is placed here, with the handler file that resolves it,
 * and a handler file that stops resolving through `servedFormOf` fails too.
 */

const here = import.meta.dir
const source = (file: string) => readFileSync(join(here, file), 'utf8')

/** Every source file of the folder, tests left out. */
const folderSources = (): readonly string[] =>
  readdirSync(here)
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map(source)

/** Each road, and the file whose handler resolves the form through `servedFormOf`. */
const ROADS: Readonly<Record<string, string>> = {
  "get('/forms/:name'": 'routes.ts',
  "get('/forms/:name/qr.svg'": 'form-qr-handler.ts',
  "get('/forms/:name/results'": 'form-results-handler.ts',
  "get('/forms/:name/result/:token'": 'quiz-result-handler.ts',
  "post('/api/forms/:name/check'": 'quiz-result-handler.ts',
  "post('/api/forms/:name/submissions'": 'routes.ts',
  "post('/forms/:name'": 'form-unlock-handlers.ts',
  "post('/api/forms/:name/unlock'": 'form-unlock-handlers.ts',
  "post('/api/forms/:name/drafts'": 'access-link-handlers.ts',
  "put('/api/forms/:name/autosave'": 'access-link-handlers.ts',
  "get('/forms/:name/edit/:token'": 'access-link-handlers.ts',
  "put('/api/forms/:name/submissions/edit/:token'": 'access-link-handlers.ts',
  "post('/api/forms/:name/submissions/edit/:token'": 'access-link-handlers.ts',
  "post('/api/forms/:name/steps/:stepId/advance'": 'step-handlers.ts',
  "post('/api/forms/:name/steps/:stepId/keep'": 'step-handlers.ts',
  "post('/api/forms/:name/draft/reset'": 'step-handlers.ts',
  "get('/api/forms/:name/steps/:stepId'": 'step-handlers.ts',
  "get('/api/forms/:name/clock'": 'form-clock-handler.ts',
  "get('/api/forms/:name/address-suggestions'": 'address-suggestions-handler.ts',
  // An appointment question's slots and private link: each through `bookingFormOf`.
  "get('/api/forms/:name/slots'": 'booking-gate.ts',
  "get('/forms/:name/booking/:token'": 'booking-gate.ts',
  "get('/api/forms/:name/booking/:token/slots'": 'booking-gate.ts',
  "get('/api/forms/:name/booking/:token/event.ics'": 'booking-gate.ts',
  "post('/api/forms/:name/booking/:token/cancel'": 'booking-gate.ts',
  "post('/api/forms/:name/booking/:token/reschedule'": 'booking-gate.ts',
}

describe('the form gate covers every road', () => {
  test('the files of the folder register exactly the listed roads into a named form', () => {
    const registered = folderSources()
      .flatMap((file) => [
        ...file.matchAll(
          /\.(get|post|put|patch|delete|on|all)\(\s*['"`]([^'"`]*:name[^'"`]*)['"`]/g
        ),
      ])
      .map((match) => `${match[1]}('${match[2]}'`)
      .sort()
    expect(registered).toEqual(Object.keys(ROADS).sort())
  })

  test('each road resolves the form through servedFormOf, which runs the gate', () => {
    const unresolved = [...new Set(Object.values(ROADS))].filter(
      (file) => !source(file).includes('servedFormOf(')
    )
    expect(unresolved).toEqual([])
    expect(source('draft-form-gate.ts')).toContain('admittedByFormGate(c, app, form)')
  })

  test('a custom path resolves the form through servedFormOf too', () => {
    expect(source('routes.ts')).toContain('servedFormOf(c, app, form.name)')
    expect(source('form-results-handler.ts')).toContain('servedFormOf(c, app, input.name)')
    expect(source('quiz-result-handler.ts')).toContain('servedFormOf(c, app, name)')
  })

  test('a practice check resolves the form through servedFormOf', () => {
    expect(source('quiz-check-handler.ts')).toContain('servedFormOf(c, app, name)')
  })
})
