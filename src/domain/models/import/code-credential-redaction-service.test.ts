/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CODE_TOKEN_SHAPES,
  redactSourceCode,
  redactStringContent,
} from './code-credential-redaction-service'
import { REDACTED } from './credential-redaction-service'

/**
 * Fake credentials, assembled at run time so the committed source holds no
 * contiguous token shape for the secret scanner to flag.
 */
const fake = (...parts: readonly string[]): string => parts.join('')
const BODY = 'Ab3dE5fG7hJ9kL2mN4pQ6rS8tV1wX3yZ5'
const OPENAI = fake('sk-', 'proj-', BODY)
const STRIPE = fake('sk', '_live_', BODY)
const STRIPE_PUBLIC = fake('pk', '_live_', BODY)
const SLACK = fake('xo', 'xb-', '1234567890-', BODY)
const GITHUB = fake('gh', 'p_', BODY, 'aB')
const GITHUB_OAUTH = fake('gh', 'o_', BODY, 'cD')
const GITHUB_PAT = fake('github', '_pat_', BODY, '_', BODY)
const AWS = fake('AK', 'IA', 'Q3ZT7R2LW9XK4M5N')
const GOOGLE = fake('AI', 'za', 'Sy', BODY.slice(0, 33))
const JWT = fake('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'ey', 'JzdWIiOiI0MiJ9', '.', 'k9Qz7Lr2Wm4Tx8Vb')
const HEX = fake('9f86d081884c7d65', '9a2feaa0c55ad015', 'a3bf4f1b2b0b822c')
const BASE64 = fake('q8Zr3VmT7xKp2LwN', '9sDf4GhJ6kBn1QeY')
const BASIC = fake('YWxp', 'Y2U6czNjcmV0', 'MQ==')

const redact = (code: string, language: 'javascript' | 'python' = 'javascript') =>
  redactSourceCode(code, language)

describe('redactSourceCode — an n8n Code node', () => {
  test('replaces a string assigned to a credential name, and nothing else', () => {
    const code = [
      '// Call the CRM with our key',
      `const apiKey = "${fake('crm-', 'hunter2-prod')}"`,
      "const base = 'https://crm.example.com/v2'",
      'const res = await this.helpers.httpRequest({',
      "  method: 'POST',",
      '  url: `${base}/leads`,',
      "  headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' },",
      '  body: { email: $json.email },',
      '})',
      'return [{ json: res }]',
    ].join('\n')
    const expected = code.replace(fake('crm-', 'hunter2-prod'), REDACTED)
    expect(redact(code)).toEqual({ code: expected, removed: 1 })
  })

  test('replaces credentials in a header object, a Bearer value and a setHeader call', () => {
    const code = [
      'const headers = {',
      `  Authorization: "Bearer ${OPENAI}",`,
      `  "x-auth-token": '${fake('tok', '-9931')}',`,
      "  Accept: 'application/json',",
      '}',
      `req.setHeader('Private-Token', '${fake('glp', 'at-local')}')`,
      `const auth = 'Basic ${BASIC}'`,
    ].join('\n')
    const expected = [
      'const headers = {',
      `  Authorization: "${REDACTED}",`,
      `  "x-auth-token": '${REDACTED}',`,
      "  Accept: 'application/json',",
      '}',
      `req.setHeader('Private-Token', '${REDACTED}')`,
      `const auth = 'Basic ${REDACTED}'`,
    ].join('\n')
    expect(redact(code)).toEqual({ code: expected, removed: 4 })
  })

  test('removes known key prefixes, JWTs and URL credentials from any string', () => {
    const code = [
      `const openai = new OpenAI({ key: process.env.KEY ?? "${OPENAI}" })`,
      `const stripe = require('stripe')('${STRIPE}')`,
      `const pub = '${STRIPE_PUBLIC}'`,
      `const slack = ["${SLACK}"]`,
      `const repos = ['${GITHUB}', '${GITHUB_OAUTH}', '${GITHUB_PAT}']`,
      `const aws = { region: 'eu-west-3', id: '${AWS}' }`,
      `const maps = 'https://maps.example.com/js?libraries=places&key=${GOOGLE}'`,
      `const session = '${JWT}'`,
      `const db = 'postgres://admin:${fake('pa', 'ss1')}@db.example.com:5432/crm'`,
      `const hook = "https://api.example.com/v1/items?limit=10&access_token=${fake('abc', '123')}"`,
    ].join('\n')
    const expected = [
      `const openai = new OpenAI({ key: process.env.KEY ?? "${REDACTED}" })`,
      `const stripe = require('stripe')('${REDACTED}')`,
      `const pub = '${REDACTED}'`,
      `const slack = ["${REDACTED}"]`,
      `const repos = ['${REDACTED}', '${REDACTED}', '${REDACTED}']`,
      `const aws = { region: 'eu-west-3', id: '${REDACTED}' }`,
      `const maps = 'https://maps.example.com/js?libraries=places&key=${REDACTED}'`,
      `const session = '${REDACTED}'`,
      `const db = 'postgres://${REDACTED}@db.example.com:5432/crm'`,
      `const hook = "https://api.example.com/v1/items?limit=10&access_token=${REDACTED}"`,
    ].join('\n')
    expect(redact(code)).toEqual({ code: expected, removed: 12 })
  })

  test('removes long random hex and base64 strings', () => {
    const code = `const digest = "${HEX}"\nconst blob = \`${BASE64}\``
    expect(redact(code)).toEqual({
      code: `const digest = "${REDACTED}"\nconst blob = \`${REDACTED}\``,
      removed: 2,
    })
  })

  test('keeps comments byte for byte, even when they quote a key name', () => {
    const code = [
      '/* apiKey = "set me in the credentials tab" */',
      "// token: 'not a string literal, a comment'",
      "const label = 'token: shown to the user'",
    ].join('\n')
    expect(redact(code)).toEqual({ code, removed: 0 })
  })
})

describe('redactSourceCode — a Python snippet', () => {
  test('replaces assignments, annotated assignments, keyword arguments and dict keys', () => {
    const code = [
      'import requests',
      '',
      '# The key lives here until we move it',
      `API_KEY = "${fake('live-', '5521')}"`,
      `password: str = '${fake('hun', 'ter2')}'`,
      `client = Client(api_key="${fake('k-', '889')}", region="eu")`,
      `headers = {"Authorization": f"Bearer ${GITHUB}", "Accept": "application/json"}`,
      'doc = """',
      `Use token ${OPENAI} for the sandbox.`,
      '"""',
      'resp = requests.get("https://api.example.com/v1/me", headers=headers)',
      'return resp.json()',
    ].join('\n')
    const expected = [
      'import requests',
      '',
      '# The key lives here until we move it',
      `API_KEY = "${REDACTED}"`,
      `password: str = '${REDACTED}'`,
      `client = Client(api_key="${REDACTED}", region="eu")`,
      `headers = {"Authorization": f"${REDACTED}", "Accept": "application/json"}`,
      'doc = """',
      `Use token ${REDACTED} for the sandbox.`,
      '"""',
      'resp = requests.get("https://api.example.com/v1/me", headers=headers)',
      'return resp.json()',
    ].join('\n')
    expect(redact(code, 'python')).toEqual({ code: expected, removed: 5 })
  })

  test('reads a `#` as a comment in Python, so a quote inside it opens no string', () => {
    const code = `# don't paste the key here\nname = 'Ada'`
    expect(redact(code, 'python')).toEqual({ code, removed: 0 })
  })
})

describe('redactSourceCode — what stays untouched', () => {
  test('a normal string, a UUID record id, short hex and an identifier-like constant', () => {
    const code = [
      "const greeting = 'Hello, welcome back to the dashboard'",
      "const recordId = '550e8400-e29b-41d4-a716-446655440000'",
      "const RECORD = '550E8400-E29B-41D4-A716-446655440000'",
      "const color = '#a3bf4f'",
      "const sha = 'a3bf4f1b2b0b822c'",
      "const objectId = '507f1f77bcf86cd799439011'",
      "const event = 'getUserProfileByIdV2AndCacheTheResult2024'",
      "const file = '/Users/Camille/Documents/2024/Reports/Q1/summary.pdf'",
      "const plan = 'Basic information about the customer'",
      "const url = 'https://api.example.com/v1/items?limit=10&page=2'",
      'const tpl = `?token=${token}&key={{ $json.key }}`',
      'if (token === "expired") return []',
      'const apiKey = `${$env.CRM_KEY}`',
      "const secret = ''",
    ].join('\n')
    expect(redact(code)).toEqual({ code, removed: 0 })
  })

  test('the inside of a string keeps everything around the removed credential', () => {
    expect(redactStringContent(`Bearer ${OPENAI} (sandbox)`)).toEqual({
      code: `Bearer ${REDACTED} (sandbox)`,
      removed: 1,
    })
  })

  test('every shape row is named and global', () => {
    expect(CODE_TOKEN_SHAPES.every((row) => row.name !== '' && row.pattern.global)).toBe(true)
  })
})

describe('redactSourceCode — determinism', () => {
  test('the same code redacts the same way every time, and redacting twice changes nothing', () => {
    const code = `const apiKey = "${fake('k-', '889')}"\nconst t = '${JWT}'`
    const first = redact(code)
    expect(redact(code)).toEqual(first)
    expect(redact(first.code)).toEqual({ code: first.code, removed: 0 })
  })
})
