# Connections

> Credentials for an external service, stored once and named on a step: OAuth2, API key, basic auth, bearer token, token exchange, file servers and SSH hosts.

Use when the person asks: "connect my app to our CRM", "where do I put the API key for this service?", "my automation should call GitHub as us".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env:
  - { key: GITHUB_TOKEN, description: GitHub personal access token }
connections:
  - name: github-api # kebab-case, unique in the app
    label: GitHub
    type: apiKey # decides the shape of props
    props: { key: $env.GITHUB_TOKEN, header: Authorization, prefix: Bearer }
    baseUrl: https://api.github.com # the only origin that receives the key
automations:
  - name: whoami
    trigger: { type: manual }
    actions:
      - {
          name: fetch,
          type: http,
          operator: get,
          props: { url: 'https://api.github.com/user', connection: github-api },
        }
```

A connection has a `name`, a `type`, an optional `label` and `description`. Put secrets in `$env.VAR`, never inline. Each `type` has its own page: **OAuth2 Connections**, **API Key and Bearer Connections**, **Basic Auth Connections**, **Token Exchange Connections**, **File Server and SSH Connections**. To call a service's endpoints by name, see **Connection Operations**.

## Constraints on a step that names one

- The step must call a host written in the config (literally, or read whole from `$env.VAR`), with templates only in the path or query, and the connection must declare `baseUrl`. `sovrium validate` and `sovrium start` refuse it otherwise, naming the step.
- At run time the credential goes only to the origin of `baseUrl` or one listed in `allowedOrigins`. Any other origin fails the step and nothing is sent. List the other hosts of an API spread over several, such as `https://sheets.googleapis.com` beside `https://www.googleapis.com`.
- A redirect to another origin is followed without the credential. A token request is never re-sent to another origin: the step fails, saying it was redirected.

## Constraints on a credential that is not set

- A connection whose credential reads an unset `$env.VAR` can be declared before it is switched on. Each run that needs it is recorded **skipped**, naming the connection and the variable: `Connection "Team chat" is not configured: CHAT_TOKEN is not set`. Nothing is sent, retried or alerted.
- This covers API key, basic, bearer, client-credentials and token-exchange connections. A credential that is set but refused by the service is a normal failure, retried and alerted.
- A connection holds someone else's credential to call their API. The keys your instance issues for others to call yours are a separate feature (**API Keys**).

## Prove it live

`sovrium automations test whoami --input run.json` (a file holding `{}`) prints `Test run <id>: completed`; the run's `steps.fetch.data` holds your GitHub login.
