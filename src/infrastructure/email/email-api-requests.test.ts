/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  apiMessageRefusal,
  buildEmailApiRequest,
  fitSesFileName,
  parseMailbox,
  providerErrorDetail,
  providerMessageId,
  redactSecrets,
  toMailboxes,
  toOutgoingMessage,
} from './email-api-requests'
import { getDefaultFrom } from './nodemailer'

const MESSAGE = toOutgoingMessage({
  from: '"Atelier Marceau" <bonjour@atelier-marceau.example>',
  to: 'claire.dumas@example.com',
  cc: ['"Dupont, Marc" <marc@example.com>'],
  replyTo: { name: 'Support', address: 'aide@atelier-marceau.example' },
  subject: 'Votre commande',
  html: '<p>Bonjour</p>',
  text: 'Bonjour',
})

describe('parseMailbox and toMailboxes', () => {
  test('read the quoted, bare-name and address-only forms', () => {
    expect(parseMailbox('"Atelier" <a@b.test>')).toEqual({ name: 'Atelier', address: 'a@b.test' })
    expect(parseMailbox('Atelier <a@b.test>')).toEqual({ name: 'Atelier', address: 'a@b.test' })
    expect(parseMailbox(' a@b.test ')).toEqual({ address: 'a@b.test' })
    expect(parseMailbox('  ')).toBeUndefined()
  })

  test('split a header list on commas outside quotes', () => {
    expect(toMailboxes('a@b.test, "Dupont, Marc" <m@b.test>')).toEqual([
      { address: 'a@b.test' },
      { name: 'Dupont, Marc', address: 'm@b.test' },
    ])
  })

  test('accept nodemailer address objects and lists, and ignore anything else', () => {
    expect(toMailboxes([{ address: 'a@b.test', name: 'A' }, 'c@d.test'])).toEqual([
      { address: 'a@b.test', name: 'A' },
      { address: 'c@d.test' },
    ])
    expect(toMailboxes(undefined)).toEqual([])
    expect(toMailboxes(42)).toEqual([])
  })
})

describe('buildEmailApiRequest', () => {
  test('Brevo: api-key header and its own field names', () => {
    const request = buildEmailApiRequest(
      { kind: 'brevo', apiKey: 'xkeysib-1', baseUrl: 'https://api.brevo.com/v3' },
      MESSAGE,
      0
    )
    expect(request.url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(request.headers['api-key']).toBe('xkeysib-1')
    expect(JSON.parse(request.body)).toEqual({
      sender: { email: 'bonjour@atelier-marceau.example', name: 'Atelier Marceau' },
      to: [{ email: 'claire.dumas@example.com' }],
      cc: [{ email: 'marc@example.com', name: 'Dupont, Marc' }],
      replyTo: { email: 'aide@atelier-marceau.example', name: 'Support' },
      subject: 'Votre commande',
      htmlContent: '<p>Bonjour</p>',
      textContent: 'Bonjour',
    })
  })

  test('Resend: bearer key and Name <address> strings', () => {
    const request = buildEmailApiRequest(
      { kind: 'resend', apiKey: 're_1', baseUrl: 'https://api.resend.com' },
      MESSAGE,
      0
    )
    expect(request.url).toBe('https://api.resend.com/emails')
    expect(request.headers['authorization']).toBe('Bearer re_1')
    expect(JSON.parse(request.body)).toMatchObject({
      from: 'Atelier Marceau <bonjour@atelier-marceau.example>',
      to: ['claire.dumas@example.com'],
      reply_to: ['Support <aide@atelier-marceau.example>'],
      html: '<p>Bonjour</p>',
      text: 'Bonjour',
    })
  })

  test('SES: simple content, signed for the ses service in its region', () => {
    const request = buildEmailApiRequest(
      {
        kind: 'ses',
        region: 'eu-west-3',
        accessKeyId: 'AKID',
        secretAccessKey: 'secret',
        baseUrl: 'https://email.eu-west-3.amazonaws.com',
      },
      toOutgoingMessage({
        from: '"Équipe" <a@b.test>',
        to: 'c@d.test',
        subject: 'S',
        html: '<p>H</p>',
      }),
      Date.UTC(2026, 9, 6, 10, 15, 0)
    )
    expect(request.url).toBe('https://email.eu-west-3.amazonaws.com/v2/email/outbound-emails')
    expect(request.headers['x-amz-date']).toBe('20261006T101500Z')
    expect(request.headers['authorization']).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKID\/20261006\/eu-west-3\/ses\/aws4_request, /
    )
    const body = JSON.parse(request.body) as Record<string, unknown>
    expect(body['FromEmailAddress']).toBe('=?UTF-8?B?w4lxdWlwZQ==?= <a@b.test>')
    expect(body).toMatchObject({
      Destination: { ToAddresses: ['c@d.test'] },
      Content: { Simple: { Subject: { Data: 'S' }, Body: { Html: { Data: '<p>H</p>' } } } },
    })
  })
})

describe('provider answers', () => {
  test('read the provider sentence from either casing, or nothing', () => {
    expect(providerErrorDetail('{"code":"unauthorized","message":"Key not found"}')).toBe(
      'Key not found'
    )
    expect(providerErrorDetail('{"Message":"Email address is not verified."}')).toBe(
      'Email address is not verified.'
    )
    expect(providerErrorDetail('<html>bad gateway</html>')).toBeUndefined()
  })

  test("read each provider's message id, or fall back to a synthetic one", () => {
    expect(providerMessageId('{"messageId":"<1@relay>"}', 'brevo')).toBe('<1@relay>')
    expect(providerMessageId('{"id":"49a3"}', 'resend')).toBe('49a3')
    expect(providerMessageId('{"MessageId":"0102"}', 'ses')).toBe('0102')
    expect(providerMessageId('', 'ses')).toBe('ses:accepted')
  })

  test('redact every occurrence of every secret', () => {
    expect(redactSecrets('key xkeysib-1 echoed: xkeysib-1', ['xkeysib-1', ''])).toBe(
      'key [redacted] echoed: [redacted]'
    )
  })
})

describe('attachments', () => {
  const WITH_FILE = toOutgoingMessage({
    from: 'a@b.test',
    to: 'c@d.test',
    subject: 'S',
    html: '<p>H</p>',
    attachments: [
      { filename: 'invoice.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1') },
    ],
  })
  const BASE64 = Buffer.from('%PDF-1').toString('base64')

  test('travel base64-encoded in every provider request', () => {
    const brevo = JSON.parse(
      buildEmailApiRequest({ kind: 'brevo', apiKey: 'k', baseUrl: 'https://x' }, WITH_FILE, 0).body
    )
    expect(brevo.attachment).toEqual([{ name: 'invoice.pdf', content: BASE64 }])
    const resend = JSON.parse(
      buildEmailApiRequest({ kind: 'resend', apiKey: 'k', baseUrl: 'https://x' }, WITH_FILE, 0).body
    )
    expect(resend.attachments).toEqual([
      { filename: 'invoice.pdf', content: BASE64, content_type: 'application/pdf' },
    ])
    const ses = JSON.parse(
      buildEmailApiRequest(
        {
          kind: 'ses',
          region: 'eu-west-3',
          accessKeyId: 'AKID',
          secretAccessKey: 'secret',
          baseUrl: 'https://email.eu-west-3.amazonaws.com',
        },
        WITH_FILE,
        0
      ).body
    )
    expect(ses.Content.Simple.Attachments).toEqual([
      { FileName: 'invoice.pdf', ContentType: 'application/pdf', RawContent: BASE64 },
    ])
  })

  test('a message without any carries no attachment field', () => {
    expect(MESSAGE.attachments).toBeUndefined()
  })
})

const withAttachment = (filename: string, contentType: string) =>
  toOutgoingMessage({
    from: 'a@b.test',
    to: 'c@d.test',
    subject: 'S',
    html: '<p>H</p>',
    attachments: [{ filename, contentType, content: Buffer.from('x') }],
  })

describe('SES attachment limits', () => {
  const SES = {
    kind: 'ses',
    region: 'eu-west-3',
    accessKeyId: 'AKID',
    secretAccessKey: 'secret',
    baseUrl: 'https://email.eu-west-3.amazonaws.com',
  } as const

  test('a filename over 255 characters is shortened, keeping its extension', () => {
    const fitted = fitSesFileName(`${'é'.repeat(300)}.pdf`)
    expect(Array.from(fitted)).toHaveLength(255)
    expect(fitted.endsWith('é.pdf')).toBe(true)
    const body = JSON.parse(
      buildEmailApiRequest(SES, withAttachment(`${'a'.repeat(400)}.xlsx`, 'text/csv'), 0).body
    )
    expect(body.Content.Simple.Attachments[0].FileName).toBe(`${'a'.repeat(250)}.xlsx`)
  })

  test('a filename within the limit, or with no extension, is kept or cut plainly', () => {
    expect(fitSesFileName('invoice.pdf')).toBe('invoice.pdf')
    expect(fitSesFileName('b'.repeat(300))).toBe('b'.repeat(255))
  })

  test('a content type over 78 characters is refused naming the file and the limit', () => {
    const long = `application/${'x'.repeat(80)}`
    expect(apiMessageRefusal(SES, withAttachment('a.bin', long))).toContain(
      'refuses the attachment "a.bin"'
    )
    expect(apiMessageRefusal(SES, withAttachment('a.bin', long))).toContain('over the 78')
    expect(apiMessageRefusal(SES, withAttachment('a.pdf', 'application/pdf'))).toBeUndefined()
    expect(
      apiMessageRefusal(
        { kind: 'brevo', apiKey: 'k', baseUrl: 'https://x' },
        withAttachment('a', long)
      )
    ).toBeUndefined()
  })
})

describe('extra headers', () => {
  const BULK = toOutgoingMessage({
    from: 'a@b.test',
    to: 'c@d.test',
    subject: 'S',
    html: '<p>H</p>',
    headers: {
      'List-Unsubscribe': '<https://club.example/api/email/unsubscribe?token=t>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  })

  test('travel in every provider request', () => {
    const brevo = JSON.parse(
      buildEmailApiRequest({ kind: 'brevo', apiKey: 'k', baseUrl: 'https://x' }, BULK, 0).body
    )
    expect(brevo.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    const resend = JSON.parse(
      buildEmailApiRequest({ kind: 'resend', apiKey: 'k', baseUrl: 'https://x' }, BULK, 0).body
    )
    expect(resend.headers['List-Unsubscribe']).toContain('/api/email/unsubscribe')
    const ses = JSON.parse(
      buildEmailApiRequest(
        {
          kind: 'ses',
          region: 'eu-west-3',
          accessKeyId: 'AKID',
          secretAccessKey: 'secret',
          baseUrl: 'https://email.eu-west-3.amazonaws.com',
        },
        BULK,
        0
      ).body
    )
    expect(ses.Content.Simple.Headers).toContainEqual({
      Name: 'List-Unsubscribe-Post',
      Value: 'List-Unsubscribe=One-Click',
    })
  })

  test('a message without any carries no headers field', () => {
    expect(MESSAGE.headers).toBeUndefined()
  })
})

/** A provider request's JSON body. */
const bodyOf = (request: { readonly body: string }) =>
  JSON.parse(request.body) as Record<string, unknown>

/** Every HTTP transport's request for a mail sent under `name` through `getDefaultFrom`. */
const requestsFor = (name: string) => {
  const saved = { name: process.env.SMTP_FROM_NAME, from: process.env.SMTP_FROM }
  delete process.env.SMTP_FROM_NAME
  process.env.SMTP_FROM = 'ops@acme.test'
  const message = toOutgoingMessage({
    from: getDefaultFrom(name),
    to: 'c@d.test',
    subject: 'S',
    text: 'T',
  })
  if (saved.name !== undefined) process.env.SMTP_FROM_NAME = saved.name
  if (saved.from === undefined) delete process.env.SMTP_FROM
  else process.env.SMTP_FROM = saved.from
  return {
    message,
    brevo: bodyOf(
      buildEmailApiRequest({ kind: 'brevo', apiKey: 'k', baseUrl: 'https://b.test' }, message, 0)
    ),
    resend: bodyOf(
      buildEmailApiRequest({ kind: 'resend', apiKey: 'k', baseUrl: 'https://r.test' }, message, 0)
    ),
    ses: bodyOf(
      buildEmailApiRequest(
        {
          kind: 'ses',
          region: 'eu-west-3',
          accessKeyId: 'A',
          secretAccessKey: 's',
          baseUrl: 'https://s.test',
        },
        message,
        0
      )
    ),
  }
}

describe('a sender name of any shape', () => {
  const NAMES: ReadonlyArray<readonly [string, string, string]> = [
    ['an address in the name', 'Bank <a@b.example>', 'Bank a@b.example'],
    ['a bidirectional override', 'Acme\u202Egnp.exe', 'Acmegnp.exe'],
    ['a NUL', 'Ac\u0000me', 'Acme'],
    ['a very long name', 'A'.repeat(300), 'A'.repeat(300)],
  ]

  for (const [label, name, shown] of NAMES) {
    test(`${label}: every transport sends from the configured address, under the cleaned name`, () => {
      const { message, brevo, resend, ses } = requestsFor(name)
      expect(message.from).toEqual({ address: 'ops@acme.test', name: shown })
      expect(brevo['sender']).toEqual({ email: 'ops@acme.test', name: shown })
      expect(resend['from']).toBe(`${shown} <ops@acme.test>`)
      expect(ses['FromEmailAddress']).toBe(`${shown} <ops@acme.test>`)
    })
  }
})
