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
- In an app serving organisations, it names the one the client will work in, or asks which when the person belongs to several, the one she works in selected first. A person of none has no **Allow** button.
- A client whose every redirect is on this computer gets a warning: any program on the device can claim to be it. A scope the screen cannot describe shows by its raw name.
- Under the buttons, a link leads to the connected apps page.

## Constraints on the access choice

- A read-only client sees and calls only the tools that change nothing, as a read-only API key does.
- An account that may change nothing through the AI tools is not asked. The client only reads, and stays read only if the account later gets more rights.
- An Allow with no choice, or an unknown value, connects read only. Connections made before this choice existed read and change.
- A consent holding a name the endpoint does not know answers `400` and sends no code.
- A client that asks again finds the screen on its current access, with a line saying so.
- **Allow** returns to the redirect address with a code and the client's `state`. **Deny** returns `error=access_denied` and the same `state`.

## Constraints on the organisation

- The tables, the automations and the access choice are those of the organisation selected, as its owner or its member, and follow the selection.
- A person of several is asked each time the client asks again.
- The client reads and changes one organisation only, whichever the person works in later and however often it refreshes its token. For another one, connect it again and choose that one.
- A consent naming an organisation she does not belong to answers `404` and sends no code; one naming none while she belongs to several answers `400`.
- When she leaves the organisation or is removed, the client's token answers `401` and a refresh answers `invalid_grant`. Her connections to other organisations go on.
- Clients connected before the app served organisations must be connected again.

## Prove it live

Connect Claude to `<your address>/mcp`: the screen names your account and role, and **Read only** is selected.
