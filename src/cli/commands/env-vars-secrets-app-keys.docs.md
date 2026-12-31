# Environment Variables: Keys the App Declares

> Keep a key the app needs from outside, such as a payment provider's, out of every file git keeps: declare it under `env:`, store its value with `sovrium secret set`.

Use when the person asks: "add my Stripe key without putting it in the repo", "which keys are still missing?", "remove the old payment key".

## Operation

`sovrium secret set <NAME> --project <dir>` stores the value for that project, so the app started from its config finds it. The key must be declared under `env:` with what it serves.

```bash
printf '%s' "$STRIPE_KEY" | sovrium secret set STRIPE_API_KEY --project ~/apps/print-shop
sovrium secret list --project ~/apps/print-shop --json
sovrium secret remove STRIPE_API_KEY --project ~/apps/print-shop
```

- `set <NAME>` reads the value from standard input.
- `list` prints each declared key with its `service` (the key's `description`) and `isSet`; `--json` prints `[{ name, service, isSet }]`.
- `remove <NAME>` forgets the value; the app reads the key as unset at its next start.

## Config

```yaml
env:
  - { key: STRIPE_API_KEY, description: Stripe API key, required: true }
```

## Constraints

- A value on the command line is refused, since anyone on the machine can read the process list. Pipe it on standard input.
- A name the app does not declare is refused. Nothing is stored then.
- No value is ever printed or logged.
- Values are kept in `.sovrium/secrets.json` beside the config, readable by its owner alone, in a folder that ignores its own content for git.
- They are read once, at start: a variable the environment already sets wins, as a deployment's environment does.
- Set or removed while the app runs, a value takes effect at the next start.
- A hosted app's keys are set with `sovrium env` instead (**A Hosted App's Variables**).

## Prove it live

`sovrium secret list --project ~/apps/print-shop` shows `STRIPE_API_KEY` with `isSet` true, and no value.
