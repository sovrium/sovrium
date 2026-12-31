# Signing Keys

> The four variables behind a signing flow (the organisation's seal, the timestamp authority that anchors the evidence, and the secret one-time codes come from) and how to install the seal.

Use when the person asks: "seal our signed contracts with our company certificate", "I have a .p12 file from our certificate provider", "the PDF reader says the signature is untrusted", "use a test seal on staging".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. A [signing flow](/en/docs/signing-flows) runs with none of them set, unless it verifies signers by code.

## Config

```bash
SIGNATURE_SEAL_KEY="$(cat seal-key.pem)"
SIGNATURE_SEAL_CERT_CHAIN="$(cat seal-chain.pem)"
SIGNATURE_TSA_URL=https://timestamp.example.com
SIGNATURE_OTP_SECRET=<output of: sovrium secret generate signatures>
```

## Variables

- `SIGNATURE_SEAL_KEY` (unset): private key of the organisation seal, PEM: RSA of 2048 bits or more, or ECDSA on P-256 or P-384.
- `SIGNATURE_SEAL_CERT_CHAIN` (unset): the seal certificate, then each certificate that issued it, PEM. Set with the key, or not at all.
- `SIGNATURE_TSA_URL` (unset): an RFC 3161 timestamp authority, `http` or `https`. A redirect is refused.
- `SIGNATURE_OTP_SECRET` (unset): the secret one-time codes are derived from, at least 32 characters. Required as soon as one flow declares `verify`.
- All four are read at start, so restart to change one; staging can use a test seal and production the real one. An invalid value stops the start, naming the variable but never its value.
- The timestamp authority and the code secret: **Signing Timestamps and Codes**.

## The seal

- The seal belongs to the organisation, not to a signer. It shows the signed document and the proof file left this server unchanged; the evidence file says who signed and how.
- With both seal variables set, each file carries a PAdES signature and the request's status answers `sealed: true`. Without them, documents carry no seal, and the proof file says so.
- Put the seal certificate first in the chain, then its issuers, each in its own `-----BEGIN CERTIFICATE-----` block.
- A seal delivered as a PKCS#12 file (`.p12` or `.pfx`) converts with `openssl`, which asks for its password: `openssl pkcs12 -in seal.p12 -nocerts -nodes -out seal-key.pem`, then `openssl pkcs12 -in seal.p12 -nokeys -out seal-chain.pem`.
- The key is written without a passphrase. Keep `seal-key.pem` readable by the server's user only, and delete it once its content is in the environment.
- A self-signed certificate, or one from your internal authority, still detects any change, but PDF readers mark it as untrusted. Only a certificate from an authority the reader trusts avoids that.

## Constraints refused at start

- The key or the chain is set without the other.
- An RSA key under 2048 bits, an RSA-PSS key, an encrypted key, or a curve other than P-256 or P-384.
- The chain's first certificate is not the key's certificate.

## Prove it live

A completed request's status answers `sealed: true`; with the seal variables unset, its proof file says the documents carry no seal.
