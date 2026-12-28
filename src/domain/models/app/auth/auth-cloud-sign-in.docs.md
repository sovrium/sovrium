# Sovrium Cloud Sign-in

> How an app hosted on Sovrium Cloud lets its owner sign in to the console with her Cloud account.

Use when the person asks: "sign in with my Sovrium Cloud account", "the console shows Sign in with Sovrium Cloud", "connect my Cloud account to my admin".

## Operation

No operation ships for this yet: the Cloud sets the environment below.

## Config

```bash
SOVRIUM_PLATFORM_SSO_ISSUER=https://cloud.example # the Cloud's issuer, an absolute https URL
SOVRIUM_PLATFORM_SSO_CLIENT_ID=… # the app's client id at the Cloud
SOVRIUM_PLATFORM_SSO_CLIENT_SECRET=… # the app's client secret
SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT=… # optional: the owner's Cloud user id, for the first admin
```

An app hosted on Sovrium Cloud receives these variables. With them, its console sign-in page offers **Sign in with Sovrium Cloud**. With `AUTH_ADMIN_EMAIL`, no password and an admin subject, an empty app creates its admin with no password, bound to that Cloud user.

## Constraints

- The first three variables go together. Setting only some refuses to boot, naming the missing ones.
- A password pair, when set, wins over the admin subject.
- A Cloud user signs in only to the account bound to her Cloud user id. Signing in never creates an account, and a matching email binds nothing.
- An admin with a password connects a Cloud account from her profile page. The Cloud must report the email as verified. With `auth.passkeys.requireForAdmin` on, she starts it from a session opened with her passkey.
- A Cloud user bound elsewhere cannot be connected. An account binds one Cloud user. Disconnecting is refused when it is the account's only way in.
- When the Cloud's ID token carries no address, the app reads it from the Cloud's user-info answer, only when that answer names the same Cloud user as the verified token.
- The app keeps none of the Cloud's tokens after sign-in, and starts while the Cloud is unreachable.

## Prove it live

Set only `SOVRIUM_PLATFORM_SSO_ISSUER`: the server refuses to boot, naming the two missing variables.
