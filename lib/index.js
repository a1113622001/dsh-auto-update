/**
 * dsh-auto-update — DeepSeek Harness (cordis) plugin that updates the harness
 * itself.
 *
 * What it does:
 *  1. On start (and periodically) resolves the version behind the configured
 *     npm dist-tag (`npm view @deepseek-ai/dsh@<distTag> version`) and compares
 *     it with the installed version (semver).
 *  2. When a newer version exists and `autoStage` is on, it downloads the
 *     exact tarball (`npm pack`) and writes a pending-update manifest under
 *     `$DSH_HOME/updates/`. Nothing touches the live installation yet.
 *  3. When the harness exits (`process.on('exit')`), it spawns a detached
 *     helper (`bin/apply-update.js`) that waits for this process to die, runs
 *     `npm install -g <tarball>`, verifies the new version, and optionally
 *     relaunches `dsh` with the original arguments.
 *  4. A small browser panel (client half) shows the status and offers
 *     "check now" and "update & restart now", wired through a loopback-only
 *     HTTP channel mounted on the web server (`/auto-update`).
 *
 * Loader entry (web profile `cordis.patch.yml`):
 * ```yaml
 * - insert:
 *     - id: auto-update
 *       name: 'dsh-auto-update'
 *       config:
 *         distTag: latest
 *         checkIntervalMinutes: 240
 *         autoStage: true
 *         applyOnExit: true
 *         relaunch: false
 * ```
 *
 * The update is applied only after the harness process has exited, because on
 * Windows the running process locks native addon files (sharp, koffi, node-pty)
 * that `npm install -g` would need to replace.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Service } from "@deepseek-ai/cordis";
import z from "@deepseek-ai/schemastery";
import {
	PACKAGE_NAME,
	clearManifest,
	discoverInstall,
	fetchLatestVersion,
	helperExists,
	isContainer,
	isNewerVersion,
	readLastHistory,
	readManifest,
	readManifestSync,
	readVersionFromInstall,
	stageUpdate,
	writeManifest,
} from "./updater.js";

/** Updates live here by default; override with `config.updateDir`. */
function defaultUpdatesDir() {
	return join(process.env.DSH_HOME || join(homedir(), ".dsh"), "updates");
}

/**
 * HTTP prefix the browser panel talks to. It is deliberately NOT under
 * `/plugins/`, which the harness already owns for client-module delivery.
 */
const RPC_CHANNEL_PATH = "/auto-update";

/** Cap for one channel request body; every payload here is a tiny JSON object. */
const MAX_BODY_BYTES = 64 * 1024;

/** Collect one request body as UTF-8 text, rejecting oversized payloads. */
function readRequestBody(req, limit = MAX_BODY_BYTES) {
	return new Promise((resolvePromise, rejectPromise) => {
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > limit) {
				rejectPromise(new Error(`request body exceeds ${limit} bytes`));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => resolvePromise(Buffer.concat(chunks).toString("utf8")));
		req.on("error", rejectPromise);
	});
}

export default class AutoUpdateService extends Service {
	// `webServer` is load-bearing: the panel channel is an ordinary HTTP route.
	// (The old `ctx.connection.rpc.handle()` path is unusable on dsh >= 0.1.5 —
	// it throws `cannot get property "webServer" without inject` from inside the
	// connection service, so the channel silently never registered.)
	static inject = ["connection", "webServer"];

	static Config = z.object({
		/** npm dist-tag to track (e.g. `latest`, `next`). */
		distTag: z.string().default("latest"),
		/** npm registry override; empty = use the user's configured registry. */
		registry: z.string().default(""),
		/** Run one version check when the plugin starts. */
		checkOnStart: z.boolean().default(true),
		/** Periodic check interval in minutes; 0 disables the interval. */
		checkIntervalMinutes: z.number().min(0).default(240),
		/** Automatically download and stage an update when one is found. */
		autoStage: z.boolean().default(true),
		/** Run the detached apply helper when the harness exits. */
		applyOnExit: z.boolean().default(true),
		/** Relaunch `dsh` with the original arguments after applying. */
		relaunch: z.boolean().default(false),
		/** Explicit harness install root; empty = auto-detect. */
		installRoot: z.string().default(""),
		/** Explicit update directory; empty = `$DSH_HOME/updates`. */
		updateDir: z.string().default(""),
	});

	constructor(ctx, config) {
		super(ctx, "autoUpdate");
		this.config = config;
		this.logger = ctx.logger("auto-update");
		this.updatesDir = config.updateDir ? resolve(config.updateDir) : defaultUpdatesDir();
		this.install = null;
		this._checkRunning = null;
		this._stageRunning = null;
		this._timer = null;
		this.state = {
			kind: null,
			installRoot: null,
			installed: null,
			distTag: config.distTag,
			latest: null,
			updateAvailable: false,
			checkState: "idle",
			lastCheckAt: null,
			lastError: null,
			staged: null,
			lastResult: null,
			inContainer: isContainer(),
		};

		if (this.state.inContainer) {
			this.logger.info("running inside container environment (self-update apply disabled; pull newer image to update)");
		}

		// Resolve the harness installation this process boots from.
		try {
			this.install = discoverInstall(config.installRoot);
			if (this.install) {
				this.state.kind = this.install.kind;
				this.state.installRoot = this.install.root;
				this.state.installed = readVersionFromInstall(this.install.root);
				if (!this.state.installed) {
					throw new Error(`cannot read version from ${this.install.root}`);
				}
				this.logger.info(
					"harness %s (%s) at %s — updates dir %s",
					this.state.installed,
					this.state.kind,
					this.install.root,
					this.updatesDir,
				);
			} else {
				this.state.lastError =
					"could not resolve the harness installation; set config.installRoot or run from an npm install (source checkouts are not auto-updatable)";
				this.logger.warn("%s", this.state.lastError);
			}
		} catch (error) {
			this.install = null;
			this.state.lastError = `install discovery failed: ${error?.message ?? error}`;
			this.logger.error("%s", this.state.lastError);
		}

		// Restore staged / history state across restarts.
		readManifest(this.updatesDir)
			.then(async (manifest) => {
				if (manifest && manifest.to) {
					// A pending manifest left by a previous instance (crash, or a
					// staged "update & restart" that never completed) records that
					// instance's pid. The apply helper waits on that pid; a stale one
					// makes it skip the wait and install while a live instance still
					// holds the Windows file locks (EBUSY). Rebind the manifest to
					// THIS process so the exit hook correctly serializes the apply.
					if (Number.isInteger(manifest.pid) && manifest.pid !== process.pid) {
						const oldPid = manifest.pid;
						manifest.pid = process.pid;
						try {
							await writeManifest(this.updatesDir, manifest);
						} catch (error) {
							this.logger.warn("failed to rebind pending update pid: %s", error?.message ?? error);
						}
						this.logger.info("rebound pending update pid %s → %s", oldPid, process.pid);
					}
					if (!(this.state.staged && this.state.staged.to === manifest.to)) {
						this.state.staged = manifest;
					}
					if (this.state.installed) {
						this.state.updateAvailable = isNewerVersion(manifest.to, this.state.installed);
					}
					this.logger.info(
						"resumed pending update: %s → %s (staged %s)",
						manifest.from,
						manifest.to,
						manifest.stagedAt,
					);
				}
			})
			.catch(() => {});
		readLastHistory(this.updatesDir)
			.then((entry) => {
				if (entry) this.state.lastResult = entry;
			})
			.catch(() => {});

		// Loopback-only HTTP channel consumed by the browser panel.
		this.registerChannel(ctx);

		// Apply the pending update on the way out of the process.
		this._onExit = () => {
			this.spawnApplyHelperOnExit();
		};
		process.on("exit", this._onExit);
		ctx.on("dispose", () => {
			process.removeListener("exit", this._onExit);
			if (this._timer) clearInterval(this._timer);
		});

		// Startup check + periodic checks. Never block boot; never crash the harness.
		if (config.checkOnStart && this.install) {
			queueMicrotask(() => {
				this.check().catch((error) => {
					this.logger.warn("startup version check failed: %s", error?.message ?? error);
				});
			});
		}
		if (config.checkIntervalMinutes > 0 && this.install) {
			this._timer = setInterval(() => {
				this.check().catch((error) => {
					this.logger.warn("periodic version check failed: %s", error?.message ?? error);
				});
			}, config.checkIntervalMinutes * 60_000);
		}
	}

	/**
	 * Publish the panel channel as a `webServer` prefix route.
	 *
	 * The route is registered through `ctx.effect` so it is torn down with the
	 * plugin fiber. `webServer` is read once here (its inject is already
	 * satisfied by `static inject`) rather than inside the effect body, so the
	 * registration cannot trip the cordis "without inject" guard.
	 */
	registerChannel(ctx) {
		try {
			const webServer = ctx.webServer;
			ctx.effect(
				() =>
					webServer.register({
						kind: "prefix",
						path: RPC_CHANNEL_PATH,
						handler: (req, res) => this.handleHttp(req, res),
					}),
				"auto-update: panel channel",
			);
			this.logger.info("panel channel mounted at %s", RPC_CHANNEL_PATH);
		} catch (error) {
			this.logger.error("failed to register %s route: %s", RPC_CHANNEL_PATH, error?.message ?? error);
		}
	}

	/**
	 * Host/Origin + browser-session fence, reusing the connection service's own
	 * policy. When `connection` is unreachable the request is allowed through:
	 * the route only ever listens on loopback, and a hard failure here would
	 * take the panel down for no security gain.
	 */
	rejectUntrusted(req) {
		try {
			const connection = this.ctx.connection;
			if (connection && typeof connection.requestRejection === "function") {
				return connection.requestRejection(req);
			}
		} catch {
			/* connection unavailable — fall through */
		}
		return undefined;
	}

	/** One HTTP request on the panel channel: decode, dispatch, answer. */
	async handleHttp(req, res) {
		const send = (status, body) => {
			res.writeHead(status, {
				"content-type": "application/json; charset=utf-8",
				"cache-control": "no-store",
			});
			res.end(JSON.stringify(body));
		};
		const fail = (rpcId, code, message) =>
			send(200, { type: "server-response", rpcId, result: { ok: false, error: { code, message, details: {} } } });

		const rejection = this.rejectUntrusted(req);
		if (rejection !== undefined) {
			res.writeHead(rejection, { "content-type": "text/plain; charset=utf-8" });
			res.end(rejection === 401 ? "unauthorized" : "forbidden");
			return;
		}

		if (req.method !== "POST") {
			res.writeHead(405, { "content-type": "text/plain; charset=utf-8", allow: "POST" });
			res.end("method not allowed");
			return;
		}

		let endpoint = "";
		try {
			const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
			if (pathname.startsWith(`${RPC_CHANNEL_PATH}/`)) {
				endpoint = decodeURIComponent(pathname.slice(RPC_CHANNEL_PATH.length + 1));
			}
		} catch {
			/* malformed url — handled as an unknown endpoint below */
		}

		let body;
		try {
			body = JSON.parse(await readRequestBody(req));
		} catch (error) {
			fail(null, "bad-request", `request body is not valid JSON: ${error?.message ?? error}`);
			return;
		}

		const rpcId = typeof body?.rpcId === "string" ? body.rpcId : null;
		const method = typeof body?.method === "string" && body.method.length > 0 ? body.method : endpoint;
		const result = await this.handleRpc(method, body?.payload);
		send(200, { type: "server-response", rpcId, result });
	}

	/** RPC dispatch; every branch returns `{ ok, ... }` or `{ ok: false, error }`. */
	async handleRpc(endpoint, payload, signal) {
		try {
			switch (endpoint) {
				case "status":
					return { ok: true, status: this.publicStatus() };
				case "check":
					await this.check();
					return { ok: true, status: this.publicStatus() };
				case "stage": {
					const staged = await this.stageNow();
					return { ok: true, status: this.publicStatus(), staged: Boolean(staged) };
				}
				case "cancel":
					await this.cancelStage();
					return { ok: true, status: this.publicStatus() };
				case "applyRestart": {
					const result = await this.applyAndRestart();
					return { ok: true, status: this.publicStatus(), applied: result };
				}
				default:
					return {
						ok: false,
						error: { code: "not-found", message: `unknown autoUpdate endpoint: ${endpoint}`, details: {} },
					};
			}
		} catch (error) {
			this.logger.error("rpc %s failed: %s", endpoint, error?.message ?? error);
			return {
				ok: false,
				error: { code: "internal", message: String(error?.message ?? error), details: {} },
			};
		}
	}

	/** Serialized status for the client panel and logs. */
	publicStatus() {
		const staged = this.state.staged
			? {
					from: this.state.staged.from,
					to: this.state.staged.to,
					stagedAt: this.state.staged.stagedAt,
					relaunch: Boolean(this.state.staged.relaunch),
					applyOnExit: this.state.staged.applyOnExit !== false,
				}
			: null;
		return {
			package: PACKAGE_NAME,
			kind: this.state.kind,
			installRoot: this.state.installRoot,
			installed: this.state.installed,
			distTag: this.state.distTag,
			latest: this.state.latest,
			updateAvailable: this.state.updateAvailable,
			checkState: this.state.checkState,
			lastCheckAt: this.state.lastCheckAt,
			lastError: this.state.lastError,
			staged,
			applyOnExit: this.config.applyOnExit,
			relaunch: this.config.relaunch,
			lastResult: this.state.lastResult,
			inContainer: Boolean(this.state.inContainer),
		};
	}

	/** Check the registry for a newer version; auto-stages when configured. */
	async check() {
		if (this._checkRunning) return this._checkRunning;
		const run = (async () => {
			this.state.checkState = "checking";
			this.state.lastCheckAt = new Date().toISOString();
			try {
				if (!this.install) throw new Error("harness install is not resolvable");
				const latest = await fetchLatestVersion({
					distTag: this.config.distTag,
					registry: this.config.registry,
				});
				this.state.latest = latest;
				this.state.updateAvailable = isNewerVersion(latest, this.state.installed);
				this.state.checkState = "done";
				this.state.lastError = null;
				this.logger.info(
					"version check: installed %s, %s → %s (%s)",
					this.state.installed,
					this.config.distTag,
					latest,
					this.state.updateAvailable ? "update available" : "up to date",
				);
				if (this.state.updateAvailable && !this.state.inContainer) {
					const staged = await readManifest(this.updatesDir);
					if (staged && staged.to === latest) {
						this.state.staged = staged;
					} else if (this.config.autoStage) {
						await this.stageNow(latest);
					}
				} else {
					this.state.staged = null;
				}
				return this.state;
			} catch (error) {
				this.state.checkState = "error";
				this.state.lastError = String(error?.message ?? error);
				this.logger.warn("version check failed: %s", this.state.lastError);
				throw error;
			} finally {
				this._checkRunning = null;
			}
		})();
		this._checkRunning = run;
		return run;
	}

	/** Download and stage an update for `version` (defaults to the latest found). */
	async stageNow(versionArg) {
		if (this.state.inContainer) {
			this.logger.info("stage skipped: running inside container environment");
			return null;
		}
		if (this._stageRunning) return this._stageRunning;
		const run = (async () => {
			if (!this.install) throw new Error("harness install is not resolvable");
			const version = versionArg ?? this.state.latest;
			if (!version) throw new Error("no target version to stage — run a check first");
			if (!isNewerVersion(version, this.state.installed)) {
				this.logger.info("nothing to stage (%s is not newer than %s)", version, this.state.installed);
				return null;
			}
			const manifest = await stageUpdate({
				version,
				currentVersion: this.state.installed,
				distTag: this.config.distTag,
				registry: this.config.registry,
				installRoot: this.install.root,
				updatesDir: this.updatesDir,
				relaunch: this.config.relaunch,
				relaunchArgs: process.argv.slice(2),
				pid: process.pid,
				applyOnExit: this.config.applyOnExit,
			});
			this.state.staged = manifest;
			this.state.updateAvailable = true;
			this.logger.info(
				"update staged: %s → %s (tarball %s) — will apply on harness exit",
				this.state.installed,
				manifest.to,
				manifest.tarball,
			);
			return manifest;
		})();
		this._stageRunning = run;
		return run;
	}

	/** Discard a staged update. */
	async cancelStage() {
		await clearManifest(this.updatesDir);
		this.state.staged = null;
		this.logger.info("pending update cancelled");
	}

	/**
	 * Stage (if needed), mark the manifest for relaunch, then exit the process
	 * so the exit hook spawns the apply helper. Returns before the exit so the
	 * RPC response can flush to the browser.
	 */
	async applyAndRestart() {
		if (this.state.inContainer) {
			return {
				restarted: false,
				reason: "in-container",
				message: "当前运行于容器环境中，请直接拉取最新镜像更新 (docker pull / container restart)",
			};
		}
		if (!this.install) throw new Error("harness install is not resolvable");
		await this.check();
		let manifest = await readManifest(this.updatesDir);
		if (!manifest && this.state.updateAvailable && this.state.latest) {
			manifest = await this.stageNow(this.state.latest);
		}
		if (!manifest) {
			return { restarted: false, reason: "no-update", message: "no update available" };
		}
		manifest.relaunch = true;
		manifest.relaunchArgs = process.argv.slice(2);
		// The helper waits for `pid` to actually exit before touching the live
		// installation. `manifest.pid` is written at stage time, but by the time
		// "update & restart" is triggered the staging instance is long gone. If we
		// leave the stale pid, the helper skips the wait and runs `npm install -g`
		// while THIS process is still shutting down, which on Windows leaves the
		// native-module files locked and npm fails with EBUSY on every attempt.
		// Bind the manifest to the process that is about to exit instead.
		manifest.pid = process.pid;
		await writeManifest(this.updatesDir, manifest);
		this.state.staged = manifest;
		this.logger.info(
			"apply-and-restart: scheduling exit to apply %s → %s",
			this.state.installed,
			manifest.to,
		);
		setTimeout(() => {
			try {
				process.exit(0);
			} catch (error) {
				/* ignore */
			}
		}, 800);
		return {
			restarted: true,
			from: this.state.installed,
			to: manifest.to,
			message: "harness is restarting to apply the update",
		};
	}

	/** Spawn the detached apply helper from the process 'exit' event (sync only). */
	spawnApplyHelperOnExit() {
		if (this.state.inContainer) return;
		try {
			const manifest = readManifestSync(this.updatesDir);
			if (!manifest) return;
			if (manifest.applyOnExit === false) {
				this.logger.info(
					"pending update %s → %s not applied at exit (applyOnExit=false)",
					manifest.from,
					manifest.to,
				);
				return;
			}
			if (!helperExists(manifest)) {
				this.logger.error("apply helper missing or stale: %s", manifest.helper);
				return;
			}
			this.logger.info("spawning detached apply helper (%s → %s)", manifest.from, manifest.to);
			const child = spawn(process.execPath, [manifest.helper, this.updatesDir], {
				detached: true,
				stdio: "ignore",
				windowsHide: true,
			});
			child.unref();
		} catch (error) {
			this.logger.error("failed to spawn apply helper: %s", error?.message ?? error);
		}
	}
}

export { AutoUpdateService };
