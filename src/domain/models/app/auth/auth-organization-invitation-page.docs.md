# Organization Invitation Page

> What a person invited to an organisation reads, in the email and on the page its link opens, and how long the link works.

Use when the person asks: "what does the person I invite see?", "make the invitation link last a week", "the invitation page should look like our app", "write our own invitation email".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: { creation: staff }
  invitationTokenExpiry: 7d # default 72h
design:
  colorScheme: system # the page follows it, dark mode included
```

The owner invites an address (**Organization Members**). The email holds one link, to `/join-organization`.

## Constraints on what each reader sees

- No account: who invites, the organisation, her role, the last day, and a form for her name and a password. Accepting opens her account, with the app's `defaultRole`, and signs her in. In an app without `emailAndPassword`, the way to sign in replaces the form.
- Signed in with the address invited: the same facts and one button.
- An account, signed out: the same facts and a way to sign in, which leads back to the invitation.
- Signed in with another address: the organisation and the address invited, a way to sign out, and neither who invites nor the role.
- A link used, cancelled, past its date or unknown, or an organisation closed or full: one same page that names nobody and says to ask for a new one. An API key reads that page too, whoever holds it.
- A password the app refuses is explained under the field, and the invitation stays open.
- The inviter's address is never shown. When she has no name, or her name holds her address, the page and Sovrium's email name the organisation alone.

## Constraints on the page

- It wears the app's design: colours, fonts, name and dark mode. A logo is shown when its `src` is a path of this app, not an address of another site.
- It is written in the app's default language, like the email. The last day is given in `SOVRIUM_TIMEZONE`, UTC when unset.
- It is never cached nor indexed, and loads nothing from another site.
- Reword it under `sovrium.organizations.join.*` (**Organization Pages**).
- A page declared at `/join-organization` replaces it. It receives `invitation` and `token` in its address, and sends `{ "token", "password", "name" }` to `POST /api/organizations/invitations/<invitation>/accept`.

## Constraints on the email

- It names who invites, the organisation and the app, holds one button, and says how long the link works: in days from two on, else in hours or minutes.
- `auth.invitationTokenExpiry` sets that time, for these invitations and those to the app. Inviting the address again sends a new link with a new date, and the earlier link stops working.
- `auth.emailTemplates.invitation` replaces the email. It says how long the link works only if its own text does.
- Reword Sovrium's email under `sovrium.email.organizationInvitation.*`.

## Prove it live

Invite `lea@example.com`, then open the link signed out: the page names you, the organisation, her role and the last day.
