# Browser Agent Credentials

> Which host each secret a browser agent types belongs to, which fields take it, and how far the goal's own words can steer the agent.

Use when the person asks: "the agent signs in on a separate login site", "it says credential_refused", "can a webhook trick the agent into typing my password elsewhere".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: ID_EMAIL }, { key: ID_PASSWORD }]
automations:
  - name: fetch-invoices
    trigger: { type: manual }
    actions:
      - name: invoices
        type: browser
        operator: agent
        props:
          goal: 'Sign in and list the unpaid invoices'
          startUrl: 'https://app.example.com/'
          allowedHosts: [app.example.com, id.example.com] # the sign-in host itself, no wildcard
          credentials:
            email: { value: $env.ID_EMAIL, hosts: [id.example.com] }
            password: { value: $env.ID_PASSWORD, hosts: [id.example.com] }
```

## Constraints on hosts and fields

- A credential is always `$env.NAME` or `{{totp $env.NAME}}`, from any road.
- A credential written alone belongs to the host of `startUrl`. With a templated `startUrl` it belongs to the only `allowedHosts` entry; with several entries it belongs to none, and is refused wherever the model names it. `sovrium validate` names each credential written alone in an agent allowed on several hosts.
- Written `{ value, hosts }`, it belongs to the hosts listed, each one an `allowedHosts` entry, or the app is refused at start.
- A credential is typed only into a single-line field of a page on a host it belongs to. Named for another field, it is not typed, nothing of the turn is played, and the run ends with `credential_refused`, naming the credential and the host.
- A form filled only from `credentials` is sent without approval only to a host every credential typed belongs to; a send elsewhere waits for a person.
- A single-line field others read, on a host a credential belongs to, can still receive it. List the sign-in host itself (`login.example.com`) rather than a wildcard.

## Constraints on the goal

- The words of `goal` are the instruction. A value its template inserts from the trigger or earlier steps reaches the model apart, as a quoted value, like page text.
- Only a goal written in the config is split this way: a goal a code step passes to `context.actions.browser.agent` is sent whole, as instruction.
- Both are content a model may still follow: whoever sends that data, such as a webhook body or a public form, can try to steer the agent within its hosts, credentials and sends, and with `approveSubmit: false` that includes sending.
- Safest today: one agent per service, given only that service's hosts and credentials. Or no `credentials`: sign in with **Browser Actions** steps that save a `session`, and start the agent from it.
- How a typed secret stays out of the model's sight: **Browser Agent Secret Turns**.

## Prove it live

`sovrium validate` passes; write `email: $env.ID_EMAIL` alone and a notice says it is typed only on `app.example.com`, the host of `startUrl`.
