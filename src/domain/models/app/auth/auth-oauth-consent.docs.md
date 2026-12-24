# OAuth Consent Screen

> What a user sees when an app or AI client asks to connect to their account, the read-only or read-and-change choice, and how to reword the screen.

Use when the person asks: "what does the user see when Claude connects?", "can Claude only read my data?", "translate the consent screen".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: fr
  supported: [{ code: fr, locale: fr-FR, label: Français }]
  translations:
    fr:
      sovrium.oauthConsent.title: Autoriser l’accès
```

The screen speaks the app's default language, English or French built in. Reword it under `sovrium.oauthConsent.<key>` in `languages.translations`.

## What the screen shows

- It leads with the client's registered redirect address, where the browser goes on **Allow**. The client's own name follows, quoted and escaped.
- No client reads as verified: one known by its metadata document reads **Identified by** the host serving that document, and a registered client reads **Unverified**.
- It names the signed-in account and its role.
- When the server serves its AI tools (`MCP_ENABLED=true`, on the default `streamable-http` transport), it lists the tables the account can use and the manual automations it may start, and asks whether the client may read only or read and change, starting on **Read only**.
- A client whose every redirect is on this computer gets a warning: any program on the device can claim to be it. A scope the screen cannot describe shows by its raw name.
- Under the buttons, a link leads to the connected apps page.

## Constraints on the access choice

- A read-only client sees and calls only the tools that change nothing, as a read-only API key does.
- An account that may change nothing through the AI tools is not asked. The client only reads, and stays read only if the account later gets more rights.
- An Allow with no choice, or an unknown value, connects read only. Connections made before this choice existed read and change.
- A client that asks again finds the screen on its current access, with a line saying so.
- **Allow** returns to the redirect address with a code and the client's `state`. **Deny** returns `error=access_denied` and the same `state`.

## Prove it live

Connect Claude to `<your address>/mcp`: the screen names your account and role, and **Read only** is selected.
