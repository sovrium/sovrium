# Crypto & Digest Actions

> Two small families: prove a payload was not tampered with and who made it, and turn a flood of events into one message a human will read.

Use when the person asks: "sign what we send to the partner's webhook", "check the release file really comes from us", "one email a day with all the new orders, not one per order".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: SIGNING_SECRET }, { key: RELEASE_SIGNING_KEY }]
automations:
  - name: publish-manifest
    trigger: { type: webhook, method: POST }
    actions:
      - name: signPayload
        type: crypto
        operator: hmac # or hash (adds md5)
        props:
          {
            input: '{{trigger.data.body}}',
            secret: $env.SIGNING_SECRET,
            algorithm: sha256,
            encoding: hex,
          }
      - name: signManifest
        type: crypto
        operator: sign
        props:
          {
            data: '{{trigger.data.body.manifest}}',
            privateKey: $env.RELEASE_SIGNING_KEY,
            algorithm: ed25519,
            keyId: release-2026,
          }
      - name: checkManifest
        type: crypto
        operator: verify
        props:
          {
            data: '{{trigger.data.body.manifest}}',
            signature: '{{signManifest.signature}}',
            keyId: release-2026,
            algorithm: ed25519,
          }
  - name: queue-order
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - {
          name: queueDigest,
          type: digest,
          operator: collect,
          props: { digestKey: daily-summary, item: '{{trigger.data.record}}', deduplicateBy: id },
        }
  - name: send-digest
    trigger: { type: cron, expression: 'every day at 18:00' }
    actions:
      - {
          name: drain,
          type: digest,
          operator: release,
          props:
            { digestKey: daily-summary, sort: { field: created_at, direction: desc }, limit: 50 },
        }
tables:
  - { name: orders, fields: [{ id: 1, name: reference, type: single-line-text }] }
```

<!-- sovrium:options CryptoActionSchema -->

<!-- sovrium:options DigestActionSchema -->

## Constraints on crypto

- `hash` and `hmac` compute digests, to verify an inbound webhook or sign an outbound one. `algorithm` is required; `encoding` is `hex` by default, or `base64`.
- `hmac` takes `sha256` and `sha512` only. `hash` also takes `md5`, for a system that demands it.
- Keep a secret in `$env`, never inline: the config reaches a git remote.
- `sign` and `verify` make and check Ed25519 signatures, for when many systems must trust what one publishes: the signer keeps the private key, verifiers hold only the public one.
- `sign` answers `{ signature, keyId }`: a standard base64 Ed25519 signature over the UTF-8 bytes of `data`.
- `privateKey` must be `$env.NAME`; an inline key is refused at load. It holds the 32-byte seed in base64 or a PKCS#8 PEM block.
- `verify` needs exactly one of `publicKey` (32 bytes in base64, or SPKI PEM) and `keyId`, read from `SOVRIUM_BUNDLE_PUBLIC_KEYS` (`<id>:<base64>[,…]`). It answers `{ valid }`: a bad signature does not fail the step, so branch on `valid`.
- An unreadable public key or an unknown `keyId` fails the step.

## Constraints on digests

- `digest/collect` adds items to a named bucket across many runs; `digest/release` drains them as one batch. Collect in the automation the event triggers; release in one on a schedule.
- Releasing drains the bucket, so a missed schedule accumulates events rather than losing them.
- The property is `digestKey`. A step written with `bucket:` fails at run time asking for it.
- `sort.field` names a key of the items. A key starting with `$` is refused, naming the key to write instead: `$.priority` becomes `priority`.

## Prove it live

Create three `orders` records, then `sovrium automations test send-digest --input run.json` with `{ "trigger": {} }`: the `drain` step's result holds the three records, newest first, and a second test returns none.
