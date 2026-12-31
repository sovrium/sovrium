/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { APP_VAR_NAMES, appLabelOf, resolveAppVarValues, titleCaseAppName } from './app-vars'
import type { App } from '@/domain/models/app'

const appOf = (overrides: Partial<App>): App => ({ name: 'acme-console', ...overrides }) as App

describe('titleCaseAppName', () => {
  test('turns an npm-style slug into display form', () => {
    expect(titleCaseAppName('acme-console')).toBe('Acme Console')
  })

  test('treats underscores and spaces as the same separator', () => {
    expect(titleCaseAppName('acme_ops console')).toBe('Acme Ops Console')
  })

  test('keeps internal capitals the author chose', () => {
    // Lowercasing the tail would corrupt a deliberate name; only the first
    // letter of each part is touched.
    expect(titleCaseAppName('my-API-gateway')).toBe('My API Gateway')
  })

  test('collapses repeated separators rather than emitting empty parts', () => {
    expect(titleCaseAppName('acme--console')).toBe('Acme Console')
  })
})

describe('appLabelOf', () => {
  test('prints the declared display name verbatim', () => {
    expect(appLabelOf({ name: 'acme-console', displayName: 'ACME Operations' })).toBe(
      'ACME Operations'
    )
  })

  test('title-cases the name when no display name is declared', () => {
    expect(appLabelOf({ name: 'acme-console' })).toBe('Acme Console')
  })
})

describe('resolveAppVarValues', () => {
  test('label is the declared display name, name stays the identifier', () => {
    const values = resolveAppVarValues(appOf({ displayName: 'ACME Operations' }), undefined)
    expect(values.label).toBe('ACME Operations')
    expect(values.name).toBe('acme-console')
  })

  test('answers name and label from the app alone', () => {
    const values = resolveAppVarValues(appOf({}), undefined)
    expect(values.name).toBe('acme-console')
    expect(values.label).toBe('Acme Console')
  })

  test('answers version as the EMPTY STRING when the app declares none', () => {
    // Present-and-empty, not absent — the one name in the set that always
    // resolves. An app declaring no version is a VALID config, so a surviving
    // `$app.version` literal would fire on correct input and teach nobody
    // anything; and inside a structured value (`data-island-props` JSON) it
    // would be read downstream as a real version. Empty is the value every
    // "no version declared" fall-back already tests for.
    expect('version' in resolveAppVarValues(appOf({}), undefined)).toBe(true)
    expect(resolveAppVarValues(appOf({}), undefined).version).toBe('')
    expect(resolveAppVarValues(appOf({ version: '2.4.0' }), undefined).version).toBe('2.4.0')
  })

  test('does NOT generalise that to origin — it stays absent outside a request', () => {
    // The exception is `version` alone. `origin` is missing only in a context
    // the author can act on (a static render, an error page), so a surviving
    // literal there is the actionable signal rather than noise.
    expect('origin' in resolveAppVarValues(appOf({ version: '2.4.0' }), undefined)).toBe(false)
  })

  test('omits origin outside a request', () => {
    expect('origin' in resolveAppVarValues(appOf({}), undefined)).toBe(false)
    expect(resolveAppVarValues(appOf({}), 'https://ops.example.com').origin).toBe(
      'https://ops.example.com'
    )
  })

  test('answers no name outside the closed set', () => {
    const values = resolveAppVarValues(
      appOf({ version: '1.0.0', description: 'not reachable' }),
      'https://x.test',
      { basePath: '/_admin', engineVersion: '0.24.0', path: '/about' }
    ) as Readonly<Record<string, string | undefined>>
    expect(Object.keys(values).sort()).toEqual([...APP_VAR_NAMES].sort())
    expect(values['description']).toBeUndefined()
  })

  test('answers path with the address asked for, and omits it outside a request', () => {
    expect(resolveAppVarValues(appOf({}), undefined, { basePath: '', path: '/about' }).path).toBe(
      '/about'
    )
    expect('path' in resolveAppVarValues(appOf({}), undefined, { basePath: '' })).toBe(false)
  })

  test('omits basePath when the caller has no mount context', () => {
    // It follows `origin`'s rule, NOT `version`'s. An absent value means the
    // caller was never threaded one, and the surviving `$app.basePath` literal
    // is the signal. Defaulting to `''` would make a MOUNTED page print a
    // well-formed path into the operator's own app, which 404s — the failure
    // that looks most like success.
    expect('basePath' in resolveAppVarValues(appOf({}), undefined)).toBe(false)
  })

  test('answers the EMPTY STRING for a standalone app served at the root', () => {
    // An empty base is a legitimate answer, not a missing one, and it must
    // substitute rather than survive: `$app.basePath/x` on a standalone app
    // has to render `/x`.
    expect(resolveAppVarValues(appOf({}), undefined, { basePath: '' }).basePath).toBe('')
  })

  test('answers the mount base for an embedded app', () => {
    expect(resolveAppVarValues(appOf({}), undefined, { basePath: '/ops' }).basePath).toBe('/ops')
  })

  test('answers the engine version when the caller threads one', () => {
    // The second half of `<app> v<ver> (Sovrium v<engine>)`. It is the version
    // of what is RUNNING the config, which is why it cannot be derived from the
    // config — and under a mount it is the only number in the row that is NOT
    // the operator's.
    expect(
      resolveAppVarValues(appOf({ version: '2.7.1' }), undefined, {
        basePath: '',
        engineVersion: '0.24.0',
      })
    ).toMatchObject({
      version: '2.7.1',
      engineVersion: '0.24.0',
    })
  })

  test('omits the engine version when the caller has none to offer', () => {
    // It follows `origin`'s rule, not `version`'s. The engine always HAS a
    // version — `getSovriumVersion()` falls back to `'0.0.0'` and never throws —
    // so an absent one can only mean the caller was never threaded it. A blank
    // would ship `(Sovrium v)` to an operator; the surviving literal is loud, and
    // the fault is one only a developer can fix.
    expect('engineVersion' in resolveAppVarValues(appOf({}), undefined)).toBe(false)
    expect(
      'engineVersion' in resolveAppVarValues(appOf({}), 'https://x.test', { basePath: '/_admin' })
    ).toBe(false)
  })

  test('keeps the app version and the engine version apart', () => {
    // `GET /api/admin/instance` reports the SERVING app's version, which under a
    // mount is the operator's — so wiring the engine token to it would print the
    // operator's number inside the engine's parentheses and look correct.
    const values = resolveAppVarValues(appOf({ version: '2.7.1' }), undefined, {
      basePath: '/_admin',
      engineVersion: '0.24.0',
    })
    expect(values.version).not.toBe(values.engineVersion)
  })
})

describe('resolveAppVarValues — label', () => {
  test('is the declared displayName, else the name title-cased', () => {
    expect(
      resolveAppVarValues(
        { name: 'acme-crm', displayName: 'Acme Customer Desk' } as never,
        undefined
      ).label
    ).toBe('Acme Customer Desk')
    expect(resolveAppVarValues({ name: 'acme-crm' } as never, undefined).label).toBe('Acme Crm')
  })
})
