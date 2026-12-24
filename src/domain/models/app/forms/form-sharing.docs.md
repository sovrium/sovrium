# Sharing a Form

> A form's QR code and the card its shared link shows, with `meta`.

Use when the person asks: "print a QR code for the sign-up form", "the form link should show the workshop photo when shared", "a description under the link on WhatsApp".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 3
    name: spring-signup
    title: Spring Workshop
    meta:
      description: Book your seat for the April workshop.
      image: /images/workshop.png
      imageAlt: Two people at a pottery wheel
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: email, inputType: email, required: true }]
```

<!-- sovrium:options FormMetaSchema -->

## Constraints

- Every form draws a QR code at `/forms/{name}/qr.svg`, pointing at its `path` when it has one.
- Without `meta`, the card uses the form's title and description.
- A form page draws no consent banner: it runs no tracker.
- No QR code, or a card address that is not the one expected: set the environment variable `BASE_URL` to the address people reach. Without it, a server listening on every address draws no QR code.
- Refused: `meta.image` in AVIF, which social networks do not show. Use PNG, JPEG or WebP.
- A draft, or a form that needs a sign-in, a role or an email domain, answers its QR code with a `404` to anyone it would not admit.

## Prove it live

Open `/forms/spring-signup/qr.svg`: a phone scanning it opens the form.
