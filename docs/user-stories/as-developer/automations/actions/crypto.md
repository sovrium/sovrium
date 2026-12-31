# Action Types: Crypto Actions

> **Feature Area**: Automations - Hashing and Signatures
> **Schema**: `src/domain/models/app/automations/actions/crypto/index.ts`

---

## US-AUTOMATIONS-ACTIONS-CRYPTO: Crypto Actions

**As a** developer,
**I want to** configure crypto actions (hash, hmac),
**so that** automations can generate hash digests (MD5, SHA-256, SHA-512) for integrity checks, deduplication keys, or data fingerprinting, and HMAC signatures for webhook verification, API authentication, or data integrity.

### Configuration

```yaml
automations:
  - name: sign-outbound-webhook
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      # Hash
      - name: hashPayload
        type: crypto
        operator: hash
        props:
          input: '{{json trigger.data}}'
          algorithm: sha256
          encoding: hex
      # HMAC
      - name: signWebhook
        type: crypto
        operator: hmac
        props:
          input: '{{json steps.preparePayload.result}}'
          secret: '$env.WEBHOOK_SECRET'
          algorithm: sha256
          encoding: hex
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                      | Status |
| ------------------------------------- | ------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-CRYPTO-HASH-001 | Crypto hash action generates a hash of the input using the specified algorithm | ✅     |
| APP-AUTOMATION-ACTION-CRYPTO-HMAC-001 | Crypto hmac action generates an HMAC signature using secret and algorithm      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/crypto/hash.ts`
- **Schema**: `src/domain/models/app/automations/actions/crypto/hmac.ts`
