# Checking an Uploaded Bundle

> Check a bundle stored in a bucket before applying it, with the `validateBundle` step: every file against the manifest, then the config.

Use when the person asks: "my hosting app should check each uploaded bundle", "refuse a deployment archive that was tampered with", "is the uploaded bundle valid?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: check-upload
    trigger: { type: webhook, method: POST }
    actions:
      - name: checkBundle
        type: sovrium
        operator: validateBundle
        props:
          objectKey: '{{trigger.data.objectKey}}' # the bundle's key in storage
```

- It checks every file against the manifest's size and sha256, then validates the config as `validateConfig` does.
- The step exposes `valid`, `name`, `manifest` (`app`, `configHash`, `engineVersion`, `createdAt`) and `errors`.
- The archive itself is written by **Bundle an App** ([bundle](/en/docs/bundle)).

## Constraints

A bad bundle is a successful step with `valid: false`, and `errors` says why:

- an altered file: `project/app.json does not match its sha256`;
- a refused config, with its validation report;
- an object that is not a bundle archive;
- an archive that would unpack to more than 256 MiB.

The step fails when:

- the key holds nothing, or its size cannot be read;
- the object is over 100 MiB;
- in a run started by hand, the starter may not download the key: it fails with `Resource not found`. A bundle stored with no catalog row is readable, and an admin starter reads every key.

## Prove it live

`sovrium automations test check-upload --input run.json`, with `run.json` holding `{ "trigger": { "objectKey": "deployments/crm.tar.gz" } }`, completes and the step's output shows `valid: true`.
