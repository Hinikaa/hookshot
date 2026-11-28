"use strict";

const assert = require("assert");
const http = require("http");
const path = require("path");
const { execFile, spawn } = require("child_process");
const {
	detectPlatform,
	buildPayload,
	sendWebhook,
	parseArgs,
} = require("./hookshot.js");
const { version: PKG_VERSION } = require("./package.json");

const CLI_PATH = path.join(__dirname, "hookshot.js");

function runCli(args, { env = {}, stdin = null } = {}) {
	return new Promise((resolve, reject) => {
		const childEnv = { ...process.env, ...env };
		if (stdin !== null) {
			const child = spawn(process.execPath, [CLI_PATH, ...args], { env: childEnv });
			let stdout = "";
			let stderr = "";
			child.stdout.on("data", (d) => (stdout += d));
			child.stderr.on("data", (d) => (stderr += d));
			child.on("error", reject);
			child.on("close", (code) => resolve({ code, stdout, stderr }));
			child.stdin.end(stdin);
		} else {
			execFile(process.execPath, [CLI_PATH, ...args], { env: childEnv }, (err, stdout, stderr) => {
				if (err && typeof err.code !== "number") {
					return reject(err);
				}
				resolve({ code: err ? err.code : 0, stdout, stderr });
			});
		}
	});
}

async function withServer(handler, fn) {
	const server = http.createServer(handler);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	const baseUrl = `http://127.0.0.1:${port}`;
	try {
		return await fn(baseUrl);
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}
}

function testDetectPlatform() {
	assert.strictEqual(detectPlatform("https://discord.com/api/webhooks/123/abc"), "discord");
	assert.strictEqual(detectPlatform("https://ptb.discord.com/api/webhooks/123/abc"), "discord");
	assert.strictEqual(detectPlatform("https://discordapp.com/api/webhooks/123/abc"), "discord");
	assert.strictEqual(detectPlatform("https://hooks.slack.com/services/T00/B00/xyz"), "slack");
	assert.strictEqual(detectPlatform("https://slack.com/api/chat.postMessage"), "slack");
	assert.strictEqual(detectPlatform("https://mattermost.example.com/hooks/abc123"), "mattermost");
	assert.strictEqual(detectPlatform("http://127.0.0.1:8065/hooks/ci-channel"), "mattermost");
	assert.strictEqual(detectPlatform("https://ntfy.sh/deploys"), "ntfy");
	assert.strictEqual(detectPlatform("https://sub.ntfy.sh/alerts"), "ntfy");
	assert.strictEqual(detectPlatform("https://ntfy.example.org/ops"), "ntfy");
	assert.strictEqual(detectPlatform("https://example.com/hook"), "generic");
}

function testBuildPayloadAllPlatforms() {
	// Discord
	assert.deepStrictEqual(buildPayload("discord", { message: "hello" }), { content: "hello" });
	const discordEmbed = buildPayload("discord", {
		message: "Deploy v1.4 succeeded",
		username: "shipbot",
		avatar: "https://example.com/a.png",
		embedTitle: "Release",
		embedColor: "#9ece6a",
		fields: [
			{ name: "env", value: "prod" },
			{ name: "sha", value: "a1b2c3d" },
		],
	});
	assert.deepStrictEqual(discordEmbed, {
		username: "shipbot",
		avatar_url: "https://example.com/a.png",
		embeds: [
			{
				description: "Deploy v1.4 succeeded",
				title: "Release",
				color: 0x9ece6a,
				fields: [
					{ name: "env", value: "prod", inline: true },
					{ name: "sha", value: "a1b2c3d", inline: true },
				],
			},
		],
	});
	assert.throws(
		() => buildPayload("discord", { message: "x", embedColor: "not-hex" }),
		/invalid --embed-color/
	);

	// Slack
	assert.deepStrictEqual(buildPayload("slack", { message: "hello" }), { text: "hello" });
	const slackAttachment = buildPayload("slack", {
		message: "Build green",
		username: "ci",
		avatar: "https://example.com/bot.png",
		embedTitle: "CI",
		embedColor: "9ece6a",
		fields: [{ name: "branch", value: "main" }],
	});
	assert.deepStrictEqual(slackAttachment, {
		username: "ci",
		icon_url: "https://example.com/bot.png",
		attachments: [
			{
				text: "Build green",
				title: "CI",
				color: "#9ece6a",
				fields: [{ title: "branch", value: "main", short: true }],
			},
		],
	});

	// Mattermost
	const mmPayload = buildPayload("mattermost", {
		message: "Queue drained",
		embedTitle: "Worker",
		embedColor: "#7aa2f7",
		fields: [{ name: "jobs", value: "42" }],
	});
	assert.deepStrictEqual(mmPayload, {
		attachments: [
			{
				text: "Queue drained",
				title: "Worker",
				color: "#7aa2f7",
				fields: [{ title: "jobs", value: "42", short: true }],
			},
		],
	});

	// ntfy
	const ntfyPayload = buildPayload("ntfy", {
		message: "Backup finished",
		topic: "ops-alerts",
		embedTitle: "Nightly",
		avatar: "https://example.com/icon.png",
		fields: [
			{ name: "size", value: "1.2GB" },
			{ name: "duration", value: "14s" },
		],
	});
	assert.deepStrictEqual(ntfyPayload, {
		topic: "ops-alerts",
		title: "Nightly",
		icon: "https://example.com/icon.png",
		message: "Backup finished\n\nsize: 1.2GB\nduration: 14s",
	});

	// Generic
	const genericPayload = buildPayload("generic", {
		message: "hi",
		username: "hook",
		avatar: "https://example.com/i.png",
		embedTitle: "Notice",
		embedColor: "#bb9af7",
		fields: [{ name: "env", value: "staging" }],
	});
	assert.deepStrictEqual(genericPayload, {
		message: "hi",
		username: "hook",
		avatar: "https://example.com/i.png",
		title: "Notice",
		color: "#bb9af7",
		fields: { env: "staging" },
	});
}

function testParseArgsAndEnv() {
	const parsed = parseArgs([
		"https://discord.com/api/webhooks/1/2",
		"hello",
		"--username",
		"bot",
		"--avatar=https://example.com/a.png",
		"--embed-title",
		"Deploy",
		"--embed-color",
		"#bb9af7",
		"--field",
		"env=prod",
		"--field=url=https://a.com?x=1",
		"--retry",
		"3",
		"--dry-run",
		"--no-color",
	]);
	assert.strictEqual(parsed.url, "https://discord.com/api/webhooks/1/2");
	assert.strictEqual(parsed.message, "hello");
	assert.strictEqual(parsed.username, "bot");
	assert.strictEqual(parsed.avatar, "https://example.com/a.png");
	assert.strictEqual(parsed.embedTitle, "Deploy");
	assert.strictEqual(parsed.embedColor, "#bb9af7");
	assert.deepStrictEqual(parsed.fields, [
		{ name: "env", value: "prod" },
		{ name: "url", value: "https://a.com?x=1" },
	]);
	assert.strictEqual(parsed.retry, 3);
	assert.strictEqual(parsed.dryRun, true);
	assert.strictEqual(parsed.noColor, true);

	// HOOKSHOT_URL fallback
	const fromEnvMsg = parseArgs(["from env"], { HOOKSHOT_URL: "https://ntfy.sh/test" });
	assert.strictEqual(fromEnvMsg.url, "https://ntfy.sh/test");
	assert.strictEqual(fromEnvMsg.message, "from env");

	const fromEnvStdin = parseArgs([], { HOOKSHOT_URL: "https://ntfy.sh/test" });
	assert.strictEqual(fromEnvStdin.url, "https://ntfy.sh/test");
	assert.strictEqual(fromEnvStdin.message, null);

	const explicitOverridesEnv = parseArgs(["https://example.com/override", "msg"], {
		HOOKSHOT_URL: "https://ntfy.sh/test",
	});
	assert.strictEqual(explicitOverridesEnv.url, "https://example.com/override");
	assert.strictEqual(explicitOverridesEnv.message, "msg");

	assert.throws(() => parseArgs(["--field", "broken"]), /invalid --field/);
	assert.throws(() => parseArgs(["--retry", "abc"]), /invalid --retry/);
	assert.throws(() => parseArgs(["--wat"]), /unknown option/);
}

async function testLocalHttpServerAllPayloads() {
	const received = [];
	await withServer(
		(req, res) => {
			let body = "";
			req.on("data", (c) => (body += c));
			req.on("end", () => {
				received.push({
					method: req.method,
					path: req.url,
					headers: req.headers,
					json: JSON.parse(body),
				});
				res.writeHead(204);
				res.end();
			});
		},
		async (baseUrl) => {
			const cases = [
				{
					platform: "discord",
					path: "/api/webhooks/1/2",
					payload: buildPayload("discord", {
						message: "discord msg",
						embedTitle: "D",
						embedColor: "#bb9af7",
						fields: [{ name: "env", value: "prod" }],
					}),
				},
				{
					platform: "slack",
					path: "/services/T/B/X",
					payload: buildPayload("slack", {
						message: "slack msg",
						embedTitle: "S",
						fields: [{ name: "env", value: "prod" }],
					}),
				},
				{
					platform: "mattermost",
					path: "/hooks/mm123",
					payload: buildPayload("mattermost", {
						message: "mm msg",
						username: "mmbot",
						fields: [{ name: "svc", value: "api" }],
					}),
				},
				{
					platform: "ntfy",
					path: "/deploys",
					payload: buildPayload("ntfy", {
						message: "ntfy msg",
						topic: "deploys",
						embedTitle: "Release",
						fields: [{ name: "tag", value: "v1.4" }],
					}),
				},
				{
					platform: "generic",
					path: "/webhook",
					payload: buildPayload("generic", {
						message: "generic msg",
						fields: [{ name: "k", value: "v" }],
					}),
				},
			];

			for (const c of cases) {
				const res = await sendWebhook(`${baseUrl}${c.path}`, c.payload);
				assert.strictEqual(res.status, 204);
			}

			assert.strictEqual(received.length, 5);
			for (let i = 0; i < cases.length; i++) {
				assert.strictEqual(received[i].method, "POST");
				assert.strictEqual(received[i].path, cases[i].path);
				assert.strictEqual(received[i].headers["content-type"], "application/json");
				assert.strictEqual(received[i].headers["user-agent"], `hookshot/${PKG_VERSION}`);
				assert.deepStrictEqual(received[i].json, cases[i].payload);
			}

			// CLI real HTTP send for Mattermost path detection + generic + HOOKSHOT_URL + stdin
			const mmRes = await runCli([
				`${baseUrl}/hooks/ci-alerts`,
				"CLI mattermost",
				"--field",
				"env=prod",
				"--no-color",
			]);
			assert.strictEqual(mmRes.code, 0);
			assert.match(mmRes.stdout, /sent \(mattermost, 204\)/);
			assert.deepStrictEqual(received[5].json, {
				attachments: [
					{
						text: "CLI mattermost",
						fields: [{ title: "env", value: "prod", short: true }],
					},
				],
			});

			const envRes = await runCli(["--field", "mode=env", "--no-color"], {
				env: { HOOKSHOT_URL: `${baseUrl}/custom` },
				stdin: "piped message\n",
			});
			assert.strictEqual(envRes.code, 0);
			assert.match(envRes.stdout, /sent \(generic, 204\)/);
			assert.deepStrictEqual(received[6].json, {
				message: "piped message",
				fields: { mode: "env" },
			});
		}
	);
}

async function testRetriesOn429And5xx() {
	let hits = 0;
	await withServer(
		(req, res) => {
			hits++;
			req.resume();
			req.on("end", () => {
				if (hits === 1) {
					res.writeHead(429, { "Retry-After": "0.01" });
					res.end("rate limited");
				} else if (hits === 2) {
					res.writeHead(503);
					res.end("unavailable");
				} else {
					res.writeHead(200);
					res.end('{"ok":true}');
				}
			});
		},
		async (baseUrl) => {
			const res = await sendWebhook(
				`${baseUrl}/retry-test`,
				{ message: "retry me" },
				{ retries: 3, baseDelayMs: 10 }
			);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(res.attempts, 3);
			assert.strictEqual(hits, 3);
		}
	);

	// Exhausted retries on 500
	let failHits = 0;
	await withServer(
		(req, res) => {
			failHits++;
			req.resume();
			req.on("end", () => {
				res.writeHead(500);
				res.end("internal error");
			});
		},
		async (baseUrl) => {
			const res = await sendWebhook(
				`${baseUrl}/fail`,
				{ message: "fail" },
				{ retries: 2, baseDelayMs: 5 }
			);
			assert.strictEqual(res.status, 500);
			assert.strictEqual(res.attempts, 3);
			assert.strictEqual(failHits, 3);
		}
	);

	// Non-retryable 400 stops immediately
	let badHits = 0;
	await withServer(
		(req, res) => {
			badHits++;
			req.resume();
			req.on("end", () => {
				res.writeHead(400);
				res.end("bad request");
			});
		},
		async (baseUrl) => {
			const res = await sendWebhook(
				`${baseUrl}/bad`,
				{ message: "bad" },
				{ retries: 3, baseDelayMs: 5 }
			);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(res.attempts, 1);
			assert.strictEqual(badHits, 1);
		}
	);
}

async function testCliDryRunHelpVersionAndErrors() {
	const dryCases = [
		{
			url: "https://discord.com/api/webhooks/123/abc",
			args: [
				"Deploy v1.4 succeeded",
				"--embed-title",
				"Release",
				"--embed-color",
				"#9ece6a",
				"--field",
				"env=prod",
				"--field",
				"region=eu-west",
				"--username",
				"deployer",
				"--avatar",
				"https://example.com/a.png",
				"--dry-run",
				"--no-color",
			],
			expected: {
				username: "deployer",
				avatar_url: "https://example.com/a.png",
				embeds: [
					{
						description: "Deploy v1.4 succeeded",
						title: "Release",
						color: 10407530,
						fields: [
							{ name: "env", value: "prod", inline: true },
							{ name: "region", value: "eu-west", inline: true },
						],
					},
				],
			},
		},
		{
			url: "https://hooks.slack.com/services/T00/B00/xyz",
			args: ["Build passed", "--embed-title", "CI", "--field", "job=test", "--dry-run", "--no-color"],
			expected: {
				attachments: [
					{
						text: "Build passed",
						title: "CI",
						fields: [{ title: "job", value: "test", short: true }],
					},
				],
			},
		},
		{
			url: "https://chat.mattermost.example/hooks/xyz",
			args: ["Cache warmed", "--field", "nodes=3", "--dry-run", "--no-color"],
			expected: {
				attachments: [
					{
						text: "Cache warmed",
						fields: [{ title: "nodes", value: "3", short: true }],
					},
				],
			},
		},
		{
			url: "https://ntfy.sh/ops-deploys",
			args: ["Backup ok", "--embed-title", "Cron", "--field", "host=db1", "--dry-run", "--no-color"],
			expected: {
				topic: "ops-deploys",
				title: "Cron",
				message: "Backup ok\n\nhost: db1",
			},
		},
		{
			url: "https://example.com/webhook",
			args: ["Ping", "--field", "ok=true", "--dry-run", "--no-color"],
			expected: {
				message: "Ping",
				fields: { ok: "true" },
			},
		},
	];

	for (const tc of dryCases) {
		const res = await runCli([tc.url, ...tc.args]);
		assert.strictEqual(res.code, 0, res.stderr);
		assert.strictEqual(res.stdout.includes("\x1b["), false);
		assert.deepStrictEqual(JSON.parse(res.stdout), tc.expected);
	}

	// NO_COLOR disables ANSI even when FORCE_COLOR=1
	const noColorEnv = await runCli(
		["https://example.com/hook", "hi", "--dry-run"],
		{ env: { NO_COLOR: "1", FORCE_COLOR: "1" } }
	);
	assert.strictEqual(noColorEnv.code, 0);
	assert.strictEqual(noColorEnv.stdout.includes("\x1b["), false);

	// --help & --version
	const helpRes = await runCli(["--help"]);
	assert.strictEqual(helpRes.code, 0);
	assert.match(helpRes.stdout, /HOOKSHOT_URL/);
	assert.match(helpRes.stdout, /--retry/);

	const verRes = await runCli(["--version"]);
	assert.strictEqual(verRes.code, 0);
	assert.strictEqual(verRes.stdout.trim(), `hookshot v${PKG_VERSION}`);

	// Error cases
	const badUrl = await runCli(["not-a-url", "hi", "--no-color"]);
	assert.strictEqual(badUrl.code, 1);
	assert.match(badUrl.stderr, /invalid webhook URL/);

	const noMsg = await runCli(["https://example.com/hook", "--no-color"], { stdin: "" });
	assert.strictEqual(noMsg.code, 1);
	assert.match(noMsg.stderr, /no message given/);
}

async function main() {
	testDetectPlatform();
	testBuildPayloadAllPlatforms();
	testParseArgsAndEnv();
	await testLocalHttpServerAllPayloads();
	await testRetriesOn429And5xx();
	await testCliDryRunHelpVersionAndErrors();
	console.log("ok — all hookshot tests passed");
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
