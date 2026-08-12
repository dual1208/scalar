# api2scalar

A focused Scalar fork for one job:

```bash
api2scalar openapi.yaml
```

The command:

1. parses and validates the local OpenAPI YAML or JSON document;
2. bundles local `$ref` files and rejects missing or remote references;
3. writes one self-contained `${info.title}.html` in the current directory.

A document titled `Payments API` becomes `Payments API.html`. On success, stdout contains only the absolute output path, which keeps the command useful for both people and scripts.

## One-time setup

```bash
npx --yes pnpm@10.16.1 install --frozen-lockfile
ln -s "$PWD/tooling/openapi-static/cli.mjs" "$HOME/.local/bin/api2scalar"
```

`$HOME/.local/bin` must be on `PATH`. The first invocation prepares the checked-out local renderer automatically if its build artifacts are missing.

## Deliberate exclusions

The generated HTML contains the OpenAPI document and its local Scalar renderer. It contains no telemetry, hosted Scalar services or fonts, agents, MCP, share/deploy UI, external scripts, or external stylesheets. Browser API execution is disabled.

Run the focused test suite with:

```bash
npx --yes pnpm@10.16.1 test:api2scalar
```

Implementation details and guarantees are in [tooling/openapi-static/README.md](tooling/openapi-static/README.md).
