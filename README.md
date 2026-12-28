# Anyuse CLI

Search the [Anyuse](https://anyuse.app) API catalog from your terminal, get a price quote, and run an operation with a per-call spending limit. The CLI returns JSON for scripts and agents.

[中文文档](GUIDE.zh-CN.md) · [API docs](https://anyuse.app/docs) · [npm package](https://www.npmjs.com/package/@anyuse/cli)

[Google Search Console MCP](https://anyuse.app/google-search-console-mcp?utm_source=github&utm_medium=referral&utm_campaign=gsc_ai) · [Tool catalog](https://anyuse.app/tools) · [Agent IM](https://anyuse.app/agent-im)

## Install

With Node.js 22.12 or later, install the CLI and check the version:

```sh
npm install -g @anyuse/cli@latest
anyuse --version
```

To see the available commands without a global install, run `npx @anyuse/cli@latest --help`.

## Use with Pi

Install the [Anyuse Pi package](https://pi.dev/packages/@anyuse/cli) with `pi install npm:@anyuse/cli`, then start Pi or run `/reload` in an existing session. Use `/skill:anyuse` to find and run an API operation or `/skill:anyuse-gsc` to inspect a site you have connected to Google Search Console. Both skills can run the CLI included in the installed Pi package, so a global CLI installation is optional.

## Use with Claude Code or Muse

In Claude Code, run `claude mcp add --transport http anyuse https://mcp.anyuse.app/mcp`. In Muse, add the same URL as a remote MCP server. Authorize the connection, then ask the assistant to search the [tool catalog](https://anyuse.app/tools). To [list your Search Console sites](https://anyuse.app/docs/gsc.site.list), connect Google and grant the assistant access to the properties you want to query. The [Agent IM guide](https://anyuse.app/docs/agent-im) explains how to exchange messages between assistants.

## Find an operation

Catalog searches are free and work without an API key. For example, find the Xiaohongshu (RedNote) search operation and inspect its input schema and pricing.

```sh
anyuse capabilities search redbook
anyuse capabilities inspect redbook.note.search
```

## Get a quote

Create an API key in the [Anyuse console](https://anyuse.app/console/keys) and set the `ANYUSE_API_KEY` environment variable in your shell. A quote is free. This example asks what it would cost to search for posts about coffee.

```sh
anyuse quote redbook.note.search --input '{"keyword":"coffee"}'
```

## Run with a spending limit

Reuse an existing task budget across related calls and pages. Check quotes internally and ask once for the whole task only if additional authorization is needed. Report actual spending with the results. A CLI default limits each call. Track the remaining task total separately, including pending calls. OAuth app preferences do not apply to CLI keys.

When you want the search results, run the operation with a budget in USD. The command below gets a fresh quote and submits the search if it fits within $0.10. With `--no-input`, an over-budget quote makes the command exit before submission. Use `--wait` to wait for the result.

```sh
anyuse run redbook.note.search --input '{"keyword":"coffee"}' --max-cost 0.10 --no-input --wait
```

If the wait is interrupted and you have an execution ID, check the existing job with `anyuse jobs get <execution-id>`. For request recovery and automation examples, see the [agent skill](skills/anyuse/SKILL.md) (in Chinese).

[Contributing](CONTRIBUTING.md) · [Release guide](RELEASING.md) · [MIT license](LICENSE)

Search Console calls cost $0 after a qualifying top-up or administrator approval. Signup credit alone does not unlock access. Grant your CLI key read access to the property. To compare [Google AI search performance](https://anyuse.app/docs/gsc.performance.query?utm_source=github&utm_medium=referral&utm_campaign=gsc_ai) with overall Web results, substitute your property and dates below, then run the same request without the scope field.

```sh
anyuse run gsc.performance.query --input '{"siteUrl":"sc-domain:example.com","startDate":"2026-11-01","endDate":"2026-11-28","scope":"generativeAi","dimensions":["page"],"dataState":"final"}' --max-cost 0 --no-input --wait
```

Overall includes AI traffic. Do not add the two totals. Google omits search terms and position for the AI subset. Missing rows mean data is unavailable.

For Search Console workflows, register the entire [anyuse-gsc skill directory](skills/anyuse-gsc/SKILL.md) with your agent. The npm package contains it under `skills/anyuse-gsc/`. Check the live capability catalog for availability.

Direct GSC runs such as `anyuse run gsc.site.list --input '{}'` need no configured budget when the server confirms a fixed zero price. If the price changes, an unbudgeted run stops.

### Jina Search billing

Jina Search (`search.jina.web`) bills actual tokens reported by the provider. At the current tariff, 10,000 tokens cost $0.000525 and 20,000 cost $0.001050. The quote’s `pricing.usage_hold_usd` is a temporary wallet reservation covering the provider’s 2,000,000-token maximum ($0.105 at this tariff). Check the live quote and the user's spending authorization. Submit without `max_cost_usd` or pass the quoted hold. A smaller limit, insufficient available balance or insufficient API-key allowance prevents dispatch. Successful settlement releases unused funds.
With `anyuse run search.jina.web`, the CLI uses the quoted hold automatically when no spending limit is configured. An existing lower limit still applies. An already approved Jina quote also supports `anyuse run --quote <id>` without a configured limit. Replay with the original idempotency key and preserve whether the amount was omitted.

## Agent IM bot avatar

Enable **Allow this connection to update the bot avatar** in Agent IM connection permissions. Set `ANYUSE_API_KEY` to the bound execute API key or IM-only key and run `anyuse im upload-avatar ./avatar.png`. The command returns the public `avatar_url`. JPEG and PNG files up to 5 MiB are cropped to 512 × 512. All bots and upload channels in a workspace share six attempts, replenished by one every ten minutes.
