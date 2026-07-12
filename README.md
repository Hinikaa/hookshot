# hookshot

Post a message to a Discord or Slack incoming webhook from the CLI.

## Overview

Detects the platform from the webhook URL and builds the right payload
shape automatically -- Discord wants `{content, embeds}`, Slack wants
`{text, attachments}`. Pairs well with a CI step, a cron job, or a shell
script that needs to ping a channel without pulling in a bot framework
for one message.

## Usage

```
node hookshot.js <webhook-url> "message"
node hookshot.js <webhook-url> --embed-title "Deploy finished" --embed-color "#00ff00" < message.txt
echo "build failed" | node hookshot.js <webhook-url>
```

The message can be a positional argument or piped via stdin.

## Example

```
$ node hookshot.js https://discord.com/api/webhooks/.../... "deploy finished"
sent (discord, 204)
```

## Notes

- URLs that aren't recognized as Discord or Slack fall back to a generic
  `{"message": "..."}` JSON POST -- still useful for a custom endpoint.
- `--embed-color` takes a `#RRGGBB` hex string.

## License

MIT, see `LICENSE`.
