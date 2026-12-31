/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SECRET_CONTENT_PATTERNS,
  hasPlaceholderSegment,
  isPasswordScopePath,
  isPlaceholderValue,
  isScannablePath,
  scanContent,
  scanFileContent,
  scanPasswordAssignments,
} from './check-env-secrets-patterns'

/**
 * Every fixture below is ASSEMBLED at runtime. A literal secret shape in this
 * file would be a finding of the very gate it tests, and exempting the test
 * file would be a hole in that gate.
 */
const j = (...parts: readonly string[]): string => parts.join('')

/** A deterministic mixed-case alphanumeric run with no placeholder segment in it. */
const alnum = (length: number): string =>
  Array.from({ length }, (_, i) => 'a7K2qZ9mB4tR8vN3cW6pL1'[i % 22]).join('')
const hex = (length: number): string =>
  Array.from({ length }, (_, i) => '3f9a1c7e5b2d8046'[i % 16]).join('')
const upper = (length: number): string =>
  Array.from({ length }, (_, i) => 'Q3EGRBT7WZN5P2LH'[i % 16]).join('')
const uuid = j(hex(8), '-', hex(4), '-', hex(4), '-', hex(4), '-', hex(12))

/** One true positive per pattern id. The coverage test below holds this map to the catalogue. */
const TRUE_POSITIVES: Readonly<Record<string, string>> = {
  'private-key-block': j(
    '-----BEGIN ',
    'RSA PRIVATE KEY-----\n',
    'MIIE',
    alnum(60),
    '\n',
    alnum(64)
  ),
  jwt: j('eyJ', 'hbGciOiJIUzI1NiJ9', '.eyJ', 'zdWIiOiIxMjM0NTY3ODkwIn0', '.', alnum(43)),
  'stripe-key': j('const k = "sk', '_live_', alnum(24), '"'),
  'aws-access-key-id': j('AWS_ACCESS_KEY_ID=', 'AKIA', upper(16)),
  'aws-secret-access-key': j('aws_secret', '_access_key = ', alnum(40)),
  'scaleway-secret-key': j('SCW_SECRET', '_KEY=', uuid),
  'github-token': j('token: gh', 'p_', alnum(36)),
  'forgejo-token': j('FORGEJO', '_TOKEN=', hex(40)),
  'gitlab-token': j('glp', 'at-', alnum(20)),
  'anthropic-key': j('sk-', 'ant-api03-', alnum(90)),
  'openai-key': j('sk-', 'proj-', alnum(48)),
  'slack-token': j('xox', 'b-', '1234567890', '-', alnum(24)),
  'sendgrid-key': j('S', 'G.', alnum(22), '.', alnum(43)),
  'resend-key': j('r', 'e_', alnum(8), '_', alnum(24)),
  'brevo-key': j('xkey', 'sib-', hex(64), '-', alnum(16)),
}

describe('SECRET_CONTENT_PATTERNS — every pattern fires on its true positive', () => {
  test('the fixture map covers the whole catalogue (a new pattern needs a fixture)', () => {
    expect(Object.keys(TRUE_POSITIVES).sort()).toEqual(
      SECRET_CONTENT_PATTERNS.map((pattern) => pattern.id).sort()
    )
  })

  test.each(Object.entries(TRUE_POSITIVES))('%s', (id, fixture) => {
    const findings = scanContent('fixture.ts', fixture)
    expect(findings.map((finding) => finding.patternId)).toContain(id)
  })

  test('a finding carries the file, the line and the pattern id — never the matched value', () => {
    const findings = scanContent('a/b.ts', j('// one\n', TRUE_POSITIVES['github-token'] ?? ''))
    expect(findings).toEqual([{ file: 'a/b.ts', line: 2, patternId: 'github-token' }])
  })

  test('PGP and OpenSSH private blocks, header and body on separate lines', () => {
    const pgp = j('-----BEGIN PGP ', 'PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\n', alnum(64))
    const ssh = j('-----BEGIN OPENSSH ', 'PRIVATE KEY-----\n', alnum(70))
    expect(scanContent('k.asc', pgp).map((f) => f.patternId)).toEqual(['private-key-block'])
    expect(scanContent('id', j('\n\n', ssh))).toEqual([
      { file: 'id', line: 3, patternId: 'private-key-block' },
    ])
  })

  test('a PEM block written as one escaped string is still a key', () => {
    const escaped = j('"-----BEGIN ', 'PRIVATE KEY-----\\n', alnum(64), '\\n"')
    expect(scanContent('k.json', escaped).map((f) => f.patternId)).toEqual(['private-key-block'])
  })
})

/** The lines a private key is found on. */
const linesOf = (text: string): readonly number[] =>
  scanContent('k.pem', text)
    .filter((finding) => finding.patternId === 'private-key-block')
    .map((finding) => finding.line)

describe('private-key-block — header lines before the key material', () => {
  const begin = j('-----BEGIN ', 'RSA PRIVATE KEY-----')
  const headers = j('Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,', upper(32), '\n\n')

  test('an encrypted key, raw and as one escaped string', () => {
    const key = j(begin, '\n', headers, alnum(64), '\n')
    expect(linesOf(key)).toEqual([1])
    expect(linesOf(JSON.stringify({ key }))).toEqual([1])
  })

  test('two keys in one file are two findings, each on its own line', () => {
    const key = j(begin, '\n', headers, alnum(64), '\n')
    expect(linesOf(j(key, key))).toEqual([1, 6])
  })

  test('a header with no material does not hide the key after it', () => {
    expect(linesOf(j(begin, '\nNote: spare\n', begin, '\n', alnum(64)))).toEqual([3])
    expect(linesOf(j(begin, '\nNote: ', begin, '\nNote: spare\n', alnum(64)))).toEqual([1])
  })

  // Long repetitive text, read in linear time: the answer is what the test holds.
  test.each([
    ['header names on one line', 'A: '.repeat(50_000)],
    ['header lines', 'A: b\n'.repeat(50_000)],
    ['escaped line breaks', 'A: \\n'.repeat(50_000)],
    ['blank lines', '\n'.repeat(50_000)],
    ['openings in header lines', j('A: ', begin, '\n').repeat(20_000)],
  ])('a long run of %s is a key only when material follows', (_label, run) => {
    expect(linesOf(j(begin, '\n', run, '!'))).toEqual([])
    expect(linesOf(j(begin, '\n', run, alnum(64)))).toEqual([1])
  })
})

describe('true negatives — identifiers and code that only LOOK like secrets', () => {
  test.each([
    [
      'a PEM header with no key material (code that builds or detects one)',
      j("'-----BEGIN ", "PRIVATE KEY-----'"),
    ],
    ['a bare UUID (row id, request id)', j('const id = "', uuid, '"')],
    [
      'a Scaleway ACCESS-key ID — an identifier, deliberately unmatched',
      j('SCW_ACCESS', '_KEY=SCW', upper(17)),
    ],
    ['a 40-hex git SHA', j('commit ', hex(40))],
    ['the AWS documentation key', j('AKIA', 'IOSFODNN7', 'EXAMPLE')],
    [
      'a JWT whose signature says it is fake',
      j('eyJ', 'hbGciOiJIUzI1NiJ9', '.eyJ', 'zdWIiOiIxMjM0NTY3ODkwIn0', '.signature-placeholder'),
    ],
    ['a masked key', j('sk', '_live_', 'xxxxxxxxxxxxxxxxxxxx')],
    ['a truncated key in prose', j('shows sk', '_live_b7e2… from here on')],
  ])('%s', (_label, text) => {
    expect(scanContent('fixture.ts', text)).toEqual([])
  })
})

describe('scanContent — fail-closed canary', () => {
  test('refuses to scan with an empty pattern list rather than report clean', () => {
    expect(() => scanContent('f.ts', TRUE_POSITIVES.jwt ?? '', [])).toThrow(/empty pattern list/)
  })
})

describe('isPlaceholderValue — whole-token rule', () => {
  test.each([
    '',
    '""',
    'change-me',
    'CHANGE-ME',
    'dev-preview-admin-secret-change-me',
    'change-me-generate-with-openssl-rand-base64-48',
    '__REPLACE_WITH_SECRET_KEY__',
    '<generate with: sovrium secret generate>',
    '<shared demo password>',
    'your-api-key-here',
    'your_password',
    'xxx',
    'SCWxxxxxxxxxxxxxxxxx',
    '****',
    'preview-dummy',
    '${{ secrets.MIRROR_TOKEN }}',
    '${POSTGRES_PASSWORD:?set it in .env}',
    '$SECRET',
    '$(openssl rand -base64 24)',
    'choose-a-password sovrium seed app.yaml',
    '          # a long password of your own, never a shared one',
    'true',
    '5432',
    'postgres://user@localhost:5432/db',
    'postgresql://glitchtip_user:CHANGE-ME@managed-pg.example.internal:5432/glitchtip',
    'sqlite:./data.db',
  ])('%p is a placeholder', (value) => {
    expect(isPlaceholderValue(value)).toBe(true)
  })

  test.each([
    // Whole words, never substrings: each of these only CONTAINS a placeholder word.
    [j('sk', '_test_', alnum(24)), 'contains "test"'],
    ['s3cr3t-on-db.local', 'contains "local"'],
    ['admin-dev-admin-pw', 'contains "dev-"'],
    ['Fernhill-Demo-Password-2026', 'a demo password'],
    ['SecureP@ssw0rd!', 'a ready-made example password'],
    ['postgres://admin:s3cr3tPass@db.prod.internal:5432/app', 'credentials on a remote host'],
  ])('%p is NOT a placeholder (%s)', (value) => {
    expect(isPlaceholderValue(value)).toBe(false)
  })
})

describe('hasPlaceholderSegment', () => {
  test('a whole placeholder segment or a xxxx mask marks a match as fake', () => {
    expect(hasPlaceholderSegment('abc.def.signature-placeholder')).toBe(true)
    expect(hasPlaceholderSegment(j('sk', '_test_example_', alnum(10)))).toBe(true)
    expect(hasPlaceholderSegment(j('sk', '_live_', alnum(24)))).toBe(false)
  })
})

describe('scanPasswordAssignments', () => {
  const demo = j('Fernhill-Demo-', 'Password-2026')

  test('a COMMENTED demo password in an env template is a finding', () => {
    const content = j('# AUTH_ADMIN_EMAIL=owner@example.com\n# AUTH_ADMIN', '_PASSWORD=', demo)
    expect(scanPasswordAssignments('src/templates/x/.env.example', content)).toEqual([
      {
        file: 'src/templates/x/.env.example',
        line: 2,
        patternId: 'password-assignment',
        key: 'AUTH_ADMIN_PASSWORD',
      },
    ])
  })

  test.each([
    ['YAML', 'compose.yaml', j('      SOVRIUM_SEED', '_PASSWORD: ', demo)],
    [
      'README shell line',
      'README.md',
      j('SOVRIUM_SEED', '_PASSWORD=', demo, ' sovrium seed app.yaml'),
    ],
    ['abbreviated key', 'docs/smtp.md', j('SMTP', '_PASS=', demo)],
  ])('%s', (_label, file, line) => {
    expect(scanPasswordAssignments(file, line)).toHaveLength(1)
  })

  test.each([
    j('# AUTH_ADMIN', '_PASSWORD=          # a long password of your own'),
    j('AUTH_ADMIN', '_PASSWORD=<shared demo password>'),
    j('SOVRIUM_SEED', '_PASSWORD=choose-a-password sovrium seed app.yaml'),
    j('POSTGRES', '_PASSWORD: ${POSTGRES_PASSWORD:?set it in .env}'),
    j('KEYCHAIN', '_PASSWORD="$(openssl rand -base64 24)"'),
    j('SMTP', '_PASS='),
    'The AUTH_ADMIN_PASSWORD variable seeds the first admin.',
  ])('%p is not a finding', (line) => {
    expect(scanPasswordAssignments('README.md', line)).toEqual([])
  })

  test('source code is out of scope for the password rule (fixtures), never for the prefixed patterns', () => {
    const source = j('ADMIN', "_PASSWORD='", demo, "'\n", TRUE_POSITIVES['stripe-key'] ?? '')
    expect(isPasswordScopePath('specs/a.spec.ts')).toBe(false)
    expect(scanFileContent('specs/a.spec.ts', source).map((f) => f.patternId)).toEqual([
      'stripe-key',
    ])
    expect(
      scanFileContent('docs/a.md', source)
        .map((f) => f.patternId)
        .sort()
    ).toEqual(['password-assignment', 'stripe-key'])
  })
})

describe('isScannablePath', () => {
  test.each([
    'src/index.ts',
    '.claude/skills/reading-ci-logs/SKILL.md',
    '.mcp.json',
    'src/templates/x/.env.example',
    // Segment equality, at the root only: an over-broad exclusion disables the
    // guard silently, which a green run cannot reveal.
    'vendor-keys/notes.md',
    'apps/vendors/.env.example',
    'src/infrastructure/vendor/.env.example',
  ])('%s is scanned', (file) => {
    expect(isScannablePath(file)).toBe(true)
  })

  test.each([
    'vendor/bun/test/js/node/test/fixtures/dotenv/a.env',
    'vendor/effect/.envrc',
    'vendor\\hono\\.env.example',
    'bun.lock',
    'desktop/src-tauri/Cargo.lock',
    'node_modules/x/index.js',
    'public/hero.avif',
    'docs/a.pdf',
  ])('%s is not scanned', (file) => {
    expect(isScannablePath(file)).toBe(false)
  })
})
