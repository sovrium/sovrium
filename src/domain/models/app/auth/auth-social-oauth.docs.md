# Social & OAuth Providers

> Federated sign-in through an external identity provider: the nineteen accepted providers, where their credentials live, and what each says about the address it returns.

Use when the person asks: "sign in with Google", "log in with GitHub or Microsoft", "let staff use their work account", "no passwords to manage".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies:
    - { type: oauth, providers: [google, github, microsoft, slack, gitlab] }
```

```bash
GOOGLE_CLIENT_ID=your-client-id
GOOGLE_CLIENT_SECRET=your-client-secret
```

You store no password, and removing someone at the provider removes their way into the app. Each provider reads a client id and secret from the environment, named after the provider in capitals. The callback URL comes from `BASE_URL`: register it in each provider's console. Each button names its provider as the provider writes it: "Sign in with GitHub", "Sign in with X".

## Constraints

- `providers` takes only: `google`, `github`, `microsoft`, `slack`, `gitlab`, `apple`, `atlassian`, `discord`, `dropbox`, `facebook`, `figma`, `kakao`, `linkedin`, `notion`, `salesforce`, `spotify`, `twitch`, `twitter` (X), `zoom`. Any other name fails validation. Another OpenID Connect provider (Keycloak, Okta, WorkOS) goes under `auth.sso` (**Single Sign-On**).
- Never write a secret in the config: it is committed and reviewed.
- A provider whose id or secret is unset or blank is off: no button, and its routes answer `404`. The server logs one warning at start naming the variables to set. Validation does not read the environment, so check each pair on the deploy target.
- A provider error page after the redirect usually means `BASE_URL` does not match the callback you registered.
- A provider that returns no email address creates no account and opens no session.
- A design-system drawing of your pages (`sovrium design-system --format bundle --pages`) draws every listed provider's button, credentials or not.
- On a sign-in page an application's sign-in request opened, a provider sign-in continues that request (**OAuth Server**). Someone who cancels at the provider comes back to that page with the request still in it.

## Constraints on the returned address

- A sign-in joins an existing account with the same address, or counts as inside `allowedEmailDomains`, only when the provider marks the address as verified.
- Atlassian, Facebook, Figma, Notion, Spotify and Zoom never prove an address. Their accounts never join an existing one, and validation refuses them beside `allowedEmailDomains`, naming the provider.
- Apple gives the address only at the first sign-in, and may give a private relay address (`…@privaterelay.appleid.com`). Apple's client secret is a token you generate from your Apple key and renew at least every six months.
- X gives an address only when your X app asks for the email permission. Without it, nobody can sign in through X.

## Prove it live

Start the app without `GITHUB_CLIENT_SECRET`: the start log names the missing variables and the GitHub button is absent.

## Configuration

<!-- sovrium:options OAuthStrategySchema -->
