/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sign-in messages a wallet signs, read line for line: an EIP-4361
 * ("Sign-In with Ethereum") message, and its Solana counterpart (Sign-In With
 * Solana), which has the same lines with `Solana account` in its header, a
 * base58 address and an optional `Chain ID` naming a cluster (`mainnet`,
 * `devnet`, `testnet`, `localnet`, with or without `solana:`).
 *
 * A reader answers `undefined` for anything that is not such a message: a
 * missing header or address, a line out of its place, a line written twice, a
 * time that is not an RFC 3339 instant, an Ethereum address not in its
 * EIP-55 checksum form, a Solana address that is not 32 bytes of base58. It
 * judges nothing about the message's meaning: whether it names this app, a
 * nonce it issued or a time that is still good is the caller's question.
 */

import { DateTime, Option } from 'effect'
import { decodeBase58 } from '../format/base58'

/** The two chains a sign-in message is read for. */
export type WalletChain = 'ethereum' | 'solana'

/** A sign-in message, read. Times are epoch milliseconds. */
export interface WalletSignInMessage {
  readonly chain: WalletChain
  /** The scheme written before the domain, when the message carries one. */
  readonly scheme?: string
  /** The authority the message is for: host and port. */
  readonly domain: string
  /** The address as written: EIP-55 checksum form for Ethereum, base58 for Solana. */
  readonly address: string
  readonly statement?: string
  readonly uri: string
  readonly version: string
  /** An Ethereum message's chain id. */
  readonly chainId?: number
  /** The cluster a Solana message names on its `Chain ID` line, without the `solana:` prefix. */
  readonly cluster?: SolanaCluster
  readonly nonce: string
  readonly issuedAt?: number
  readonly expirationTime?: number
  readonly notBefore?: number
  readonly requestId?: string
  readonly resources: readonly string[]
}

/** The Solana clusters a Sign-In With Solana message may name. */
export type SolanaCluster = 'mainnet' | 'devnet' | 'testnet' | 'localnet'

const SOLANA_CLUSTER = /^(?:solana:)?(mainnet|devnet|testnet|localnet)$/

/** The EIP-55 form of a lower-case hex address (without `0x`), `0x` included. */
export type ChecksumAddress = (lowerHex: string) => string

const HEADER =
  /^(?:([a-z][a-z0-9+.-]*):\/\/)?([^\s/?#]+) wants you to sign in with your (Ethereum|Solana) account:$/

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i

const NONCE = /^[A-Za-z0-9]{8,}$/

const ETHEREUM_ADDRESS = /^0x[0-9a-fA-F]{40}$/

/** The lines after the statement, in the only order the standards allow. */
const FIELD_ORDER = [
  'URI',
  'Version',
  'Chain ID',
  'Nonce',
  'Issued At',
  'Expiration Time',
  'Not Before',
  'Request ID',
] as const

type FieldName = (typeof FIELD_ORDER)[number]

/** Epoch milliseconds of an RFC 3339 instant, or `undefined`. */
const instantOf = (text: string): number | undefined =>
  RFC3339.test(text)
    ? Option.getOrUndefined(Option.map(DateTime.make(text), DateTime.toEpochMillis))
    : undefined

/** The `Name: value` lines from `URI:` on, each once and in order; `undefined` otherwise. */
const readFields = (
  lines: readonly string[]
):
  | { readonly fields: Readonly<Partial<Record<FieldName, string>>>; readonly rest: number }
  | undefined => {
  const step = (
    at: number,
    order: number,
    fields: Readonly<Partial<Record<FieldName, string>>>
  ): ReturnType<typeof readFields> => {
    const line = lines[at]
    if (line === undefined) return { fields, rest: at }
    const position = FIELD_ORDER.findIndex((name) => line.startsWith(`${name}: `))
    if (position < 0) return { fields, rest: at }
    // A line before one already read, or the same line twice, is out of its place.
    if (position < order) return undefined
    const name = FIELD_ORDER[position] as FieldName
    const value = line.slice(name.length + 2)
    if (value === '') return undefined
    return step(at + 1, position + 1, { ...fields, [name]: value })
  }
  return step(0, 0, {})
}

/** The `Resources:` list closing a message, or `undefined` for any other trailing line. */
const readResources = (lines: readonly string[]): readonly string[] | undefined => {
  if (lines.length === 0) return []
  if (lines[0] !== 'Resources:') return undefined
  const items = lines.slice(1)
  return items.every((item) => item.startsWith('- ') && item.length > 2)
    ? items.map((item) => item.slice(2))
    : undefined
}

/** The statement between the two blank lines, as a field; `undefined` for a wrong shape. */
const readStatement = (between: readonly string[]): { readonly statement?: string } | undefined => {
  if (between.length === 0 || (between.length === 1 && between[0] === '')) return {}
  const [statement, blank] = between
  return between.length === 2 && blank === '' && statement !== undefined && statement !== ''
    ? { statement }
    : undefined
}

/** The times a message names, each read; `undefined` when one is not an instant. */
const readTimes = (fields: Readonly<Partial<Record<FieldName, string>>>) => {
  const names = [
    ['issuedAt', 'Issued At'],
    ['expirationTime', 'Expiration Time'],
    ['notBefore', 'Not Before'],
  ] as const
  const read = names.map(([key, name]) => {
    const text = fields[name]
    return [key, text, text === undefined ? undefined : instantOf(text)] as const
  })
  if (read.some(([, text, instant]) => text !== undefined && instant === undefined)) {
    return undefined
  }
  return Object.fromEntries(
    read.filter(([, , instant]) => instant !== undefined).map(([key, , instant]) => [key, instant])
  ) as { readonly issuedAt?: number; readonly expirationTime?: number; readonly notBefore?: number }
}

/** The chain id, a whole number from 1 written in decimal, as a field; `undefined` when wrong. */
const readChainId = (
  text: string | undefined,
  chain: WalletChain
): { readonly chainId?: number; readonly cluster?: SolanaCluster } | undefined => {
  if (text === undefined) return chain === 'ethereum' ? undefined : {}
  if (chain === 'solana') {
    const cluster = SOLANA_CLUSTER.exec(text)?.[1] as SolanaCluster | undefined
    return cluster === undefined ? undefined : { cluster }
  }
  return /^[1-9]\d{0,15}$/.test(text) ? { chainId: Number(text) } : undefined
}

/** The header and the address lines; `undefined` when either is not the chain's. */
const readOpening = (
  lines: readonly string[],
  chain: WalletChain,
  addressHolds: (address: string) => boolean
): { readonly scheme?: string; readonly domain: string; readonly address: string } | undefined => {
  const header = HEADER.exec(lines[0] ?? '')
  if (header?.[3] !== (chain === 'ethereum' ? 'Ethereum' : 'Solana')) return undefined
  const address = lines[1] ?? ''
  if (!addressHolds(address) || lines[2] !== '') return undefined
  return {
    ...(header[1] === undefined ? {} : { scheme: header[1] }),
    domain: header[2] ?? '',
    address,
  }
}

/** The lines from `URI:` on, read; `undefined` when one is missing or out of its place. */
const readTail = (lines: readonly string[], chain: WalletChain) => {
  const read = readFields(lines)
  if (read === undefined) return undefined
  const { fields } = read
  const resources = readResources(lines.slice(read.rest))
  const times = readTimes(fields)
  const chainId = readChainId(fields['Chain ID'], chain)
  const { URI: uri, Version: version, Nonce: nonce } = fields
  if (uri === undefined || version !== '1' || nonce === undefined || !NONCE.test(nonce)) {
    return undefined
  }
  if (resources === undefined || times === undefined || chainId === undefined) return undefined
  return {
    uri,
    version,
    ...chainId,
    nonce,
    ...times,
    ...(fields['Request ID'] === undefined ? {} : { requestId: fields['Request ID'] }),
    resources,
  }
}

/** The message's lines read for `chain`, the address judged by `addressHolds`. */
const readMessage = (
  text: string,
  chain: WalletChain,
  addressHolds: (address: string) => boolean
): WalletSignInMessage | undefined => {
  if (text.includes('\r')) return undefined
  const lines = text.split('\n')
  const opening = readOpening(lines, chain, addressHolds)
  const uriAt = lines.findIndex((line, index) => index >= 3 && line.startsWith('URI: '))
  if (opening === undefined || uriAt < 0) return undefined
  const statement = readStatement(lines.slice(3, uriAt))
  const tail = readTail(lines.slice(uriAt), chain)
  if (statement === undefined || tail === undefined) return undefined
  return { chain, ...opening, ...statement, ...tail }
}

/**
 * An EIP-4361 message, read. `checksum` gives the EIP-55 form of an address,
 * which the message's address must be written in.
 */
export const parseEthereumSignInMessage = (
  text: string,
  checksum: ChecksumAddress
): WalletSignInMessage | undefined =>
  readMessage(
    text,
    'ethereum',
    (address) =>
      ETHEREUM_ADDRESS.test(address) && checksum(address.slice(2).toLowerCase()) === address
  )

/** A Sign-In With Solana message, read: its address is 32 bytes of base58. */
export const parseSolanaSignInMessage = (text: string): WalletSignInMessage | undefined =>
  readMessage(text, 'solana', (address) => decodeBase58(address)?.byteLength === 32)
