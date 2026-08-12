# api2scalar

`api2scalar` does one job:

```bash
api2scalar openapi.yaml
```

It validates the document as OpenAPI, bundles local `$ref` files, and writes `${info.title}.html` in the current directory. For example, a document titled `Payments API` becomes `Payments API.html`. The command prints the absolute output path and nothing else on success.

## Install this fork's command once

```bash
pnpm install --frozen-lockfile
ln -s "$PWD/tooling/openapi-static/cli.mjs" "$HOME/.local/bin/api2scalar"
```

After that, `api2scalar` works from any directory. Its first invocation builds the local renderer automatically when needed.

The generated page is one self-contained file. It does not load Scalar services, hosted fonts, telemetry, agents, MCP, share/deploy UI, or remote `$ref` files. Browser API requests are disabled. Filesystem characters that cannot safely appear in a filename are replaced with `_`.

Run the focused tests with `pnpm test:api2scalar`.
