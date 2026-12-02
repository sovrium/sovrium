# Signing Keys

> The four variables behind a signing flow: the organisation's seal, the timestamp authority that anchors the evidence, and the secret one-time codes come from.

A [signing flow](/en/docs/signing-flows) runs with none of these set, unless it verifies signers by code. Each adds proof to what a request produces. They are environment variables, so staging can use a test seal and production the real one:

```bash
SIGNATURE_SEAL_KEY="$(cat seal-key.pem)"
SIGNATURE_SEAL_CERT_CHAIN="$(cat seal-chain.pem)"
SIGNATURE_TSA_URL=https://timestamp.example.com
SIGNATURE_OTP_SECRET=<output of: sovrium secret generate signatures>
```

| Variable                    | Default | Purpose                                                                                                            |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `SIGNATURE_SEAL_KEY`        | unset   | Private key of the organisation seal, PEM: RSA of 2048 bits or more, or ECDSA on P-256 or P-384                    |
| `SIGNATURE_SEAL_CERT_CHAIN` | unset   | The seal certificate, then each certificate that issued it, PEM. Set with the key, or not at all                   |
| `SIGNATURE_TSA_URL`         | unset   | An RFC 3161 timestamp authority, `http` or `https`. A redirect is refused                                          |
| `SIGNATURE_OTP_SECRET`      | unset   | The secret one-time codes are derived from, at least 32 characters. Required as soon as one flow declares `verify` |

All four are read at start, so restart to change one. An invalid value stops the start, naming the variable but never its value.

## The seal

The seal belongs to the organisation, not to a signer.

It shows the signed document and the proof file left this server unchanged; the evidence file says who signed and how. With both seal variables set, each file carries a PAdES signature and the request's status answers `sealed: true`. Without them, documents carry no seal, and the proof file says so.

Put the seal certificate first in the chain, then its issuers, each in its own `-----BEGIN CERTIFICATE-----` block. A seal delivered as a PKCS#12 file (`.p12` or `.pfx`) converts with `openssl`, which asks for its password:

```bash
openssl pkcs12 -in seal.p12 -nocerts -nodes -out seal-key.pem
openssl pkcs12 -in seal.p12 -nokeys -out seal-chain.pem
```

The key is written without a passphrase. Keep `seal-key.pem` readable by the server's user only, and delete it once its content is in the environment.

A self-signed certificate, or one from your internal authority, still detects any change, but PDF readers mark it as untrusted. Only a certificate from an authority the reader trusts avoids that.

:::details When the seal stops the start

- The key or the chain is set without the other.
- An RSA key under 2048 bits, an RSA-PSS key, an encrypted key, or a curve other than P-256 or P-384.
- The chain's first certificate is not the key's certificate.

:::

## The timestamp authority

With `SIGNATURE_TSA_URL` set, the end of a request's event chain is timestamped by that outside authority when the request completes, and each seal gets a timestamp of its own. The status answers `timestamped: true`. Without it, whoever runs the server could rewrite the whole chain.

:::details A request stuck in `sealing`

The authority did not answer, redirected, or returned a token that does not match. The server retries every minute and never completes a request without its timestamp. Signers are not held up. Check the address and the server's outbound access.

:::

## The one-time-code secret

A flow that declares `verify` emails or texts each signer a six-digit code before she signs. The codes come from `SIGNATURE_OTP_SECRET`, and only a keyed digest of each is stored. Generate the secret with `sovrium secret generate signatures`, which prints a `.env` line (append it with `>> .env`). Keep it out of the config and version control.

A config with a `verify` flow and no secret stops the start, naming the flow. Changing the secret makes codes already sent fail; signers ask for a new one.

## Checking an export elsewhere

`sovrium signature verify` checks an export's seal and timestamp offline. A certificate that leads to a root the verifier was not given is reported `untrusted`, with that root's name and fingerprint. To have it reported as passed, run the command with `SIGNATURE_SEAL_CERT_CHAIN` set to the seal chain followed by the timestamp authority's root. See [Verifying a Signing Export](/en/docs/signature-verify).

## What a deployment cannot prove

The seal shows the files left the server unchanged, and the timestamp that the chain existed at a given time. Neither shows who ran the server, and whoever controls it can rewrite evidence nothing outside anchors. A signing flow produces a simple electronic signature with an evidence file.
