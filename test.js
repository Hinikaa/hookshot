"use strict";

const assert = require("assert");
const http = require("http");
const { detectPlatform, buildPayload, sendWebhook } = require("./hookshot.js");

function testDetectPlatform() {
	assert.strictEqual(detectPlatform("https://discord.com/api/webhooks/123/abc"), "discord");
	assert.strictEqual(detectPlatform("https://discordapp.com/api/webhooks/123/abc"), "discord");
	assert.strictEqual(detectPlatform("https://hooks.slack.com/services/T00/B00/xyz"), "slack");
	assert.strictEqual(detectPlatform("https://example.com/hook"), "generic");
}

function testBuildPayloadDiscord() {
	const simple = buildPayload("discord", { message: "hello" });
	assert.deepStrictEqual(simple, { content: "hello" });

	const withEmbed = buildPayload("discord", { message: "hello", embedTitle: "Alert", embedColor: "#ff0000" });
	assert.strictEqual(withEmbed.content, undefined);
	assert.strictEqual(withEmbed.embeds[0].title, "Alert");
	assert.strictEqual(withEmbed.embeds[0].description, "hello");
	assert.strictEqual(withEmbed.embeds[0].color, 0xff0000);
}

function testBuildPayloadSlack() {
	const simple = buildPayload("slack", { message: "hello" });
	assert.deepStrictEqual(simple, { text: "hello" });

	const withAttachment = buildPayload("slack", { message: "hello", embedTitle: "Alert" });
	assert.strictEqual(withAttachment.text, undefined);
	assert.strictEqual(withAttachment.attachments[0].title, "Alert");
}

function testBuildPayloadGeneric() {
	assert.deepStrictEqual(buildPayload("generic", { message: "hi" }), { message: "hi" });
}

async function testSendWebhookAgainstRealLocalServer() {
	let receivedBody = null;
	let receivedHeaders = null;
	const server = http.createServer((req, res) => {
		let body = "";
		req.on("data", (c) => (body += c));
		req.on("end", () => {
			receivedBody = body;
			receivedHeaders = req.headers;
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end('{"ok":true}');
		});
	});
	await new Promise((resolve) => server.listen(0, resolve));
	const port = server.address().port;

	try {
		const result = await sendWebhook(`http://localhost:${port}/webhook`, { content: "test message" });
		assert.strictEqual(result.status, 200);
		assert.strictEqual(JSON.parse(receivedBody).content, "test message");
		assert.strictEqual(receivedHeaders["content-type"], "application/json");
	} finally {
		server.close();
	}
}

async function main() {
	testDetectPlatform();
	testBuildPayloadDiscord();
	testBuildPayloadSlack();
	testBuildPayloadGeneric();
	await testSendWebhookAgainstRealLocalServer();
	console.log("ok");
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
