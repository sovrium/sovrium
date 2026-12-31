/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit coverage for the path-based config redactor.
 *
 * The E2E fixture in `specs/admin/config/schema.spec.ts` covers one literal per
 * secret-bearing FAMILY. What it cannot reach — because every extra shape would
 * bloat a boot-validated config — is the structural edge cases below: the two
 * composite action shapes that nest a credential one level down, the
 * `$env.`-survival rule, and the structure-preservation guarantee the dashboard
 * shell's count badges depend on.
 */

import { describe, expect, test } from 'bun:test'
import { redactAppConfigPaths } from './redact-app-config'

const PLACEHOLDER = '***'

describe('redactAppConfigPaths', () => {
  test('redacts a hardcoded connection literal while keeping its public siblings', () => {
    const redacted = redactAppConfigPaths({
      connections: [
        { name: 'stripe', type: 'apiKey', props: { key: 'sk_live_literal', header: 'X-Api-Key' } },
      ],
    }) as { connections: Array<{ props: Record<string, unknown> }> }

    expect(redacted.connections[0]!.props['key']).toBe(PLACEHOLDER)
    // A header NAME is not a credential — over-redacting costs the operator the
    // diagnostic without buying any secrecy.
    expect(redacted.connections[0]!.props['header']).toBe('X-Api-Key')
  })

  test('redacts the secrets of every entry of a `triggers` list, as of a single `trigger`', () => {
    const redacted = redactAppConfigPaths({
      automations: [
        {
          name: 'sync-stock',
          trigger: { type: 'webhook', secret: 'whsec_single' },
        },
        {
          name: 'sync-orders',
          triggers: [
            { name: 'nightly', type: 'cron', expression: '0 2 * * *' },
            {
              name: 'shop',
              type: 'webhook',
              secret: 'whsec_literal',
              auth: { type: 'bearer', token: 'tok_literal' },
            },
          ],
        },
      ],
    }) as { automations: Array<Record<string, Record<string, unknown>>> }

    expect(redacted.automations[0]!['trigger']!['secret']).toBe(PLACEHOLDER)
    const [nightly, shop] = redacted.automations[1]!['triggers'] as unknown as Array<
      Record<string, unknown>
    >
    expect(nightly).toEqual({ name: 'nightly', type: 'cron', expression: '0 2 * * *' })
    expect(shop!['secret']).toBe(PLACEHOLDER)
    expect((shop!['auth'] as Record<string, unknown>)['token']).toBe(PLACEHOLDER)
  })

  test('leaves a `$env.X` reference intact — a variable name is not a credential', () => {
    // This is the rule most likely to be "hardened" away by a later change. The
    // token is what tells an operator WHICH variable feeds the field, which is
    // precisely the observability ADR-022 A1 authorises.
    const redacted = redactAppConfigPaths({
      connections: [
        { name: 'google', type: 'oauth2', props: { clientSecret: '$env.GOOGLE_SECRET' } },
      ],
    }) as { connections: Array<{ props: Record<string, unknown> }> }

    expect(redacted.connections[0]!.props['clientSecret']).toBe('$env.GOOGLE_SECRET')
  })

  test('redacts every value of a free-form `headers` record while keeping the header names', () => {
    // `headers` is typed `Record<string, TemplateString>`, so no per-key rule
    // can name the credential-bearing entry — the record is opaque by necessity.
    const redacted = redactAppConfigPaths({
      automations: [
        {
          name: 'forward',
          actions: [
            {
              name: 'post',
              type: 'http',
              props: {
                url: 'https://upstream.example.com',
                headers: { Authorization: 'Bearer literal-token', Accept: 'application/json' },
              },
            },
          ],
        },
      ],
    }) as {
      automations: Array<{ actions: Array<{ props: { headers: Record<string, string> } }> }>
    }

    const headers = redacted.automations[0]!.actions[0]!.props.headers
    expect(headers['Authorization']).toBe(PLACEHOLDER)
    expect(headers['Accept']).toBe(PLACEHOLDER)
    // The KEYS survive, so the operator still sees that an Authorization header
    // is configured — half the diagnostic value, at no exposure.
    expect(Object.keys(headers)).toEqual(['Authorization', 'Accept'])
    expect(redacted.automations[0]!.actions[0]!.props).toHaveProperty(
      'url',
      'https://upstream.example.com'
    )
  })

  test('recurses into a `loop` action’s nested actions', () => {
    // A redactor that covered only top-level actions would scrub the HMAC key
    // and leak the identical key one level down. The domain's
    // `flattenActions` walks exactly these two shapes.
    const redacted = redactAppConfigPaths({
      automations: [
        {
          name: 'loop-automation',
          actions: [
            {
              name: 'each',
              type: 'loop',
              props: {
                actions: [
                  { name: 'sign', type: 'crypto', props: { secret: 'nested-hmac-literal' } },
                ],
              },
            },
          ],
        },
      ],
    }) as {
      automations: Array<{
        actions: Array<{ props: { actions: Array<{ props: Record<string, unknown> }> } }>
      }>
    }

    expect(redacted.automations[0]!.actions[0]!.props.actions[0]!.props['secret']).toBe(PLACEHOLDER)
  })

  test('recurses into a `path` action’s per-branch actions', () => {
    const redacted = redactAppConfigPaths({
      automations: [
        {
          name: 'branching',
          actions: [
            {
              name: 'route',
              type: 'path',
              props: {
                paths: [
                  {
                    condition: 'x',
                    actions: [
                      { name: 'sign', type: 'crypto', props: { secret: 'branch-hmac-literal' } },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    }) as {
      automations: Array<{
        actions: Array<{
          props: { paths: Array<{ actions: Array<{ props: Record<string, unknown> }> }> }
        }>
      }>
    }

    expect(redacted.automations[0]!.actions[0]!.props.paths[0]!.actions[0]!.props['secret']).toBe(
      PLACEHOLDER
    )
  })

  test('redacts a reusable `app.actions[]` template’s wrapped action', () => {
    const redacted = redactAppConfigPaths({
      actions: [
        { name: 'sign-it', action: { type: 'crypto', props: { secret: 'template-literal' } } },
      ],
    }) as { actions: Array<{ action: { props: Record<string, unknown> } }> }

    expect(redacted.actions[0]!.action.props['secret']).toBe(PLACEHOLDER)
  })

  test('redacts a declared `env[].default` but never the key or description', () => {
    // With no `secret` marker a default is indistinguishable from a fallback
    // credential AND it is a resolved value whenever it wins. The identifiers
    // beside it are operator-authored and are never values — scrubbing them
    // would make the env page unreadable.
    const redacted = redactAppConfigPaths({
      env: [{ key: 'PROD_API_BASE', description: 'Base URL of the PROD instance', default: 'tok' }],
    }) as { env: Array<Record<string, unknown>> }

    expect(redacted.env[0]!['default']).toBe(PLACEHOLDER)
    expect(redacted.env[0]!['key']).toBe('PROD_API_BASE')
    expect(redacted.env[0]!['description']).toBe('Base URL of the PROD instance')
  })

  test('renders an `env[].default` verbatim when the author declared `secret: false`', () => {
    // The opt-out the schema annotation promises: a base URL an operator reads
    // to tell WHICH upstream this instance points at. Rendering `***` there
    // both hides a diagnostic and asserts a credential that is not present.
    const redacted = redactAppConfigPaths({
      env: [{ key: 'PAPPERS_BASE_URL', default: 'https://api.pappers.fr/v2', secret: false }],
    }) as { env: Array<Record<string, unknown>> }

    expect(redacted.env[0]!['default']).toBe('https://api.pappers.fr/v2')
  })

  test('only the literal `false` opts out — `true`, omission and a non-boolean all redact', () => {
    // The safe polarity, pinned on the two ways it could erode: a config that
    // predates the marker, and one that mistypes it. Either must keep hiding.
    const redacted = redactAppConfigPaths({
      env: [
        { key: 'EXPLICIT', default: 'sk_live_a', secret: true },
        { key: 'OMITTED', default: 'sk_live_b' },
        { key: 'MISTYPED', default: 'sk_live_c', secret: 'false' },
      ],
    }) as { env: Array<Record<string, unknown>> }

    expect(redacted.env.map((v) => v['default'])).toEqual([PLACEHOLDER, PLACEHOLDER, PLACEHOLDER])
  })

  test('preserves structure: array lengths, object keys and non-string leaves survive', () => {
    // The dashboard shell serialises the result into `data-island-props` and its
    // sidebar reads it for read-through COUNTS. A redactor that dropped or
    // collapsed a family would silently zero those badges.
    const redacted = redactAppConfigPaths({
      name: 'app',
      tables: [
        { name: 't1', fields: [{ name: 'f1', type: 'email' }] },
        {
          name: 't2',
          webhooks: [{ name: 'w', enabled: true, auth: { type: 'hmac', secret: 'literal' } }],
        },
      ],
    }) as {
      name: string
      tables: Array<{
        name: string
        webhooks?: Array<{ enabled: boolean; auth: { secret: string } }>
      }>
    }

    expect(redacted.name).toBe('app')
    expect(redacted.tables).toHaveLength(2)
    expect(redacted.tables[0]!.name).toBe('t1')
    expect(redacted.tables[1]!.webhooks![0]!.auth.secret).toBe(PLACEHOLDER)
    // A boolean sibling keeps its type — the mask is a string and coercing
    // everything to it would corrupt the shape downstream consumers decode.
    expect(redacted.tables[1]!.webhooks![0]!.enabled).toBe(true)
  })

  test('is total: an app declaring none of the secret-bearing families passes through', () => {
    const input = { name: 'bare-app', version: '1.0.0' }
    expect(redactAppConfigPaths(input)).toEqual(input)
  })
})
