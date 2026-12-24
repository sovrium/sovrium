# Signing Timestamps and Codes

> Anchor a signing request's evidence with an outside timestamp authority, send signers a one-time code, and check an export elsewhere. What a deployment cannot prove.

Use when the person asks: "make the signatures legally stronger", "send signers a code before they sign", "a request is stuck in sealing", "check a signed export on another computer".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart. The seal and every variable: **Signing Keys**.

## Config

```bash
sovrium secret generate signatures >> .env   # appends SIGNATURE_OTP_SECRET
echo 'SIGNATURE_TSA_URL=https://timestamp.example.com' >> .env
```

## Constraints on the timestamp authority

- With `SIGNATURE_TSA_URL` set, the end of a request's event chain is timestamped by that outside authority when the request completes, and each seal gets a timestamp of its own. The status answers `timestamped: true`.
- Without it, whoever runs the server could rewrite the whole chain.
- A request stuck in `sealing`: the authority did not answer, redirected, or returned a token that does not match. The server retries every minute and never completes a request without its timestamp. Signers are not held up. Check the address and the server's outbound access.

## Constraints on one-time codes

- A flow that declares `verify` emails or texts each signer a six-digit code before she signs. The codes come from `SIGNATURE_OTP_SECRET`, and only a keyed digest of each is stored.
- Generate the secret with `sovrium secret generate signatures`, which prints a `.env` line. Keep it out of the config and version control.
- A config with a `verify` flow and no secret stops the start, naming the flow.
- Changing the secret makes codes already sent fail; signers ask for a new one.

## Checking an export elsewhere

`sovrium signature verify` checks an export's seal and timestamp offline. A certificate that leads to a root the verifier was not given is reported `untrusted`, with that root's name and fingerprint. To have it reported as passed, run the command with `SIGNATURE_SEAL_CERT_CHAIN` set to the seal chain followed by the timestamp authority's root. See [Verifying a Signing Export](/en/docs/signature-verify).

## What a deployment cannot prove

The seal shows the files left the server unchanged, and the timestamp that the chain existed at a given time. Neither shows who ran the server, and whoever controls it can rewrite evidence nothing outside anchors. A signing flow produces a simple electronic signature with an evidence file.

## Prove it live

`sovrium signature verify request-export.json` reports the seal and the timestamp as passed.
