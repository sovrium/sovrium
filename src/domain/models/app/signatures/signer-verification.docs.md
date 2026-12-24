# Verifying the Signer

> Ask each signer for a one-time code by email or text message before she signs, and the limits on codes and tries.

Use when the person asks: "send a code before people sign", "verify the signer by SMS", "why was the signing code refused?", "she did not receive her code".

## Operation

No operation ships for this yet: edit the config below.

## Config

Add `verify` to a signing flow; every declared channel is required, and `SIGNATURE_OTP_SECRET` must be set:

```yaml
tables:
  - name: contracts
    fields:
      - { id: 1, name: employee_email, type: email }
      - { id: 2, name: draft_pdf, type: single-attachment }
      - { id: 3, name: employee_signature, type: signature }
      - { id: 4, name: signed_pdf, type: single-attachment }
      - { id: 5, name: proof_pdf, type: single-attachment }
pages:
  - {
      name: contract_signing,
      path: /sign/:token,
      components: [{ type: text, content: $signing.statement }],
    }
signatures:
  - name: employment_contract
    table: contracts
    document: { field: draft_pdf }
    statement: I accept this contract.
    surface: { page: contract_signing }
    signers: [{ name: employee, email: $record.employee_email, field: employee_signature }]
    output: { signedFile: signed_pdf, proofFile: proof_pdf }
    evidence: { keep: 6y, basis: legal-obligation }
    verify: { email: true } # or sms: { connection: <name> }
```

Without `verify`, holding the link is the only check. `verify.email` sends a one-time code to the frozen address; `verify.sms` texts one through the named connection.

The page asks for a code with `POST /api/signatures/challenge` and `{ "channel": "email" }`. The answer shows the address masked (`a•••@example.com`), the challenge id and its timing. The signature then carries the challenge id and the six-digit code. With both channels, the email code comes first.

## Constraints on codes

- A code is valid 10 minutes; after that, `CODE_EXPIRED`.
- Between two codes, 60 seconds; sooner, `RESEND_TOO_SOON`.
- Codes per signer and request: 3. Codes per network address: 10 an hour, across every request. Past either, `TOO_MANY_CODES_SENT`.
- Codes tried per signer: 5 per request, across every code she received. Past it, `TOO_MANY_CODE_ATTEMPTS`.
- With `verify.sms`, texts have their own budgets, with the same numbers.

## Constraints on refusals

- No code: `VERIFICATION_REQUIRED`. A wrong, reused or other request's code: `CODE_INVALID`, without saying how many tries remain.
- The fifth wrong code locks her verification for the request. Send the request again.
- With `verify.sms`, every signer needs a phone in international format at send, or the send is refused.
- `SMS_UNAVAILABLE` (`503`): the provider cannot take the message. Nothing is recorded, and she may ask again after a minute.
- Counts survive a restart. Only a keyed digest of each code is stored, never the code.

## Prove it live

On the signing page, ask for an email code twice within a minute: the second request answers `RESEND_TOO_SOON`; signing without a code answers `VERIFICATION_REQUIRED`.
