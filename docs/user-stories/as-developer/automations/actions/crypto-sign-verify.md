# Action Types: Crypto Signatures

> **Feature Area**: Automations - Hashing and Signatures
> **Schema**: `src/domain/models/app/automations/actions/crypto/index.ts`

---

## US-AUTOMATIONS-ACTIONS-CRYPTO-SIGN-VERIFY: Ed25519 Signatures

**As a** developer,
**I want to** sign data with a private key held in the environment and verify a signature against a public key,
**so that** one app can prove to another that it produced a payload — a release it publishes, a desired state it serves — without the two sharing a secret, which an HMAC would require.

`hmac` proves a payload to whoever holds the same secret, so whoever can verify can also forge. A signature splits the two: the signer keeps the private key, every verifier gets only the public one. That is the property a control plane needs when many machines must trust what it publishes and none of them may be able to publish in its name.

### Configuration

```yaml
env:
  - key: RELEASE_SIGNING_KEY
automations:
  - name: publish-release
    trigger:
      type: webhook
      method: POST
    actions:
      - name: signManifest
        type: crypto
        operator: sign
        props:
          data: '{{trigger.data.manifest}}'
          privateKey: $env.RELEASE_SIGNING_KEY
          algorithm: ed25519
          keyId: cloud-2026
      - name: checkManifest
        type: crypto
        operator: verify
        props:
          data: '{{trigger.data.manifest}}'
          signature: '{{steps.signManifest.signature}}'
          keyId: cloud-2026
          algorithm: ed25519
```

### Design Notes

**Standard Ed25519, nothing proprietary.** `sign` produces the 64-byte detached Ed25519 signature over the UTF-8 bytes of `data`, base64-encoded, so any Ed25519 implementation verifies it — and `verify` accepts a signature any of them made.

**The private key is only ever read from the environment.** `privateKey` must be written `$env.NAME`: the configuration is code, and code reaches a git remote. That is also what keeps the key out of the run history, where resolved environment values are masked. The value is the 32-byte seed in base64, or a PKCS#8 PEM block.

**A public key is given inline or named.** `verify` takes exactly one of `publicKey` (32 raw bytes in base64, or an SPKI PEM block) and `keyId`, looked up among the keys of `SOVRIUM_BUNDLE_PUBLIC_KEYS` (`<id>:<base64>[,…]`) — the same keyring a supervising host verifies bundles with.

**A bad signature is a verdict, not a fault.** A signature that does not verify — wrong key, altered data, not base64, not 64 bytes — answers `{ valid: false }` as a successful step, so the workflow branches on it. An unreadable public key or an unknown `keyId` fails the step: that is a configuration mistake.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                            | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-CRYPTO-SIGN-001   | sign makes a standard Ed25519 signature that an independent Ed25519 verifier accepts | ✅     |
| APP-AUTOMATION-ACTION-CRYPTO-SIGN-002   | a private key written inline in the config is refused when the config is read        | ✅     |
| APP-AUTOMATION-ACTION-CRYPTO-VERIFY-001 | verify accepts a signature made by sign, and answers false for altered data          | ✅     |
| APP-AUTOMATION-ACTION-CRYPTO-VERIFY-002 | verify finds the public key by keyId among SOVRIUM_BUNDLE_PUBLIC_KEYS                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/crypto/sign.ts`
- **Schema**: `src/domain/models/app/automations/actions/crypto/verify.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/crypto.ts`
- **Ed25519**: `src/domain/kernel/identity/ed25519.ts`
- **E2E Spec**: `specs/automations/actions/crypto-sign-verify.spec.ts`
