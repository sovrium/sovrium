# OAuth Connection Errors

> Where a user lands when connecting an app or AI client fails, what the client is told, and how to reword the error page.

Use when the person asks: "Claude says connecting failed, why?", "what does the user see when an app can't connect?", "translate the connection error page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: fr
  supported: [{ code: fr, locale: fr-FR, label: Français }]
  translations:
    fr:
      sovrium.oauthError.badRedirectTitle: Adresse de retour inconnue
```

The page speaks the app's default language and is reworded under `sovrium.oauthError.<key>`. `/api/auth/error` answers with it.

## Constraints

- Every failure on the way to the consent screen ends on a page of your app naming one reason and what to do: an unknown client, an unreadable metadata document, an unregistered redirect address, an altered or expired request, AI connections off, or an account with no access to share. That last page's **Back to** tells the client `access_denied`.
- Where the client and its redirect address are both registered, the client is told instead, with the OAuth error and its `state` (`invalid_target` when AI connections are off, as they are on the `stdio` transport). Otherwise nothing reaches the link's address.
- The page never shows text carried in the link.
- A sign-in that fails at a provider with no application behind it ends on the same page, saying only that signing in did not go through, with a link back to the sign-in page.
- A suspended account is told, after the right password only, to contact the administrator. A sign-in refused by an allowed-domain or network rule only says it failed.
- A network rule on the API also blocks hosted AI clients, which call from their own servers.

## Prove it live

Open `/api/auth/oauth2/authorize?client_id=unknown&response_type=code`: the page names an unknown client and says what to do.
