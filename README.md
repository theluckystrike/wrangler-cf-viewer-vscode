# Cloudflare Wrangler Inspector for VS Code

Inspect `wrangler.toml`, `wrangler.jsonc` and `wrangler.json` files in VS Code without running the Wrangler CLI, authenticating to Cloudflare, or calling any cloud API. Worker configurations often accumulate plaintext secrets inside `[vars]`, stale `compatibility_date` values, `workers_dev = true` left enabled alongside production custom routes, missing `observability` or `limits`, or duplicate binding names across KV, R2, D1, Durable Objects, Queues, Service Bindings, Vectorize and Workers AI. This extension parses both TOML and JSONC Wrangler files locally in plain JavaScript with zero network calls.

![Cloudflare Wrangler Inspector showing Worker bindings, routes, custom domains, crons, environments, and static security findings](images/screenshot.png)

## What it opens

- `wrangler.toml` files (tables, array-of-tables `[[...]]`, inline tables, environments `[env.*]` and comments supported).
- `wrangler.jsonc` and `wrangler.json` files (JSON with comments and trailing commas supported).
- Any matching file via the Command Palette or Explorer context menu (Open in Cloudflare Wrangler Inspector).
- Nothing to install, no Wrangler CLI executed, no Cloudflare API or network calls.

## The free part

- Worker summary bar: shows worker `name`, `main` entrypoint, `compatibility_date`, `workers_dev`, line count, and counts for bindings, routes, crons, environments and variables.
- Bindings explorer: searchable, filterable table covering KV namespaces, R2 buckets, D1 databases, Durable Objects, Queues producers and consumers, Service Bindings, Vectorize indexes and Workers AI.
- Dedicated tabs for Bindings, Routes / Crons / Environments, and Static Findings.
- Static security findings: flags plaintext secrets in `[vars]`, stale or missing `compatibility_date`, `workers_dev = true` alongside custom routes, missing `observability` or `limits`, and duplicate binding names within the same scope.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown Cloudflare Worker security, bindings and environment audit for one file or a folder, compare two `wrangler.toml` or `wrangler.jsonc` files in Markdown, or export Markdown and CSV bindings, routes and cron inventories locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading a multi-environment `wrangler.toml` or `wrangler.jsonc` in plain text makes it easy to miss a duplicate binding name, a secret pasted into `[vars]`, a year-old `compatibility_date`, or `workers_dev = true` exposing a staging endpoint next to production routes. A local inspector puts every binding, route, cron, environment and static finding on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-wrangler-cf-viewer/](https://vscode.zovo.one/extensions/zovo-wrangler-cf-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
