# Crypto & Digest Actions

> Two small families solving two unrelated problems: proving a payload was not tampered with, and who made it, and turning a flood of events into one message a human will read.

## Crypto: hashing, HMAC and signatures

`hash` and `hmac` compute digests, to verify an inbound webhook or sign an outbound one. `sign` and `verify` make and check Ed25519 signatures.

```yaml
# Requires env: [{ key: SIGNING_SECRET }] at the top of the app
- name: signPayload
  type: crypto
  operator: hmac
  props:
    input: '{{trigger.data.body}}'
    secret: $env.SIGNING_SECRET
    algorithm: sha256
    encoding: hex
```

`algorithm` is required. `encoding` is `hex` by default, or `base64`. Keep the secret in `$env`, never inline: the config reaches a git remote.

<!-- sovrium:options CryptoActionSchema -->

:::details When `hmac` refuses an algorithm

`hmac` takes `sha256` and `sha512` only. `hash` also takes `md5`, for a system that demands it.

:::

### Signatures: `sign` and `verify`

Use a signature when many systems must trust what one publishes: the signer keeps the private key, and verifiers hold only the public one.

```yaml
# Requires env: [{ key: RELEASE_SIGNING_KEY }] at the top of the app
- name: signManifest
  type: crypto
  operator: sign
  props:
    data: '{{trigger.data.manifest}}'
    privateKey: $env.RELEASE_SIGNING_KEY
    algorithm: ed25519
    keyId: release-2026
```

`sign` answers `{ signature, keyId }`: a standard base64 Ed25519 signature over the UTF-8 bytes of `data`.

```yaml
- name: checkManifest
  type: crypto
  operator: verify
  props:
    data: '{{trigger.data.manifest}}'
    signature: '{{trigger.data.signature}}'
    keyId: release-2026
    algorithm: ed25519
```

`verify` takes `publicKey` or a `keyId` from `SOVRIUM_BUNDLE_PUBLIC_KEYS` (`<id>:<base64>[,…]`), and answers `{ valid }`. Branch on `valid`: a bad signature does not fail the step.

:::details When signing or verifying is refused

- `privateKey` must be `$env.NAME`; an inline key is refused at load. It holds the 32-byte seed in base64 or a PKCS#8 PEM block.
- `verify` needs exactly one of `publicKey` (32 bytes in base64, or SPKI PEM) and `keyId`.
- An unreadable public key or an unknown `keyId` fails the step.

:::

## Digest: batch and release

`digest/collect` adds items to a named bucket across many runs, and `digest/release` drains them as one batch. Collect in the automation the event triggers; release in one on a schedule.

```yaml
- name: queueDigest
  type: digest
  operator: collect
  props:
    digestKey: daily-summary
    item: '{{trigger.data.record}}'
    deduplicateBy: id
```

```yaml
- name: drain
  type: digest
  operator: release
  props:
    digestKey: daily-summary
    sort: { field: created_at, direction: desc }
    limit: 50
```

Releasing drains the bucket, so a missed schedule accumulates events rather than losing them.

<!-- sovrium:options DigestActionSchema -->

:::details When a digest step fails

- The property is `digestKey`. A step written with `bucket:` fails at run time asking for it.
- `sort.field` names a key of the items. A key starting with `$` is refused, naming the key to write instead: `$.priority` becomes `priority`.

:::
