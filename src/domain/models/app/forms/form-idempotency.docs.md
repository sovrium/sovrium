# Duplicate Submissions

> A submission sent twice is stored once: the idempotency key a form sends, and how a retry from your own client keeps it.

Use when the person asks: "people get two records when they double-click Send", "my integration retries and creates duplicates", "what does Idempotency-Replayed mean?".

## Operation

No operation ships for this yet: the form's own page and a `formRef` placement send the key for you. From your own client:

```bash
curl -X POST https://crm.example.com/api/forms/contact/submissions \
  -b cookies.txt -c cookies.txt \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 6f1c2a9e-3b7d-4e0a-9c41-2d5e8f7a1b30' \
  -d '{"name": "Margot Lefebvre", "email": "margot@atelier-lumen.example"}'
```

## Config

```yaml
forms:
  - id: 1
    name: contact
    title: Contact
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: email, inputType: email, required: true }]
```

## Constraints

- The key goes in the `Idempotency-Key` header or a `_idempotency` body field. Send a fresh key per submission and the same key per retry; a signed-out client keeps the cookie the first answer sets.
- No key, or one unseen or older than five minutes: processed as new.
- A key already answered with a success, same values: the first answer again with `Idempotency-Replayed: true`, nothing stored. Other values: `422` with `code: IDEMPOTENCY_MISMATCH`, nothing stored.
- A key that is not 16 to 128 letters, digits, `-` or `_`: `400`, nothing stored.
- Only a success holds a key: a submission refused for a missing field leaves it free for the corrected retry.
- A sending answered busy holds no key: the form keeps every answer, says in the page language how many seconds to wait (at most 60), and focuses Send.
- A key belongs to its caller (an account, or a signed-out browser): the same key from another one is different, even from one address. In an app serving customer organisations, so is the same key sent from another of hers. With `auth.passkeys.requireForAdmin` on, a session opened with a passkey holds its own keys. A signed-out retry dropping the `sovrium_visitor_key` cookie is new.
- Keys live in the running server's memory: a restart forgets them, each process keeps its own, and an answer over 64 KB is not kept.

## Prove it live

Run the curl twice: the second answer carries `Idempotency-Replayed: true` and only one submission exists.
