# The Signing Page

> The page a signer opens from her link: what it can print about the request, and when it shows not found.

Use when the person asks: "design the page where people sign", "show the contract title on the signing page", "why does my signing link say not found?", "let the signer read the PDF before signing".

## Operation

No operation ships for this yet: edit the config below.

## Config

`surface.page` names your page with a `:token` segment; a `signature-pad` on it signs as the session's signer:

```yaml
pages:
  - name: contract_signing
    path: /sign/:token
    components:
      - { type: text, element: h1, content: 'Sign, $signing.signer.displayName' }
      - { type: text, content: $signing.statement }
```

| Reference                        | What it prints                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------- |
| `$signing.signer.displayName`    | The signer's name, as the request was sent to her                                 |
| `$signing.signer.status`         | `waiting`, `sent`, `signed` or `declined`                                         |
| `$signing.statement`             | The statement as frozen for her at send, in her language                          |
| `$signing.request.status`        | The request status: `sent`, `in-progress`, `sealing`, `completed` and so on       |
| `$signing.request.expiresAt`     | When unused links stop working                                                    |
| `$signing.document.url`          | The address of the frozen document, valid in this signing session only            |
| `$signing.document.hash`         | The fingerprint of the frozen document                                            |
| `$signing.document.pages`        | Its number of pages                                                               |
| `$signing.verification.required` | The channels the flow verifies                                                    |
| `$signing.verification.verified` | The channels already verified in this session                                     |
| `$signing.record.<field>`        | A field of the record, read as it stands now, only when `surface.fields` lists it |

## Constraints

- A link needs no account: it opens a signing session of at most thirty minutes and replaces the token in the address. The link works again until its signer signs or declines, or the request ends.
- A `signature-pad` or a form field bound to the flow signs as the session's signer. The session opens nothing else, not even the records API.
- Not found: an unknown, expired, used or withdrawn link, or the page reached without a session, by an administrator or at its plain path. The page names nothing of the request.
- Not found: twenty dead links from one network address within an hour make every link from that address show not found until the hour passes.
- A code request, signature or decline posted from another site answers `403`, on a local server too.
- A `$signing.record.<field>` not listed in `surface.fields` prints nothing.

## Prove it live

Open a signer's link: the page shows her name and statement and the address loses its token; open `/sign/anything` instead and it shows not found.
