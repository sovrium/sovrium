# Basic Auth Connections

> A service that signs requests with a username and password, including an API that takes its key as the password, and the Twilio account that sends the engine's text messages.

Use when the person asks: "the API wants a username and password", "the key goes in the password with no username", "send the signing codes by text through Twilio".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: LEGACY_USER }, { key: LEGACY_PASS }]
connections:
  - name: legacy-api
    type: basic
    props: { username: $env.LEGACY_USER, password: $env.LEGACY_PASS }
    baseUrl: https://legacy.example.com
```

## Constraints

- For an API that takes its key as the password with no username, write `username: ''`; the pair is sent as `:<password>`.
- If both are empty, the step fails without calling the API.
- `provider: twilio` lets the engine send its own text messages, such as signing codes (`verify.sms.connection`): the username is the account id, the password the auth token. Those codes never appear in a run.

## Prove it live

A `http` step naming `legacy-api` sends an `Authorization: Basic …` header; the run's `steps.<name>.response.status` is `200`.

<!-- sovrium:options BasicConnectionSchema -->
