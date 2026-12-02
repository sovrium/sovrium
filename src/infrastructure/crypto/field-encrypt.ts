/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { deriveSubkey } from '@/infrastructure/crypto/root-secret'
import type { FieldDecryptionReason } from '@/domain/errors/field-decryption-error'
import type {
  EncryptedColumns,
  EnvelopeBinding,
  WriteOnlyColumnStorage,
} from '@/domain/models/app/tables/write-only-field-service'

/**
 * AES-256-GCM encryption of write-only field values at rest.
 *
 * Envelope, one string in the field's own text column:
 *
 *   sovenc:v1:<keyId>:<iv>:<ciphertext>:<tag>
 *
 * `keyId` is the first 16 hex of the SHA-256 of the subkey, as in
 * `token-encrypt.ts`: a fingerprint that names a wrong key without revealing
 * it. `iv`, `ciphertext` and `tag` are base64url. The additional authenticated
 * data is the table id and the field id, so a renamed table or field keeps
 * reading while an envelope copied into another field, or another table, fails
 * its tag. The record id is not in it: it is unknown at insert.
 *
 * The subkey is `deriveSubkey('sovrium-field-encryption-v1')` over the root
 * secret, resolved lazily on first use for the reason `token-encrypt.ts` gives:
 * importing this module must not provision a key file.
 *
 * `''` and `NULL` are never encrypted, so "set" and "not set" keep their
 * meaning. A value a person writes that begins with `sovenc:` is encrypted like
 * any other ([internal ref] D4): only the reader recognises an envelope, never the
 * writer.
 */

const KEY_LEN = 32 // AES-256
const IV_LEN = 12 // GCM standard
const TAG_LEN = 16
const KEY_SALT = 'sovrium-field-encryption-v1'
/** The envelope's fixed head: the prefix and the format version. */
const ENVELOPE_HEAD = 'sovenc:v1:'
/** Hex characters of sha256(key) kept as the envelope's key fingerprint. */
const KEY_ID_LEN = 16
const KEY_ID_PATTERN = /^[0-9a-f]{16}$/
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/

let cachedKey: Buffer | undefined

/** The field subkey, derived once on first use (scrypt is deliberately slow). */
const fieldKey = (): Buffer => {
  if (cachedKey !== undefined) return cachedKey
  cachedKey = deriveSubkey(KEY_SALT, KEY_LEN)
  return cachedKey
}

/** Fingerprint of the key this process encrypts field values with. */
export const currentFieldKeyId = (): string =>
  createHash('sha256').update(fieldKey()).digest('hex').slice(0, KEY_ID_LEN)

/** The additional authenticated data binding an envelope to its table and field. */
const additionalData = (binding: EnvelopeBinding): Buffer =>
  Buffer.from(JSON.stringify(['sovrium-field', binding.tableId, binding.fieldId]), 'utf8')

/** Encrypt a non-empty plaintext into an envelope bound to `binding`. */
export const encryptFieldValue = (plaintext: string, binding: EnvelopeBinding): string => {
  const iv = randomBytes(IV_LEN)
  const cipher = createCipheriv('aes-256-gcm', fieldKey(), iv)
  cipher.setAAD(additionalData(binding))
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [
    `${ENVELOPE_HEAD}${currentFieldKeyId()}`,
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    tag.toString('base64url'),
  ].join(':')
}

/** The parts of a well-formed envelope. */
interface ParsedEnvelope {
  readonly keyId: string
  readonly iv: Buffer
  readonly ciphertext: Buffer
  readonly tag: Buffer
}

/**
 * The four parts after the head when `value` has an envelope's SHAPE — the
 * head, a 16-hex key id, then three base64url runs — or `undefined`. A string
 * that merely begins with `sovenc:` (a value a person typed) does not.
 */
const envelopeParts = (value: string): readonly string[] | undefined => {
  if (!value.startsWith(ENVELOPE_HEAD)) return undefined
  const parts = value.slice(ENVELOPE_HEAD.length).split(':')
  if (parts.length !== 4) return undefined
  const [keyId = '', ...encoded] = parts
  if (!KEY_ID_PATTERN.test(keyId)) return undefined
  return encoded.every((part) => BASE64URL_PATTERN.test(part)) ? parts : undefined
}

/** `part` decoded, only when it is the CANONICAL base64url of what it decodes to. */
const canonicalBytes = (part: string): Buffer | undefined => {
  const bytes = Buffer.from(part, 'base64url')
  // A decoder ignores the unused low bits of the last character, so two strings
  // can decode to one tag: accepting both would let a changed envelope read.
  return bytes.toString('base64url') === part ? bytes : undefined
}

/**
 * The parts of an envelope-shaped `value`, decoded; `'malformed'` when its
 * shape is an envelope's but a part is not canonical or the iv or tag has the
 * wrong length (an altered envelope, never a value); `undefined` otherwise.
 */
const parseEnvelope = (value: string): ParsedEnvelope | 'malformed' | undefined => {
  const parts = envelopeParts(value)
  if (parts === undefined) return undefined
  const [keyId = '', ...encoded] = parts
  const [iv, ciphertext, tag] = encoded.map(canonicalBytes)
  return iv?.length === IV_LEN && ciphertext !== undefined && tag?.length === TAG_LEN
    ? { keyId, iv, ciphertext, tag }
    : 'malformed'
}

/** Whether `value` has an envelope's shape (its tag unchecked). */
export const isFieldEnvelope = (value: unknown): value is string =>
  typeof value === 'string' && envelopeParts(value) !== undefined

/** What reading one stored value gave: its plaintext, or why it could not be read. */
export type StoredValueReading =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'failed'; readonly reason: FieldDecryptionReason }

/** Decrypt a parsed envelope bound to `binding`, or say why it cannot be. */
const openEnvelope = (envelope: ParsedEnvelope, binding: EnvelopeBinding): StoredValueReading => {
  if (envelope.keyId !== currentFieldKeyId()) return { kind: 'failed', reason: 'key' }
  try {
    const decipher = createDecipheriv('aes-256-gcm', fieldKey(), envelope.iv)
    decipher.setAAD(additionalData(binding))
    decipher.setAuthTag(envelope.tag)
    const plaintext = Buffer.concat([decipher.update(envelope.ciphertext), decipher.final()])
    return { kind: 'value', value: plaintext.toString('utf8') }
  } catch {
    // GCM refuses a tampered or rebound envelope by throwing;
    // the reason is returned and the read fails on it, naming the field.
    return { kind: 'failed', reason: 'tag' }
  }
}

/**
 * Read a stored write-only value as its plaintext.
 *
 * - `NULL`, `''` and anything not a string are returned as they are.
 * - A value shaped like an envelope is decrypted, whatever the field declares
 * ([internal ref] D5): a configuration rolled back without `encrypted` never hands
 *   ciphertext on. A wrong key, a failed tag or an altered part is a failure,
 *   never an empty value.
 * - Any other string is legacy plain text: returned under `migrating` or no
 *   flag, a failure under `encrypted: true`.
 */
export const readStoredWriteOnlyValue = (
  stored: unknown,
  column: WriteOnlyColumnStorage
): StoredValueReading => {
  if (typeof stored !== 'string' || stored === '') return { kind: 'value', value: stored }
  const envelope = parseEnvelope(stored)
  if (envelope === 'malformed') return { kind: 'failed', reason: 'tag' }
  if (envelope !== undefined) return openEnvelope(envelope, column)
  return column.encrypted === true
    ? { kind: 'failed', reason: 'plaintext' }
    : { kind: 'value', value: stored }
}

/**
 * {@link readStoredWriteOnlyValue} as a READER of the app takes it: on a field
 * that does not declare `encrypted`, a value shaped like an envelope that does
 * not open is the text a person wrote, and is returned as stored.
 *
 * Without the flag nothing seals a value on its way in, so such a field holds
 * whatever its writers typed, and a typed `sovenc:v1:…` lookalike must not fail
 * every system run that reads the record (or the whole list it sits in). A
 * well-formed envelope this instance wrote, under its key and for this field,
 * still decrypts ([internal ref] D5: a configuration rolled back without the flag). A
 * field declaring `encrypted` keeps every failure: its writer seals every value,
 * so a stored value that does not open there is an altered one. The migration
 * pass reads with the strict reading, so it still stops on such a value.
 */
const readForApp = (stored: unknown, column: WriteOnlyColumnStorage): StoredValueReading => {
  const reading = readStoredWriteOnlyValue(stored, column)
  return reading.kind === 'failed' && column.encrypted === undefined
    ? { kind: 'value', value: stored }
    : reading
}

/**
 * The value a write stores for one column: an envelope for a non-empty value
 * of a column declaring `encrypted`, the value unchanged otherwise.
 *
 * A value that is neither text nor a number or boolean (a translatable field's
 * language map, an object, an array) is refused rather than stored: it has no
 * single plaintext to encrypt, and storing it as it came would put plaintext in
 * an encrypted column.
 */
export const sealWrittenValue = (
  value: unknown,
  column: WriteOnlyColumnStorage | undefined
): unknown => {
  if (column?.encrypted === undefined || value === null || value === undefined || value === '') {
    return value
  }
  if (typeof value === 'object') {
    throw new TypeError('An encrypted field takes a text value; this write carried a structure')
  }
  return encryptFieldValue(String(value), column)
}

/**
 * Whether a write of `given` to an encrypted column would store the plaintext
 * it already holds. Compared on PLAINTEXT ([internal ref] D6), since two envelopes of
 * one value never match: a rewrite of an unchanged secret then writes nothing
 * and records no change. A stored value that cannot be read is never "the same".
 */
export const holdsSamePlaintext = (
  stored: unknown,
  given: unknown,
  column: WriteOnlyColumnStorage
): boolean => {
  if (typeof given !== 'string' || given === '') return false
  const reading = readStoredWriteOnlyValue(stored, column)
  return reading.kind === 'value' && reading.value === given
}

/**
 * `fields` without the encrypted columns whose value it rewrites unchanged.
 *
 * Without this a client saving a record with the secret it was given would
 * rewrite the column and record a change nobody made. Such a column is left as
 * stored ([internal ref] D6), and an update writing nothing else writes no row at all.
 */
export const withoutUnchangedEncrypted = (
  fields: Readonly<Record<string, unknown>>,
  before: Readonly<Record<string, unknown>> | undefined,
  encrypted: EncryptedColumns
): Readonly<Record<string, unknown>> => {
  if (before === undefined || encrypted.size === 0) return fields
  return Object.fromEntries(
    Object.entries(fields).filter(([name, value]) => {
      const column = encrypted.get(name)
      return column === undefined || !holdsSamePlaintext(before[name], value, column)
    })
  )
}

/** The first stored value of `rows` that cannot be read, or the rows with every value read. */
export type PlaintextRows =
  | { readonly kind: 'rows'; readonly rows: readonly Readonly<Record<string, unknown>>[] }
  | { readonly kind: 'failed'; readonly field: string; readonly reason: FieldDecryptionReason }

/**
 * `rows` with every value of `columns` read as its plaintext
 * ({@link readForApp}), or the first field that could not be.
 * A column a row does not carry is left absent.
 */
export const plaintextRows = (
  rows: readonly Readonly<Record<string, unknown>>[],
  columns: EncryptedColumns
): PlaintextRows => {
  if (columns.size === 0) return { kind: 'rows', rows }
  const read = rows.map((row) =>
    [...columns].reduce<
      | { readonly row: Readonly<Record<string, unknown>> }
      | { readonly field: string; readonly reason: FieldDecryptionReason }
    >(
      (acc, [name, column]) => {
        if (!('row' in acc) || !Object.hasOwn(acc.row, name)) return acc
        const reading = readForApp(acc.row[name], column)
        return reading.kind === 'failed'
          ? { field: name, reason: reading.reason }
          : { row: { ...acc.row, [name]: reading.value } }
      },
      { row }
    )
  )
  const failed = read.find((entry) => !('row' in entry))
  if (failed !== undefined && !('row' in failed)) {
    return { kind: 'failed', field: failed.field, reason: failed.reason }
  }
  return { kind: 'rows', rows: read.flatMap((entry) => ('row' in entry ? [entry.row] : [])) }
}
