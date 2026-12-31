/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  FetchActionModeSchema,
  FetchActionSchema,
  FetchResponseEnvelopeSchema,
  FetchSuccessResponseSchema,
  FetchToastResponseSchema,
} from './action-fetch'

describe('FetchActionSchema (operate modes: confirm / navigate / download / oauth / envelope)', () => {
  test('should accept a minimal fire-and-display fetch action (backward-compatible)', () => {
    // The plain fetch shape (url + method + body + onSuccess/onError) decodes
    // with none of the operate-mode fields.
    const result = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      url: '/api/tables/contacts/records',
      method: 'POST',
      body: { name: 'Alice' },
      onSuccess: { type: 'toast', variant: 'success', message: 'Saved!' },
      onError: { type: 'toast', variant: 'destructive', message: 'Failed' },
    })
    expect(result.type).toBe('fetch')
    expect(result.url).toBe('/api/tables/contacts/records')
    expect(result.method).toBe('POST')
    // The operate-mode fields are all optional — omitted here, undefined when
    // absent.
    expect(result.mode).toBeUndefined()
    expect(result.confirm).toBeUndefined()
    expect(result.responseEnvelope).toBeUndefined()
  })

  test('should accept a confirm-gated mutate with confirmMessage (3a core mutate)', () => {
    const result = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      url: '/api/auth/admin/ban-user',
      method: 'POST',
      body: { userId: '$record.id' },
      confirm: true,
      confirmMessage: 'Bannir ce compte ?',
    })
    expect(result.confirm).toBe(true)
    expect(result.confirmMessage).toBe('Bannir ce compte ?')
  })

  test('should accept an arbitrary target path (/api/auth/admin/* — not /api/admin/*)', () => {
    // The url is unrestricted: the Better-Auth admin plugin and the public
    // buckets API are valid targets, not only /api/admin/*.
    const adminPlugin = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      url: '/api/auth/admin/set-role',
      method: 'POST',
    })
    expect(adminPlugin.url).toBe('/api/auth/admin/set-role')
    const publicBucket = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      mode: 'download',
      url: '/api/buckets/default/files/report.pdf',
    })
    expect(publicBucket.url).toBe('/api/buckets/default/files/report.pdf')
  })

  test('should accept mode: navigate (CSV export)', () => {
    const result = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      mode: 'navigate',
      url: '/api/tables/contacts/export?format=csv',
    })
    expect(result.mode).toBe('navigate')
  })

  test('should accept mode: download with a filename', () => {
    const result = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      mode: 'download',
      url: '/api/account/export',
      filename: 'mon-compte.json',
    })
    expect(result.mode).toBe('download')
    expect(result.filename).toBe('mon-compte.json')
  })

  test('should accept mode: oauth with redirectKey + callbackPath (connection authorize)', () => {
    const result = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      mode: 'oauth',
      url: '/api/admin/connections/conn-1/authorize',
      method: 'POST',
      redirectKey: 'authorizationUrl',
      callbackPath: '/api/admin/connections/slack/callback',
    })
    expect(result.mode).toBe('oauth')
    expect(result.redirectKey).toBe('authorizationUrl')
    expect(result.callbackPath).toBe('/api/admin/connections/slack/callback')
  })

  test('should accept responseEnvelope: better-auth (envelope tolerance)', () => {
    const result = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      url: '/api/auth/admin/ban-user',
      method: 'POST',
      responseEnvelope: 'better-auth',
    })
    expect(result.responseEnvelope).toBe('better-auth')
  })

  test('should accept all dispatch modes', () => {
    for (const mode of ['fetch', 'navigate', 'download', 'oauth'] as const) {
      const result = Schema.decodeSync(FetchActionModeSchema)(mode)
      expect(result).toBe(mode)
    }
  })

  test('should reject an unknown dispatch mode', () => {
    expect(() => Schema.decodeUnknownSync(FetchActionModeSchema)('teleport')).toThrow()
  })

  test('should accept all response-envelope kinds', () => {
    for (const envelope of ['sovrium', 'better-auth', 'raw'] as const) {
      const result = Schema.decodeSync(FetchResponseEnvelopeSchema)(envelope)
      expect(result).toBe(envelope)
    }
  })

  test('should reject an unknown response-envelope kind', () => {
    expect(() => Schema.decodeUnknownSync(FetchResponseEnvelopeSchema)('graphql')).toThrow()
  })

  test('should reject a fetch action missing the required url', () => {
    expect(() =>
      Schema.decodeUnknownSync(FetchActionSchema)({ type: 'fetch', method: 'POST' })
    ).toThrow()
  })

  test('should accept a pending label, literal or $t: key, and refuse a non-string one', () => {
    const literal = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      url: '/api/auth/admin/ban-user',
      method: 'POST',
      pendingLabel: 'Banning…',
    })
    expect(literal.pendingLabel).toBe('Banning…')
    const keyed = Schema.decodeSync(FetchActionSchema)({
      type: 'fetch',
      url: '/api/auth/admin/ban-user',
      method: 'POST',
      pendingLabel: '$t:users.banning',
    })
    expect(keyed.pendingLabel).toBe('$t:users.banning')
    expect(() =>
      Schema.decodeUnknownSync(FetchActionSchema)({
        type: 'fetch',
        url: '/api/auth/admin/ban-user',
        pendingLabel: ['Banning…'],
      })
    ).toThrow()
  })
})

describe('FetchSuccessResponseSchema.reload (full-page reload on success)', () => {
  const decode = Schema.decodeUnknownSync(FetchSuccessResponseSchema)

  test('should accept reload beside the required toast slot', () => {
    // GIVEN: the one shape the key exists for — a write the SERVER has to
    // re-read, with no same-page effect declared
    // WHEN / THEN: it decodes, and the toast slot is unchanged
    const result = decode({ type: 'toast', message: 'Langue enregistrée', reload: true })
    expect(result.reload).toBe(true)
    expect(result.message).toBe('Langue enregistrée')
  })

  test('should leave every existing onSuccess decoding unchanged', () => {
    // GIVEN: the two other shapes — toast-only and status — which the key AND
    // its check must leave untouched, since the same struct is reached by a
    // fetch action, an endpoint form and a file-upload alike
    expect(decode({ type: 'toast', message: 'Saved' }).reload).toBeUndefined()
    expect(
      decode({
        type: 'toast',
        message: 'Export généré',
        status: { target: 'export-status', message: 'Export généré' },
      }).status?.target
    ).toBe('export-status')
  })

  test('should refuse reload beside status, naming both keys', () => {
    // GIVEN: two effects that answer the same question differently — the
    // reload replaces the document the status region lives in
    // WHEN / THEN: the decode fails, and the message names what to keep
    expect(() =>
      decode({
        type: 'toast',
        message: 'Saved',
        reload: true,
        status: { target: 'save-indicator', message: 'Saved' },
      })
    ).toThrow(/both 'reload' and 'status'/)
  })

  test('should refuse refetch as an unknown key, its list empty or not', () => {
    // GIVEN: the key every write makes unnecessary
    for (const refetch of ['users-grid', []]) {
      expect(() =>
        decode({ type: 'toast', message: 'Saved', refetch }, { onExcessProperty: 'error' })
      ).toThrow()
    }
  })

  test('should NOT refuse status when reload is explicitly false', () => {
    // GIVEN: `reload: false` is the same as omitting it — an author who spells
    // the default out must not lose the effect they actually declared. The
    // guard is anchored on `=== true`, and this is what pins that: a truthiness
    // check would fail here and take a working config down with it.
    const withStatus = decode({
      type: 'toast',
      message: 'Saved',
      reload: false,
      status: { target: 'save-indicator', message: 'Saved' },
    })
    expect(withStatus.status?.target).toBe('save-indicator')
  })

  test('should keep its own title and description after the check is piped on', () => {
    // GIVEN: a trailing `.annotate(...)` on a CHECKED node lands on the check
    // rather than on the node, and the struct's title/description then vanish
    // from `app.json` and from the design-system console with nothing
    // reporting it. The schema pipes `annotate` BEFORE `check` for that reason;
    // this is the control that keeps the order from being "tidied" back.
    const annotations = (
      FetchSuccessResponseSchema.ast as { annotations?: Record<string, unknown> }
    ).annotations
    expect(annotations?.['title']).toBe('Fetch Success Response')
    expect(String(annotations?.['description'])).toContain('reload')
  })

  test('should publish reload as a documented boolean in the JSON Schema', () => {
    // GIVEN: every key's description ships in `app.json` and in the
    // design-system console's Configuration table
    // WHEN / THEN: the emitted document carries it (an optional key renders as
    // an `anyOf` of the value and null — the shipped `Schema.optional` shape)
    const emitted = Schema.toJsonSchemaDocument(FetchSuccessResponseSchema).schema as {
      properties: { reload: { anyOf: readonly { type?: string; description?: string }[] } }
    }
    const boolBranch = emitted.properties.reload.anyOf.find((branch) => branch.type === 'boolean')
    expect(boolBranch).toBeDefined()
    expect(String(boolBranch?.description)).toContain('the page is read again')
  })
})

describe('FetchActionSchema.openInNewTab', () => {
  const base = { type: 'fetch', url: 'https://docs.google.com/spreadsheets/d/$record.sheet_id' }

  test('accepts openInNewTab on a navigate action', () => {
    const result = Schema.decodeUnknownSync(FetchActionSchema)({
      ...base,
      mode: 'navigate',
      openInNewTab: true,
    })
    expect(result.openInNewTab).toBe(true)
  })

  test.each(['fetch', 'download', 'oauth', undefined])(
    'refuses openInNewTab in mode %p, naming the mode found and navigate',
    (mode) => {
      const decode = () =>
        Schema.decodeUnknownSync(FetchActionSchema)({
          ...base,
          ...(mode === undefined ? {} : { mode }),
          openInNewTab: true,
        })
      expect(decode).toThrow(/openInNewTab/)
      expect(decode).toThrow(/navigate/)
      expect(decode).toThrow(new RegExp(`'${mode ?? 'fetch'}'`))
    }
  )

  test('leaves an action without openInNewTab untouched in every mode', () => {
    expect(() =>
      Schema.decodeUnknownSync(FetchActionSchema)({ ...base, mode: 'download' })
    ).not.toThrow()
  })
})

describe('FetchSuccessResponseSchema.close and .navigate (leaving the overlay or the page)', () => {
  const decode = Schema.decodeUnknownSync(FetchSuccessResponseSchema)

  test('should accept close beside the toast and the same-page effects', () => {
    // GIVEN: a button in a dialog that confirms, writes a status, then closes
    const result = decode({
      type: 'toast',
      message: 'Saved',
      status: { target: 'rates-status', message: 'Saved' },
      close: true,
    })
    // THEN: every effect survives the decode
    expect(result.close).toBe(true)
    expect(result.status?.target).toBe('rates-status')
  })

  test('should accept navigate with a $response path beside close', () => {
    // GIVEN: a create request whose answer names the new record, from a dialog
    const result = decode({
      type: 'toast',
      message: 'Invoice created',
      close: true,
      navigate: '/invoices/$response.id',
    })
    // THEN: the overlay closes, then the page leaves for the new record
    expect(result.navigate).toBe('/invoices/$response.id')
    expect(result.close).toBe(true)
  })

  test('should refuse an address that leaves the site without naming its scheme', () => {
    // GIVEN / WHEN / THEN: the same rule every navigation follows
    expect(() => decode({ type: 'toast', message: 'Saved', navigate: '//evil.example/x' })).toThrow(
      /two slashes/
    )
    expect(() =>
      decode({ type: 'toast', message: 'Saved', navigate: 'javascript:alert(1)' })
    ).toThrow()
  })

  test('should refuse close beside reload, naming both keys', () => {
    expect(() => decode({ type: 'toast', message: 'Saved', reload: true, close: true })).toThrow(
      /both 'reload' and 'close'/
    )
  })

  test('should refuse navigate beside reload or status, naming both keys', () => {
    // GIVEN: a navigation declared beside an effect on the page it leaves
    expect(() =>
      decode({ type: 'toast', message: 'Saved', reload: true, navigate: '/done' })
    ).toThrow(/both 'reload' and 'navigate'/)
    expect(() =>
      decode({
        type: 'toast',
        message: 'Saved',
        navigate: '/done',
        status: { target: 'save-indicator', message: 'Saved' },
      })
    ).toThrow(/both 'navigate' and 'status'/)
  })

  test('should publish close and navigate as documented keys in the JSON Schema', () => {
    const emitted = Schema.toJsonSchemaDocument(FetchSuccessResponseSchema).schema as {
      properties: Record<string, { anyOf?: readonly { description?: string }[] }>
    }
    const described = (key: string) =>
      String(emitted.properties[key]?.anyOf?.find((branch) => branch.description)?.description)
    expect(described('close')).toContain('innermost')
    expect(described('navigate')).toContain('$response')
  })
})

describe('FetchActionSchema onSuccess.navigate and mode', () => {
  const decode = Schema.decodeUnknownSync(FetchActionSchema)
  const onSuccess = { type: 'toast', message: 'Created', navigate: '/orders/$response.id' }

  test('should accept onSuccess.navigate when mode is fetch or omitted', () => {
    expect(decode({ type: 'fetch', url: '/api/orders', onSuccess }).onSuccess?.navigate).toBe(
      '/orders/$response.id'
    )
    expect(
      decode({ type: 'fetch', mode: 'fetch', url: '/api/orders', onSuccess }).onSuccess?.navigate
    ).toBe('/orders/$response.id')
  })

  test('should refuse onSuccess.navigate in every other mode, naming the mode', () => {
    for (const mode of ['navigate', 'download', 'oauth'] as const) {
      expect(() => decode({ type: 'fetch', mode, url: '/api/orders', onSuccess })).toThrow(
        new RegExp(`'onSuccess.navigate' only applies .* mode is '${mode}'`)
      )
    }
  })
})

describe('fetch toast loadingMessage', () => {
  test('decodes a toast that announces its request while it runs', () => {
    const toast = {
      type: 'toast',
      variant: 'success',
      message: 'Invoice sent',
      loadingMessage: 'Sending the invoice…',
    } as const
    expect(Schema.decodeSync(FetchToastResponseSchema)(toast)).toEqual(toast)
  })
})

/** A download whose failure handler is `onError`. */
const exportAction = (onError: unknown) => ({
  type: 'fetch',
  mode: 'download',
  url: '/api/account/export',
  onError,
})

describe('FetchActionSchema.onError (the error toast, or an inline alert)', () => {
  test('accepts onError.status alone, with no toast type or message', () => {
    const result = Schema.decodeUnknownSync(FetchActionSchema)(
      exportAction({
        status: {
          target: 'export-status',
          message: 'Couldn’t prepare your export. Nothing was sent.',
          retryLabel: 'Retry',
        },
      })
    )
    expect(result.onError?.status?.target).toBe('export-status')
    expect(result.onError?.status?.retryLabel).toBe('Retry')
    expect(result.onError?.message).toBeUndefined()
  })

  test('accepts onError.status without a retryLabel', () => {
    const result = Schema.decodeUnknownSync(FetchActionSchema)(
      exportAction({ status: { target: 'export-status', message: 'Export refused' } })
    )
    expect(result.onError?.status?.retryLabel).toBeUndefined()
  })

  test('still accepts the error toast written before status existed', () => {
    const result = Schema.decodeUnknownSync(FetchActionSchema)(
      exportAction({ type: 'toast', variant: 'destructive', message: 'Failed' })
    )
    expect(result.onError?.message).toBe('Failed')
  })

  test('refuses a toast message beside status, naming both', () => {
    expect(() =>
      Schema.decodeUnknownSync(FetchActionSchema)(
        exportAction({
          type: 'toast',
          message: 'Failed',
          status: { target: 'export-status', message: 'Failed' },
        })
      )
    ).toThrow(/both a toast .*'status'/)
  })

  test('refuses an onError that declares neither a toast nor status', () => {
    expect(() =>
      Schema.decodeUnknownSync(FetchActionSchema)(exportAction({ variant: 'destructive' }))
    ).toThrow(/neither a toast nor 'status'/)
  })

  test('refuses a toast type with no message, as before', () => {
    expect(() =>
      Schema.decodeUnknownSync(FetchActionSchema)(exportAction({ type: 'toast' }))
    ).toThrow(/neither a toast nor 'status'/)
  })
})
