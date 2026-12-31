# Magic Link & Email OTP

> Sign someone in with a one-time link mailed to them: the form, who may get a link, and where it lands.

Use when the person asks: "no passwords, just send a login link", "sign in by email link", "a link to log in for my clients".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies:
    - { type: magicLink, allowSignUp: true } # newcomers may sign up by link
    - { type: emailAndPassword } # a way in if mail delivery breaks
pages:
  - name: sign-in
    path: /sign-in
    components:
      - type: form
        action:
          type: auth
          method: login
          strategy: magicLink
          onSuccess:
            {
              type: successPage,
              title: Check your inbox,
              message: We sent a sign-in link to $form.email.,
            }
        fields: [{ field: email, label: Your workshop email, placeholder: name@atelier.example }]
```

The user types their email, gets a one-time link, and is signed in by opening it. The form asks only for an email address; declare `email` in `fields` to word it yourself (`label`, `placeholder`, `description`). The mail uses your `magicLink` email template when you supply one. Codes typed instead of a link are on **Email Sign-in Codes**.

## Constraints

- It needs SMTP. Without it the app boots with email off, no mail leaves, and the form says so in place of your `onSuccess` words: "This app cannot send emails yet, so no link was sent. The person who runs it can help."
- A link lasts 15 minutes and works once. A link opened after 15 minutes is refused: it brings the reader back to the page she asked for it on, with her way back kept, and that page says the link has expired. Ask for a new link there.
- A link for an address with no account creates the account only while sign-up is open. The strategy's `allowSignUp` decides that for links alone and wins over `auth.allowSignUp`.
- The form gives the same answer, in the same time, whether or not the address has an account.
- After sending, the form shows your `onSuccess.toast.message` or a built-in sentence; a `successPage` replaces the form with a heading and a message. `$form.email` prints what the reader typed. A password-reset request form (`method: resetPassword`) takes the same success page.
- An opened link goes to the way back the sign-in page was opened with, then the form's `onSuccess.navigate`, then `auth.landingPath`, then `/`.
- A link asked for on a page an application's sign-in request opened continues that request (**OAuth Server**). The request is checked again when the link is opened: one altered on the way or past its lifetime is dropped, and the link lands as above. When the account owes its second step, the link stops at the sign-in page with the request kept, and checking the code there continues it.
- A link signs in whichever browser opens it. Tell your users to open only links they asked for. The database keeps only hashes of links, so a copy of it signs nobody in.

## Prove it live

Submit the form with a known address: the inbox gets one link, and opening it lands signed in on `auth.landingPath`.

## Configuration

<!-- sovrium:options MagicLinkStrategySchema -->
