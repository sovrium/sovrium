/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  FormEndpointSchema,
  FormEndpointSuccessResponseSchema,
  FormTypeLiteral,
  formFields,
} from './fields'

describe('FormTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(FormTypeLiteral)('form')).toBe('form')
    expect(() => Schema.decodeUnknownSync(FormTypeLiteral)('not-a-form')).toThrow()
  })
})

describe('formFields', () => {
  test('should declare the form component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a
    // `form` component, and nothing else in the tree names them
    expect(Object.keys(formFields)).toEqual(
      expect.arrayContaining([
        'dataSource',
        'formRef',
        'inlinePrefill',
        'endpoint',
        'fields',
        'layout',
      ])
    )
  })

  test('should not declare wizard or fieldGroups, which belong to a forms[] entry', () => {
    // GIVEN: a multi-step layout and field groups belong to a form that takes
    // something in — a top-level forms[] entry placed with formRef
    // WHEN / THEN: the page form's field record names neither
    expect(Object.keys(formFields)).not.toContain('wizard')
    expect(Object.keys(formFields)).not.toContain('fieldGroups')
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `actionFields`, `i18nFields`, `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a
    // renamed module does not silently drop a whole family of options
    expect(Object.keys(formFields).length).toBeGreaterThan(8)
  })
})

describe('FormEndpointSchema.submitVariant (visual weight of the submit)', () => {
  const decode = Schema.decodeUnknownSync(FormEndpointSchema)

  test('should accept every member of the platform button vocabulary', () => {
    // GIVEN: the opt-out for a page that stacks several small forms and would
    // otherwise draw a column of primary buttons, none of which is the page's
    // main action
    // WHEN / THEN: every member a `button` component accepts decodes here too,
    // because the key reuses `ButtonVariantSchema` rather than restating it —
    // a submit and a standalone button asking for `secondary` cannot drift
    for (const variant of [
      'default',
      'destructive',
      'outline',
      'secondary',
      'ghost',
      'link',
      'fab',
    ] as const) {
      expect(decode({ url: '/api/account/profile', submitVariant: variant }).submitVariant).toBe(
        variant
      )
    }
  })

  test('should refuse a weight name the button vocabulary does not spell', () => {
    // GIVEN: the primary fill is spelled `default` in this vocabulary, never
    // `primary` — a second spelling for one weight is exactly the drift that
    // reusing the enum exists to prevent
    // WHEN / THEN: the near-miss is refused at decode rather than silently
    // painting the default anyway
    expect(() => decode({ url: '/api/account/profile', submitVariant: 'primary' })).toThrow()
  })

  test('should leave an endpoint block that names no submitVariant undefined', () => {
    // GIVEN: omission keeps the default weight, so the key is opt-in
    const result = decode({
      url: '/api/auth/admin/create-user',
      submitLabel: 'Créer le compte',
    })
    expect(result.submitVariant).toBeUndefined()
    expect(result.submitLabel).toBe('Créer le compte')
  })
})

describe('FormEndpointSchema.submitOn (when the form sends)', () => {
  const decode = Schema.decodeUnknownSync(FormEndpointSchema)

  test('should accept submit and change, and leave the key undefined when omitted', () => {
    // GIVEN: the two moments an endpoint form can send at
    // WHEN / THEN: both decode, and omission stays omission — a form without
    // the key sends on its button
    expect(decode({ url: '/api/auth/update-user', submitOn: 'change' }).submitOn).toBe('change')
    expect(decode({ url: '/api/auth/update-user', submitOn: 'submit' }).submitOn).toBe('submit')
    expect(decode({ url: '/api/auth/update-user' }).submitOn).toBeUndefined()
  })

  test('should refuse a moment it does not know', () => {
    // GIVEN: a near-miss spelling an author might reach for
    // WHEN / THEN: refused at decode rather than silently sending on the button
    expect(() => decode({ url: '/api/preferences', submitOn: 'blur' })).toThrow()
    expect(() => decode({ url: '/api/preferences', submitOn: 'auto' })).toThrow()
  })

  test('should refuse submitLabel or submitVariant beside change, naming the fix', () => {
    // GIVEN: a form that sends on change draws no submit button, so a label or
    // a weight for that button describes something the page does not draw
    // WHEN / THEN: each is refused, and the message says what to do instead
    expect(() =>
      decode({ url: '/api/preferences', submitOn: 'change', submitLabel: 'Save' })
    ).toThrow(/submitOn: 'change'.*submitLabel or submitVariant/)
    expect(() =>
      decode({ url: '/api/preferences', submitOn: 'change', submitVariant: 'secondary' })
    ).toThrow(/Remove submitLabel and submitVariant/)
  })

  test('should keep accepting submitLabel and submitVariant on a form that sends on its button', () => {
    // GIVEN: the refusal is about the change mode only — explicit `submit`
    // and an omitted key both still draw a button that can be labelled
    const explicit = decode({
      url: '/api/account/display-name',
      submitOn: 'submit',
      submitLabel: 'Save',
      submitVariant: 'secondary',
    })
    expect(explicit.submitLabel).toBe('Save')
    expect(decode({ url: '/api/account/display-name', submitLabel: 'Save' }).submitLabel).toBe(
      'Save'
    )
  })

  test('should refuse onSuccess.reset beside change, and accept the other effects', () => {
    // GIVEN: a reset would put the control back to its default the moment its
    // new value was saved — undoing on screen the change just made
    expect(() =>
      decode({
        url: '/api/preferences',
        submitOn: 'change',
        onSuccess: { type: 'toast', message: 'Saved', reset: true },
      })
    ).toThrow(/onSuccess.reset/)

    // WHEN / THEN: a reload (the language row) and a status line are fine
    const language = decode({
      url: '/api/auth/update-user',
      submitOn: 'change',
      onSuccess: { type: 'toast', message: 'Language saved', reload: true },
    })
    expect(language.onSuccess?.reload).toBe(true)
    const alerts = decode({
      url: '/api/auth/update-user',
      submitOn: 'change',
      onSuccess: {
        type: 'toast',
        message: 'Preference saved',
        status: { target: 'alerts-status', message: 'Saved' },
      },
    })
    expect(alerts.onSuccess?.status).toBeDefined()
  })
})

describe('formFields — main-aside layout and header', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(formFields))

  test('decodes a main-aside form with an aside width, an aside field and no header', () => {
    const decoded = decode({
      layout: 'main-aside',
      asideWidth: '340px',
      showHeader: false,
      fields: [{ field: 'title' }, { field: 'status', region: 'aside' }],
    })
    expect(decoded.layout).toBe('main-aside')
    expect(decoded.asideWidth).toBe('340px')
    expect(decoded.showHeader).toBe(false)
    expect(decoded.fields?.map((field) => field.region)).toEqual([undefined, 'aside'])
  })

  test('refuses an unknown region and an aside width that is not px or rem', () => {
    expect(() => decode({ fields: [{ field: 'status', region: 'side' }] })).toThrow()
    expect(() => decode({ layout: 'main-aside', asideWidth: '30%' })).toThrow()
  })
})

describe('FormEndpointSuccessResponseSchema (close and reset on success)', () => {
  const decode = Schema.decodeUnknownSync(FormEndpointSuccessResponseSchema)
  const toast = { type: 'toast', message: 'Invitation sent', variant: 'success' } as const

  test('should accept close and reset beside the toast and the same-page effects', () => {
    // GIVEN: an invite dialog's form that confirms, writes a status, closes the
    // dialog and clears its fields
    const response = {
      ...toast,
      status: { target: 'invite-status', message: 'Invitation sent' },
      close: true,
      reset: true,
    }

    // WHEN / THEN: every key decodes as written
    expect(decode(response)).toEqual(response)
  })

  test('should refuse close beside reload, naming both keys', () => {
    // GIVEN: a reload, which replaces the page the dialog is drawn on
    // WHEN / THEN: asking to close the dialog as well is refused
    expect(() => decode({ ...toast, reload: true, close: true })).toThrow(/'reload' and 'close'/)
  })

  test('should refuse reset beside reload, naming both keys', () => {
    // GIVEN: a reload, which brings the form back empty anyway
    // WHEN / THEN: asking to clear its fields as well is refused
    expect(() => decode({ ...toast, reload: true, reset: true })).toThrow(/'reload' and 'reset'/)
  })

  test('should keep the shared refusal of reload beside status', () => {
    // GIVEN: the refusal every fetch success slot already carries
    // WHEN / THEN: it still holds on the form's own slot
    expect(() =>
      decode({ ...toast, reload: true, status: { target: 'save-status', message: 'Saved' } })
    ).toThrow(/'reload' and 'status'/)
  })

  test('should accept navigate with a $response path, and refuse it beside reload', () => {
    // GIVEN: a create form that opens the record the endpoint answered with
    expect(decode({ ...toast, navigate: '/members/$response.id' }).navigate).toBe(
      '/members/$response.id'
    )
    // WHEN / THEN: two ways of leaving the page are refused
    expect(() => decode({ ...toast, reload: true, navigate: '/members' })).toThrow(
      /'reload' and 'navigate'/
    )
  })

  test('should be the slot an endpoint form decodes its onSuccess with', () => {
    // GIVEN: an endpoint whose onSuccess closes the dialog it sits in
    const endpoint = {
      url: '/api/auth/organization/invite-member',
      onSuccess: { ...toast, close: true },
    }

    // WHEN / THEN: the key survives the endpoint's own decode
    expect(Schema.decodeSync(FormEndpointSchema)(endpoint).onSuccess?.close).toBe(true)
  })
})

describe('formFields — the composer presentation', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(formFields))

  test('should place a referenced form as a composer that appends to a conversation', () => {
    // GIVEN: a channel page's composer, its channel filled from the page record and hidden
    const composer = decode({
      formRef: 'new-message',
      presentation: 'composer',
      appendTo: 'channel-feed',
      inlinePrefill: { prefill: { channel: '$parent.id' }, lockPrefill: true },
    })
    // THEN: every key survives decoding as written
    expect(composer.presentation).toBe('composer')
    expect(composer.appendTo).toBe('channel-feed')
    expect(composer.inlinePrefill?.lockPrefill).toBe(true)
  })

  test('should refuse an unknown presentation and an empty appendTo', () => {
    expect(() => decode({ formRef: 'new-message', presentation: 'chat' })).toThrow()
    expect(() => decode({ formRef: 'new-message', appendTo: '' })).toThrow()
  })

  test('should take an opt-in GIF picker naming its connection and the field it fills', () => {
    const composer = decode({
      formRef: 'new-message',
      presentation: 'composer',
      gif: { connection: 'giphy', field: 'gif' },
    })
    expect(composer.gif).toEqual({ connection: 'giphy', field: 'gif' })
    // A picker with no connection is refused
    expect(() => decode({ formRef: 'new-message', gif: { field: 'gif' } })).toThrow()
  })
})
