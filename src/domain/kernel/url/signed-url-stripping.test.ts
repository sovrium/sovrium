/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stripSigningFromUrl } from './signed-url-stripping'

/** A 64-hex SigV4 signature, the shape a bucket hands out. */
const SIGV4 = '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7'

/** The full query of an S3 SigV4 presigned GET, temporary credentials included. */
const S3_SIGV4_QUERY = [
  'X-Amz-Algorithm=AWS4-HMAC-SHA256',
  'X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20261025%2Feu-west-3%2Fs3%2Faws4_request',
  'X-Amz-Date=20261025T090000Z',
  'X-Amz-Expires=900',
  'X-Amz-SignedHeaders=host',
  'X-Amz-Security-Token=IQoJb3JpZ2luX2VjEEXAMPLE',
  `X-Amz-Signature=${SIGV4}`,
].join('&')

/** The full query of a Google Cloud Storage V4 signed URL. */
const GCS_V4_QUERY = [
  'X-Goog-Algorithm=GOOG4-RSA-SHA256',
  'X-Goog-Credential=starters%40acme.iam.gserviceaccount.com%2F20261025%2Fauto%2Fstorage%2Fgoog4_request',
  'X-Goog-Date=20261025T090000Z',
  'X-Goog-Expires=900',
  'X-Goog-SignedHeaders=host',
  `X-Goog-Signature=${SIGV4}`,
].join('&')

/** The full query of an Azure Blob service SAS. */
const AZURE_SAS_QUERY = [
  'sv=2022-11-02',
  'ss=b',
  'srt=o',
  'sp=r',
  'se=2026-10-26T09:00:00Z',
  'st=2026-10-25T09:00:00Z',
  'spr=https',
  'skoid=4c1e2f8a-0b7d-4e55-9a31-6d2f0c9b8e71',
  'sktid=9f3a6b2c-1d4e-4f80-b2a7-3e5c8d1f0a64',
  'sig=not-a-real-signature',
].join('&')

interface Case {
  readonly name: string
  readonly input: string
  readonly url: string
  readonly signed: boolean
}

/**
 * Each row is one URL a user can actually paste, and what may be written down.
 *
 * The `signed: false` rows are the controls: without them every row above
 * passes on a function that drops the whole query string.
 */
const CASES: readonly Case[] = [
  // ── Signed links from the three object stores ─────────────────────────
  {
    name: 'an S3 SigV4 presigned GET loses every X-Amz-* parameter',
    input: `https://starters.s3.eu-west-3.amazonaws.com/crm/starter.yaml?${S3_SIGV4_QUERY}`,
    url: 'https://starters.s3.eu-west-3.amazonaws.com/crm/starter.yaml',
    signed: true,
  },
  {
    name: 'an S3 presigned GET keeps the non-signing parameters it carries, in order',
    input: `https://starters.s3.amazonaws.com/crm/starter.yaml?versionId=3HL4kqtJlcpXroDTDmJ.rmSpXd3dIbrHY&${S3_SIGV4_QUERY}&response-content-disposition=attachment%3B%20filename%3Dstarter.yaml`,
    url: 'https://starters.s3.amazonaws.com/crm/starter.yaml?versionId=3HL4kqtJlcpXroDTDmJ.rmSpXd3dIbrHY&response-content-disposition=attachment%3B%20filename%3Dstarter.yaml',
    signed: true,
  },
  {
    name: 'an S3 SigV2 presigned GET loses its access key id, expiry and signature',
    input:
      'https://starters.s3.amazonaws.com/crm/starter.yaml?AWSAccessKeyId=AKIAIOSFODNN7EXAMPLE&Expires=1793000000&Signature=vjbyPxybdZaNmGa%2ByT272YEAiv4%3D',
    url: 'https://starters.s3.amazonaws.com/crm/starter.yaml',
    signed: true,
  },
  {
    name: 'a Google Cloud Storage V4 signed URL loses every X-Goog-* parameter',
    input: `https://storage.googleapis.com/acme-starters/crm/starter.yaml?${GCS_V4_QUERY}`,
    url: 'https://storage.googleapis.com/acme-starters/crm/starter.yaml',
    signed: true,
  },
  {
    name: 'a Google Cloud Storage V2 signed URL loses its access id, expiry and signature',
    input:
      'https://storage.googleapis.com/acme-starters/starter.json?GoogleAccessId=starters%40acme.iam.gserviceaccount.com&Expires=1793000000&Signature=BsqvXbNF%2Bx2Q%3D',
    url: 'https://storage.googleapis.com/acme-starters/starter.json',
    signed: true,
  },
  {
    name: 'an Azure Blob SAS loses every SAS field once its sig is present',
    input: `https://acmestarters.blob.core.windows.net/starters/crm/starter.yaml?${AZURE_SAS_QUERY}`,
    url: 'https://acmestarters.blob.core.windows.net/starters/crm/starter.yaml',
    signed: true,
  },
  {
    name: 'an Azure SAS keeps the parameters that are not SAS fields',
    input:
      'https://acmestarters.blob.core.windows.net/starters?restype=container&comp=list&sv=2022-11-02&sr=c&sp=rl&se=2026-10-26T09:00:00Z&sig=not-a-real-signature',
    url: 'https://acmestarters.blob.core.windows.net/starters?restype=container&comp=list',
    signed: true,
  },
  {
    name: 'a CloudFront canned-policy URL loses its expiry, signature and key pair id',
    input:
      'https://d111111abcdef8.cloudfront.net/starters/crm.yaml?Expires=1793000000&Signature=nitfHRCrtziwO2HwPfWw~yYDhUF5EwRunQA-j19DzZr&Key-Pair-Id=K2JCJMDEHXQW5F',
    url: 'https://d111111abcdef8.cloudfront.net/starters/crm.yaml',
    signed: true,
  },
  {
    name: 'a CloudFront custom-policy URL loses its policy beside the key pair id',
    input:
      'https://d111111abcdef8.cloudfront.net/starters/crm.yaml?Policy=eyJTdGF0ZW1lbnQiOltdfQ__&Signature=nitfHRCrtziwO2HwPfWw&Key-Pair-Id=K2JCJMDEHXQW5F',
    url: 'https://d111111abcdef8.cloudfront.net/starters/crm.yaml',
    signed: true,
  },

  // ── Generic bearer parameters ─────────────────────────────────────────
  {
    name: 'a per-lead token is removed and the parameters around it stay in order',
    input: 'https://starters.example.com/crm.yaml?ref=main&token=lead_8f2c1e9a7b&lang=fr',
    url: 'https://starters.example.com/crm.yaml?ref=main&lang=fr',
    signed: true,
  },
  {
    name: 'an OAuth access_token is removed',
    input: 'https://api.example.com/v1/starters/7f3a/raw?access_token=ya29.a0AfH6SMBexample',
    url: 'https://api.example.com/v1/starters/7f3a/raw',
    signed: true,
  },
  {
    name: 'apikey, api_key and auth are removed',
    input: 'https://api.example.com/starter.yaml?apikey=k1&format=raw&api_key=k2&auth=Basic%20Zm9v',
    url: 'https://api.example.com/starter.yaml?format=raw',
    signed: true,
  },
  {
    name: 'a Google API key carried as key is removed',
    input:
      'https://www.googleapis.com/drive/v3/files/1A2b3C/export?mimeType=text%2Fplain&key=AIzaSyD-EXAMPLE',
    url: 'https://www.googleapis.com/drive/v3/files/1A2b3C/export?mimeType=text%2Fplain',
    signed: true,
  },
  {
    name: 'a lone signature, sig or expires is removed',
    input: 'https://cdn.example.com/starter.yaml?v=4&signature=abc&sig=def&expires=1793000000',
    url: 'https://cdn.example.com/starter.yaml?v=4',
    signed: true,
  },
  {
    name: 'names are matched in any letter case',
    input: `https://starters.example.com/crm.yaml?TOKEN=a&Access_Token=b&x-amz-signature=${SIGV4}&X-GOOG-DATE=20261025T090000Z`,
    url: 'https://starters.example.com/crm.yaml',
    signed: true,
  },
  {
    name: 'a percent-encoded name is matched after decoding',
    input: `https://starters.example.com/crm.yaml?ref=main&X%2DAmz%2DSignature=${SIGV4}`,
    url: 'https://starters.example.com/crm.yaml?ref=main',
    signed: true,
  },
  {
    name: 'every occurrence of a repeated parameter is removed',
    input: 'https://starters.example.com/crm.yaml?token=a&ref=main&token=b',
    url: 'https://starters.example.com/crm.yaml?ref=main',
    signed: true,
  },
  {
    name: 'a valueless signing parameter is removed and a valueless ordinary one kept',
    input: 'https://starters.example.com/crm.yaml?download&token',
    url: 'https://starters.example.com/crm.yaml?download',
    signed: true,
  },

  // ── Userinfo and fragment ─────────────────────────────────────────────
  {
    name: 'userinfo is removed and counts as signed',
    input: 'https://alice:s3cret@starters.example.com/crm.yaml?ref=main',
    url: 'https://starters.example.com/crm.yaml?ref=main',
    signed: true,
  },
  {
    name: 'the fragment is removed beside a signature',
    input: 'https://starters.example.com/crm.yaml?token=lead_8f2c#pages',
    url: 'https://starters.example.com/crm.yaml',
    signed: true,
  },
  {
    name: 'the fragment alone is removed and does not count as signed',
    input: 'https://starters.example.com/crm.yaml?ref=main#pages',
    url: 'https://starters.example.com/crm.yaml?ref=main',
    signed: false,
  },

  // ── Controls: nothing to remove ───────────────────────────────────────
  {
    name: 'a plain ?ref=main is kept as written',
    input: 'https://starters.example.com/crm.yaml?ref=main',
    url: 'https://starters.example.com/crm.yaml?ref=main',
    signed: false,
  },
  {
    name: 'a URL with no query is returned unchanged',
    input: 'https://raw.githubusercontent.com/acme/starters/main/crm.yaml',
    url: 'https://raw.githubusercontent.com/acme/starters/main/crm.yaml',
    signed: false,
  },
  {
    name: 'a name that only CONTAINS a signing word is kept',
    input: 'https://starters.example.com/crm.yaml?tokenizer=bpe&keyword=crm&monkey=1&signatures=2',
    url: 'https://starters.example.com/crm.yaml?tokenizer=bpe&keyword=crm&monkey=1&signatures=2',
    signed: false,
  },
  {
    name: 'a lone sv is not an Azure SAS and is kept',
    input: 'https://starters.example.com/crm.yaml?sv=2&sp=r&se=1',
    url: 'https://starters.example.com/crm.yaml?sv=2&sp=r&se=1',
    signed: false,
  },
  {
    name: 'a lone policy is not a CloudFront policy and is kept',
    input: 'https://starters.example.com/crm.yaml?policy=strict',
    url: 'https://starters.example.com/crm.yaml?policy=strict',
    signed: false,
  },
  {
    name: 'kept values are not re-encoded',
    input: 'https://starters.example.com/raw?path=crm%2Fstarter.yaml&q=a+b&x=%7E',
    url: 'https://starters.example.com/raw?path=crm%2Fstarter.yaml&q=a+b&x=%7E',
    signed: false,
  },

  // ── Fail closed ───────────────────────────────────────────────────────
  {
    name: 'an input that does not parse drops its query and counts as signed',
    input: 'starters.example.com/crm.yaml?token=lead_8f2c',
    url: 'starters.example.com/crm.yaml',
    signed: true,
  },
  {
    name: 'an input that does not parse and carries no query is returned unchanged',
    input: 'starters.example.com/crm.yaml',
    url: 'starters.example.com/crm.yaml',
    signed: false,
  },
]

describe('stripSigningFromUrl', () => {
  for (const testCase of CASES) {
    test(testCase.name, () => {
      expect(stripSigningFromUrl(testCase.input)).toEqual({
        url: testCase.url,
        signed: testCase.signed,
      })
    })
  }

  test('a URL with nothing to remove comes back as the same string, not a re-serialised copy', () => {
    // `new URL(u).href` would add the trailing slash this input lacks.
    const input = 'https://starters.example.com?ref=main'
    expect(stripSigningFromUrl(input).url).toBe(input)
  })
})
