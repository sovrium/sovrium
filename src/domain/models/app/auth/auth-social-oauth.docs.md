# Social & OAuth Providers

> Federated sign-in through an external identity provider: the nineteen accepted providers, where their credentials live, what each says about the address it returns, and the callback URL you do not configure.

Let users sign in with an account they already have, such as Google or GitHub. You store no password, and removing someone at the provider removes their way into your app.

```yaml
auth:
  strategies:
    - type: oauth
      providers: [google, github, microsoft, slack, gitlab]
```

Each sign-in button names its provider as the provider writes it: "Sign in with GitHub", "Sign in with X".

On a sign-in page an application's sign-in request opened, a provider sign-in continues that request (see **OAuth Server**). Someone who cancels at the provider comes back to that page with the request still in it.

## Credentials

Each provider reads a client id and secret from the environment, named after the provider in capitals. Never write a secret in the config: it is committed and reviewed.

```bash
GOOGLE_CLIENT_ID=your-client-id
GOOGLE_CLIENT_SECRET=your-client-secret
GITHUB_CLIENT_ID=your-client-id
GITHUB_CLIENT_SECRET=your-client-secret
```

The callback URL comes from `BASE_URL`. Register it in each provider's console, and set `BASE_URL` to the public origin your users reach.

:::details When a provider's button is missing or the sign-in fails

- A provider whose id or secret is unset or blank is off: no button, and its routes answer `404`. The server logs one warning at start naming the variables to set. Validation does not read the environment, so check each pair on the deploy target.
- A provider error page after the redirect usually means `BASE_URL` does not match the callback you registered.
- A provider that returns no email address creates no account and opens no session.
- A design-system drawing of your pages (`sovrium design-system --format bundle --pages`) draws every listed provider's button, credentials or not.

:::

## Providers

`providers` takes names from this list only. Any other name fails validation. Another OpenID Connect provider (Keycloak, Okta, WorkOS) goes under `auth.sso`.

| Provider     | Usual case                    |
| ------------ | ----------------------------- |
| `google`     | Google Workspace              |
| `github`     | Developer authentication      |
| `microsoft`  | Enterprise directories        |
| `slack`      | Workspace communication       |
| `gitlab`     | Developer and CI integration  |
| `apple`      | Sign in with Apple            |
| `atlassian`  | Jira and Confluence teams     |
| `discord`    | Communities                   |
| `dropbox`    | File sharing                  |
| `facebook`   | Consumer audiences            |
| `figma`      | Design teams                  |
| `kakao`      | Korean consumer audiences     |
| `linkedin`   | Professional audiences        |
| `notion`     | Notion workspaces             |
| `salesforce` | Salesforce orgs               |
| `spotify`    | Music and podcast audiences   |
| `twitch`     | Streaming communities         |
| `twitter`    | X (formerly Twitter)          |
| `zoom`       | Meeting and webinar audiences |

:::details What each provider says about the email address

- A sign-in joins an existing account with the same address, or counts as inside `allowedEmailDomains`, only when the provider marks the address as verified.
- Atlassian, Facebook, Figma, Notion, Spotify and Zoom never prove an address. Their accounts never join an existing one, and validation refuses them beside `allowedEmailDomains`, naming the provider.
- Apple gives the address only at the first sign-in, and may give a private relay address (`…@privaterelay.appleid.com`). Apple's client secret is a token you generate from your Apple key and renew at least every six months.
- X gives an address only when your X app asks for the email permission. Without it, nobody can sign in through X.

:::

## Configuration

<!-- sovrium:options OAuthStrategySchema -->
