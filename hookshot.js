#!/usr/bin/env node
// Post a message to a Discord or Slack incoming webhook from the CLI.
// Detects which platform from the URL and builds the right payload shape
// -- Discord wants {content, embeds}, Slack wants {text, attachments}.
"use strict";

const http = require("http");
const https = require("https");

function detectPlatform(url) {
	const host = new URL(url).host;
	if (host.includes("discord.com") || host.includes("discordapp.com")) return "discord";
	if (host.includes("slack.com")) return "slack";
	return "generic";
}

function buildPayload(platform, { message, username, embedTitle, embedColor }) {
	const color = embedColor ? parseInt(embedColor.replace("#", ""), 16) : undefined;

	if (platform === "discord") {
		const body = { content: message };
		if (username) body.username = username;
		if (embedTitle) {
			body.embeds = [{ title: embedTitle, description: message, color }];
			delete body.content;
		}
		return body;
	}

	if (platform === "slack") {
		const body = { text: message };
		if (username) body.username = username;
		if (embedTitle) {
			body.attachments = [{ title: embedTitle, text: message, color: embedColor }];
			delete body.text;
		}
		return body;
	}

	// generic: send the raw message as JSON under a "message" key
	return { message };
}

function sendWebhook(url, payload) {
	return new Promise((resolve, reject) => {
		const data = Buffer.from(JSON.stringify(payload));
		const client = url.startsWith("https:") ? https : http;
		const req = client.request(
			url,
			{ method: "POST", headers: { "Content-Type": "application/json", "Content-Length": data.length } },
			(res) => {
				let body = "";
				res.on("data", (c) => (body += c));
				res.on("end", () => resolve({ status: res.statusCode, body }));
			}
		);
		req.on("error", reject);
		req.write(data);
		req.end();
	});
}

function readStdin() {
	return new Promise((resolve) => {
		let data = "";
		process.stdin.setEncoding("utf8");
		process.stdin.on("data", (chunk) => (data += chunk));
		process.stdin.on("end", () => resolve(data.trim()));
	});
}

async function main(argv) {
	let url = null;
	let message = null;
	let username = null;
	let embedTitle = null;
	let embedColor = null;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--username") username = argv[++i];
		else if (arg === "--embed-title") embedTitle = argv[++i];
		else if (arg === "--embed-color") embedColor = argv[++i];
		else if (!url) url = arg;
		else if (!message) message = arg;
	}

	if (!url) {
		console.error("usage: hookshot <webhook-url> [message] [--username NAME] [--embed-title TITLE] [--embed-color '#RRGGBB']");
		console.error("       message can also be piped via stdin");
		process.exit(1);
	}

	if (!message) {
		message = await readStdin();
	}
	if (!message) {
		console.error("error: no message given (as an argument or via stdin)");
		process.exit(1);
	}

	const platform = detectPlatform(url);
	const payload = buildPayload(platform, { message, username, embedTitle, embedColor });

	try {
		const result = await sendWebhook(url, payload);
		if (result.status >= 200 && result.status < 300) {
			console.log(`sent (${platform}, ${result.status})`);
		} else {
			console.error(`webhook returned ${result.status}: ${result.body}`);
			process.exit(1);
		}
	} catch (e) {
		console.error("error: " + e.message);
		process.exit(1);
	}
}

if (require.main === module) {
	main(process.argv.slice(2));
}

module.exports = { detectPlatform, buildPayload, sendWebhook };
