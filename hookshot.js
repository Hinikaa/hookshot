#!/usr/bin/env node
// Post a message to Discord, Slack, Mattermost, ntfy, or generic JSON webhooks from the CLI.
// Auto-detects the platform from the webhook URL and builds the expected payload shape.
"use strict";

const http = require("http");
const https = require("https");
const { version: PKG_VERSION } = require("./package.json");

const ANSI = {
	reset: "\x1b[0m",
	bold: "\x1b[1m",
	dim: "\x1b[2m",
	red: "\x1b[31m",
	green: "\x1b[32m",
	yellow: "\x1b[33m",
	blue: "\x1b[34m",
	magenta: "\x1b[35m",
	cyan: "\x1b[36m",
	gray: "\x1b[90m",
};

function shouldUseColor(noColorFlag, stream = process.stdout) {
	if (noColorFlag) return false;
	if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
	if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
	return Boolean(stream && stream.isTTY);
}

function paint(text, code, enabled) {
	return enabled ? `${code}${text}${ANSI.reset}` : text;
}

function formatJson(obj, useColor) {
	const raw = JSON.stringify(obj, null, 2);
	if (!useColor) return raw;

	return raw.replace(
		/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
		(match) => {
			if (match.startsWith('"')) {
				if (match.endsWith(":")) {
					return `${ANSI.magenta}${match.slice(0, -1)}${ANSI.reset}:`;
				}
				return `${ANSI.green}${match}${ANSI.reset}`;
			}
			if (match === "true" || match === "false") {
				return `${ANSI.cyan}${match}${ANSI.reset}`;
			}
			if (match === "null") {
				return `${ANSI.gray}${match}${ANSI.reset}`;
			}
			return `${ANSI.yellow}${match}${ANSI.reset}`;
		}
	);
}

function detectPlatform(url) {
	const parsed = new URL(url);
	const host = parsed.hostname.toLowerCase();
	const path = parsed.pathname;

	if (
		host === "discord.com" ||
		host.endsWith(".discord.com") ||
		host === "discordapp.com" ||
		host.endsWith(".discordapp.com")
	) {
		return "discord";
	}
	if (host === "slack.com" || host.endsWith(".slack.com")) {
		return "slack";
	}
	if (
		host === "mattermost" ||
		host.includes("mattermost") ||
		/^\/hooks\/[^/]+/i.test(path)
	) {
		return "mattermost";
	}
	if (
		host === "ntfy.sh" ||
		host.endsWith(".ntfy.sh") ||
		host === "ntfy" ||
		host.startsWith("ntfy.") ||
		host.includes(".ntfy.")
	) {
		return "ntfy";
	}
	return "generic";
}

function parseHexColor(embedColor) {
	if (!embedColor) return undefined;
	const cleaned = embedColor.trim();
	if (/^#?[0-9a-fA-F]{6}$/.test(cleaned)) {
		return parseInt(cleaned.replace(/^#/, ""), 16);
	}
	return NaN;
}

function normalizeSlackColor(embedColor) {
	if (!embedColor) return undefined;
	const cleaned = embedColor.trim();
	if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
		return `#${cleaned}`;
	}
	return cleaned;
}

function buildPayload(platform, { message, username, avatar, embedTitle, embedColor, fields = [], topic } = {}) {
	const colorInt = parseHexColor(embedColor);
	if (platform === "discord" && embedColor && Number.isNaN(colorInt)) {
		throw new Error(`invalid --embed-color "${embedColor}" (expected #RRGGBB hex)`);
	}

	const hasEmbed = Boolean(embedTitle || embedColor || fields.length > 0);

	if (platform === "discord") {
		const body = { content: message };
		if (username) body.username = username;
		if (avatar) body.avatar_url = avatar;
		if (hasEmbed) {
			const embed = { description: message };
			if (embedTitle) embed.title = embedTitle;
			if (colorInt !== undefined) embed.color = colorInt;
			if (fields.length > 0) {
				embed.fields = fields.map((f) => ({ name: f.name, value: f.value, inline: true }));
			}
			body.embeds = [embed];
			delete body.content;
		}
		return body;
	}

	if (platform === "slack" || platform === "mattermost") {
		const body = { text: message };
		if (username) body.username = username;
		if (avatar) body.icon_url = avatar;
		if (hasEmbed) {
			const attachment = { text: message };
			if (embedTitle) attachment.title = embedTitle;
			if (embedColor) attachment.color = normalizeSlackColor(embedColor);
			if (fields.length > 0) {
				attachment.fields = fields.map((f) => ({ title: f.name, value: f.value, short: true }));
			}
			body.attachments = [attachment];
			delete body.text;
		}
		return body;
	}

	if (platform === "ntfy") {
		const fieldLines = fields.map((f) => `${f.name}: ${f.value}`).join("\n");
		const fullMessage = fieldLines ? `${message}\n\n${fieldLines}` : message;
		const body = { message: fullMessage };
		if (topic) body.topic = topic;
		if (embedTitle) body.title = embedTitle;
		if (avatar) body.icon = avatar;
		return body;
	}

	// generic: send JSON with "message" plus any optional metadata provided
	const body = { message };
	if (username) body.username = username;
	if (avatar) body.avatar = avatar;
	if (embedTitle) body.title = embedTitle;
	if (embedColor) body.color = embedColor;
	if (fields.length > 0) {
		body.fields = Object.fromEntries(fields.map((f) => [f.name, f.value]));
	}
	return body;
}

function sendOnce(url, data, timeoutMs) {
	return new Promise((resolve, reject) => {
		const client = url.startsWith("https:") ? https : http;
		const req = client.request(
			url,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Content-Length": data.length,
					"User-Agent": `hookshot/${PKG_VERSION}`,
				},
			},
			(res) => {
				let body = "";
				res.on("data", (c) => (body += c));
				res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
			}
		);
		if (timeoutMs > 0) {
			req.setTimeout(timeoutMs, () => {
				req.destroy(new Error(`request timed out after ${timeoutMs}ms`));
			});
		}
		req.on("error", reject);
		req.write(data);
		req.end();
	});
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
	return status === 429 || (status >= 500 && status < 600);
}

async function sendWebhook(url, payload, options = {}) {
	const retries = Number.isInteger(options.retries) && options.retries > 0 ? options.retries : 0;
	const baseDelayMs = typeof options.baseDelayMs === "number" && options.baseDelayMs >= 0 ? options.baseDelayMs : 500;
	const timeoutMs = typeof options.timeoutMs === "number" ? options.timeoutMs : 15000;
	const data = Buffer.from(JSON.stringify(payload));

	let lastError = null;
	for (let attempt = 0; attempt <= retries; attempt++) {
		try {
			const res = await sendOnce(url, data, timeoutMs);
			if (!isRetryableStatus(res.status) || attempt === retries) {
				return { status: res.status, body: res.body, attempts: attempt + 1 };
			}
			let delay = baseDelayMs * Math.pow(2, attempt);
			const retryAfter = res.headers && res.headers["retry-after"];
			if (retryAfter && options.respectRetryAfter !== false) {
				const seconds = Number(retryAfter);
				if (Number.isFinite(seconds) && seconds > 0) {
					delay = Math.max(delay, Math.min(seconds * 1000, 30000));
				}
			}
			await sleep(delay);
		} catch (err) {
			lastError = err;
			if (attempt === retries) {
				throw lastError;
			}
			await sleep(baseDelayMs * Math.pow(2, attempt));
		}
	}
	throw lastError;
}

function readStdin() {
	if (process.stdin.isTTY) {
		return Promise.resolve("");
	}
	return new Promise((resolve) => {
		let data = "";
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (chunk) => (data += chunk));
		process.stdin.on("end", () => resolve(data.trim()));
	});
}

function parseField(raw) {
	const eq = raw.indexOf("=");
	if (eq <= 0) {
		throw new Error(`invalid --field "${raw}" (expected key=val)`);
	}
	return { name: raw.slice(0, eq), value: raw.slice(eq + 1) };
}

function parseArgs(argv, env = process.env) {
	const opts = {
		url: null,
		message: null,
		username: null,
		avatar: null,
		embedTitle: null,
		embedColor: null,
		fields: [],
		retry: 0,
		dryRun: false,
		noColor: false,
		help: false,
		version: false,
	};

	const positionals = [];
	let endOfFlags = false;

	const takeValue = (flag, inlineVal, i) => {
		if (inlineVal !== undefined) return { val: inlineVal, nextIndex: i };
		if (i + 1 >= argv.length) {
			throw new Error(`option ${flag} requires a value`);
		}
		return { val: argv[i + 1], nextIndex: i + 1 };
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (!endOfFlags && arg === "--") {
			endOfFlags = true;
			continue;
		}
		if (!endOfFlags && arg.startsWith("-") && arg !== "-") {
			const eqIdx = arg.indexOf("=");
			const flag = eqIdx !== -1 ? arg.slice(0, eqIdx) : arg;
			const inlineVal = eqIdx !== -1 ? arg.slice(eqIdx + 1) : undefined;

			if (flag === "-h" || flag === "--help") {
				opts.help = true;
			} else if (flag === "-v" || flag === "--version") {
				opts.version = true;
			} else if (flag === "--dry-run") {
				opts.dryRun = true;
			} else if (flag === "--no-color") {
				opts.noColor = true;
			} else if (flag === "--username") {
				const { val, nextIndex } = takeValue(flag, inlineVal, i);
				opts.username = val;
				i = nextIndex;
			} else if (flag === "--avatar") {
				const { val, nextIndex } = takeValue(flag, inlineVal, i);
				opts.avatar = val;
				i = nextIndex;
			} else if (flag === "--embed-title") {
				const { val, nextIndex } = takeValue(flag, inlineVal, i);
				opts.embedTitle = val;
				i = nextIndex;
			} else if (flag === "--embed-color") {
				const { val, nextIndex } = takeValue(flag, inlineVal, i);
				opts.embedColor = val;
				i = nextIndex;
			} else if (flag === "--field") {
				const { val, nextIndex } = takeValue(flag, inlineVal, i);
				opts.fields.push(parseField(val));
				i = nextIndex;
			} else if (flag === "--retry") {
				const { val, nextIndex } = takeValue(flag, inlineVal, i);
				if (!/^\d+$/.test(val)) {
					throw new Error(`invalid --retry "${val}" (expected non-negative integer)`);
				}
				opts.retry = parseInt(val, 10);
				i = nextIndex;
			} else {
				throw new Error(`unknown option: ${flag}`);
			}
		} else {
			positionals.push(arg);
		}
	}

	const envUrl = env && env.HOOKSHOT_URL ? env.HOOKSHOT_URL.trim() : "";
	if (positionals.length === 0) {
		opts.url = envUrl || null;
	} else if (positionals.length === 1) {
		if (envUrl && !/^https?:\/\//i.test(positionals[0])) {
			opts.url = envUrl;
			opts.message = positionals[0];
		} else {
			opts.url = positionals[0];
		}
	} else {
		opts.url = positionals[0];
		opts.message = positionals[1];
	}

	return opts;
}

function getHelpText() {
	return `hookshot v${PKG_VERSION} — send Discord, Slack, Mattermost, ntfy, or generic webhooks from the CLI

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
  NO_COLOR                Disable ANSI colors when set`;
}

async function main(argv) {
	let opts;
	try {
		opts = parseArgs(argv, process.env);
	} catch (err) {
		const colorErr = shouldUseColor(argv.includes("--no-color"), process.stderr);
		console.error(`${paint("error:", ANSI.red + ANSI.bold, colorErr)} ${err.message}`);
		process.exit(1);
	}

	if (opts.help) {
		console.log(getHelpText());
		return;
	}

	if (opts.version) {
		console.log(`hookshot v${PKG_VERSION}`);
		return;
	}

	const colorOut = shouldUseColor(opts.noColor, process.stdout);
	const colorErr = shouldUseColor(opts.noColor, process.stderr);

	if (!opts.url) {
		console.error(getHelpText());
		process.exit(1);
	}

	let parsedUrl;
	try {
		parsedUrl = new URL(opts.url);
	} catch {
		console.error(`${paint("error:", ANSI.red + ANSI.bold, colorErr)} invalid webhook URL: ${opts.url}`);
		process.exit(1);
	}

	if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
		console.error(`${paint("error:", ANSI.red + ANSI.bold, colorErr)} unsupported URL protocol: ${parsedUrl.protocol}`);
		process.exit(1);
	}

	let message = opts.message;
	if (!message) {
		message = await readStdin();
	}
	if (!message) {
		console.error(`${paint("error:", ANSI.red + ANSI.bold, colorErr)} no message given (as an argument or via stdin)`);
		process.exit(1);
	}

	const platform = detectPlatform(opts.url);
	const topic = platform === "ntfy" ? parsedUrl.pathname.replace(/^\/+|\/+$/g, "") : undefined;

	let payload;
	try {
		payload = buildPayload(platform, {
			message,
			username: opts.username,
			avatar: opts.avatar,
			embedTitle: opts.embedTitle,
			embedColor: opts.embedColor,
			fields: opts.fields,
			topic: topic || undefined,
		});
	} catch (err) {
		console.error(`${paint("error:", ANSI.red + ANSI.bold, colorErr)} ${err.message}`);
		process.exit(1);
	}

	if (opts.dryRun) {
		console.log(formatJson(payload, colorOut));
		return;
	}

	try {
		const result = await sendWebhook(opts.url, payload, { retries: opts.retry });
		if (result.status >= 200 && result.status < 300) {
			const summary = `sent (${platform}, ${result.status})`;
			if (colorOut) {
				console.log(`${paint("✓", ANSI.green + ANSI.bold, true)} ${paint("sent", ANSI.bold, true)} ${paint(`(${platform}, ${result.status})`, ANSI.gray, true)}`);
			} else {
				console.log(summary);
			}
		} else {
			console.error(`${paint("error:", ANSI.red + ANSI.bold, colorErr)} webhook returned ${result.status}: ${result.body}`);
			process.exit(1);
		}
	} catch (e) {
		console.error(`${paint("error:", ANSI.red + ANSI.bold, colorErr)} ${e.message}`);
		process.exit(1);
	}
}

if (require.main === module) {
	main(process.argv.slice(2));
}

module.exports = {
	detectPlatform,
	buildPayload,
	sendWebhook,
	parseArgs,
	formatJson,
	main,
};
