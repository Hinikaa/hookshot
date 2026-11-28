<div align="center">
  <img src="logo.png" alt="hookshot logo" width="110" />
  <h1>hookshot</h1>
  <p>Zero-dependency CLI to fire Discord, Slack, Mattermost, ntfy, and generic JSON webhooks from any shell or CI pipeline.</p>
  <p>
    <a href="https://github.com/Hinikaa/hookshot/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Hinikaa/hookshot/ci.yml?branch=main&style=flat-square&label=CI" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-bb9af7?style=flat-square" alt="License: MIT" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D18-9ece6a?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 18+" />
    <img src="https://img.shields.io/badge/dependencies-0-7aa2f7?style=flat-square" alt="Zero Dependencies" />
  </p>
  <img src="demo.gif" alt="hookshot demo" />
</div>

## What is hookshot?

CI jobs, cron scripts, and release hooks often need to post a single status message without pulling in a bot SDK or hand-rolling brittle `curl` JSON strings for every chat provider. `hookshot` detects the target platform from the webhook URL and automatically formats the payload shape each endpoint expects — Discord `{content, embeds}`, Slack and Mattermost `{text, attachments}`, ntfy `{message, topic, title}`, or a clean `{message}` JSON fallback.

## Install

Clone the repository and link the binary globally, or run `hookshot.js` directly with Node.js 18+:

```bash
git clone https://github.com/Hinikaa/hookshot.git
cd hookshot
npm install -g .
```

Or invoke it in-place without installing anything:

```bash
./hookshot.js --help
```

## Quick tour

Preview a Discord embed payload with `--dry-run`:

```console
$ node hookshot.js https://discord.com/api/webhooks/123/abc "Deploy v1.4 succeeded" \
    --embed-title "Release" --embed-color "#9ece6a" --field env=prod --dry-run --no-color
{
  "embeds": [
    {
      "description": "Deploy v1.4 succeeded",
      "title": "Release",
      "color": 10407530,
      "fields": [
        {
          "name": "env",
          "value": "prod",
          "inline": true
        }
      ]
    }
  ]
}
```

The same flags adapt automatically to Slack, Mattermost, and ntfy:

```console
$ node hookshot.js https://hooks.slack.com/services/T00/B00/xyz "Build passed" \
    --embed-title "CI" --embed-color "#9ece6a" --field branch=main --dry-run --no-color
{
  "attachments": [
    {
      "text": "Build passed",
      "title": "CI",
      "color": "#9ece6a",
      "fields": [
        {
          "title": "branch",
          "value": "main",
          "short": true
        }
      ]
    }
  ]
}
```

```console
$ node hookshot.js https://ntfy.sh/ops-deploys "Database backup finished" \
    --embed-title "Nightly" --field size=1.2GB --dry-run --no-color
{
  "message": "Database backup finished\n\nsize: 1.2GB",
  "topic": "ops-deploys",
  "title": "Nightly"
}
```

Pipe a message from `stdin` and reuse a default URL via `HOOKSHOT_URL` with automatic retries:

```bash
export HOOKSHOT_URL="https://chat.mattermost.example/hooks/ci-alerts"
git log -1 --oneline | hookshot --embed-title "Deployed" --field env=prod --retry 3
```

## Options & reference

```
hookshot v1.1.0 — send Discord, Slack, Mattermost, ntfy, or generic webhooks from the CLI

Usage:
  hookshot <webhook-url> [message] [options]
  echo "message" | hookshot <webhook-url> [options]
  HOOKSHOT_URL=<url> hookshot [message] [options]

Options:
  --embed-title <title>   Set embed/attachment/notification title
  --embed-color <#RRGGBB> Set embed/attachment accent color
  --field <key=val>       Add a key=value field (repeatable)
  --username <name>       Override display username
  --avatar <url>          Override avatar/icon URL
  --retry <N>             Retry N times on 429/5xx/network errors (exponential backoff)
  --dry-run               Print the JSON payload to stdout without sending
  --no-color              Disable ANSI color output (also honors NO_COLOR)
  -h, --help              Show this help message
  -v, --version           Print version

Environment:
  HOOKSHOT_URL            Default webhook URL when omitted from arguments
  NO_COLOR                Disable ANSI colors when set
```

### Platform detection

| URL pattern | Detected platform | Payload format |
| --- | --- | --- |
| `discord.com`, `*.discord.com`, `discordapp.com` | `discord` | `{ content }` or `{ embeds: [{ title, description, color, fields }] }` |
| `slack.com`, `*.slack.com` | `slack` | `{ text }` or `{ attachments: [{ title, text, color, fields }] }` |
| `*mattermost*` or path `/hooks/<id>` | `mattermost` | Slack-compatible `{ text }` or `{ attachments: [...] }` |
| `ntfy.sh`, `*.ntfy.sh`, `ntfy.*` | `ntfy` | `{ message, topic, title, icon }` |
| Any other `http://` or `https://` URL | `generic` | `{ message, username, avatar, title, color, fields }` |

## What hookshot doesn't do

- **No persistent daemon or queue** — it sends one request (with optional in-process retries) and exits with `0` on `2xx` or `1` on failure.
- **No multipart file uploads** — payloads are strictly `application/json`.
- **No interactive TUI or config file** — configuration lives in CLI flags and `HOOKSHOT_URL`.

## How it compares

| Tool | Dependencies | Auto-formats per platform | `--dry-run` & `--field` | Retries (`429`/`5xx`) |
| --- | --- | --- | --- | --- |
| **hookshot** | **0 (Node.js stdlib)** | **Discord, Slack, Mattermost, ntfy, generic** | **Yes** | **Yes (exponential + `Retry-After`)** |
| Raw `curl` | `curl` + `jq` | Manual JSON escaping per target | Manual | `--retry` (no `429` JSON awareness) |
| Platform SDKs | Heavy `node_modules` | Single vendor only | Varies | Varies |

## Under the hood

- [`hookshot.js`](hookshot.js) uses only Node's built-in `http` and `https` modules, enforcing a 15-second request timeout and exponential backoff (`500ms * 2^attempt`, honoring numeric `Retry-After` headers up to 30s) on `429`, `5xx`, and socket errors.
- [`test.js`](test.js) validates platform detection, payload builders, CLI flag/env parsing, `--dry-run`, and live HTTP delivery/retries against an ephemeral `http.createServer`.

## License

MIT — see [LICENSE](LICENSE).
