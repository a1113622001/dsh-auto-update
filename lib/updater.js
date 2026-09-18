/**
 * Core logic of dsh-auto-update: harness-install discovery, semver comparison,
 * registry version check (via the npm CLI so the user's configured registry,
 * mirror and proxy settings are honored), staging of a pending update, and
 * manifest/history IO. Node builtins only — no external dependencies.
 *
 * The heavy lifting that can touch the live installation never happens here:
 * the actual `npm install -g` runs in the detached `bin/apply-update.js`
 * helper after the harness process has exited.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile, appendFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_NAME = "@deepseek-ai/dsh";
export const PENDING_FILE = "pending-update.json";
export const RESULT_FILE = "update-result.json";
export const HISTORY_FILE = "update-history.jsonl";

export const isWindows = () => process.platform === "win32";
export const npmCommand = () => (isWindows() ? "npm.cmd" : "npm");

/**
 * Detect whether this process is running inside a Docker/Kubernetes/Podman container.
 */
export function isContainer() {
	if (process.env.DSH_FORCE_CONTAINER === "1") return true;
	if (process.env.DSH_FORCE_CONTAINER === "0") return false;
	try {
		if (existsSync("/.dockerenv") || existsSync("/run/.containerenv")) return true;
		if (process.env.KUBERNETES_SERVICE_HOST) return true;
		if (existsSync("/proc/1/cgroup")) {
			const cgroup = readFileSync("/proc/1/cgroup", "utf8");
			if (/docker|kubepods|containerd|libpod/i.test(cgroup)) return true;
		}
	} catch {
		/* ignore fs read errors */
	}
	return false;
}

/**
 * Resolve the relaunch command executable and arguments for the given manifest across Windows and POSIX.
 */
export function resolveRelaunchCommand(manifest) {
	const args =
		Array.isArray(manifest?.relaunchArgs) && manifest.relaunchArgs.length > 0
			? manifest.relaunchArgs
			: ["web"];
	if (typeof manifest?.installRoot === "string" && manifest.installRoot.length > 0) {
		if (isWindows()) {
			// Windows: <prefix>/node_modules/@deepseek-ai/dsh -> <prefix>/dsh.cmd
			const prefix = dirname(dirname(dirname(resolve(manifest.installRoot))));
			const shim = join(prefix, "dsh.cmd");
			if (existsSync(shim)) return { command: shim, args };
		} else {
			// POSIX: <prefix>/lib/node_modules/@deepseek-ai/dsh -> <prefix>/bin/dsh
			// or <prefix>/node_modules/@deepseek-ai/dsh -> <prefix>/bin/dsh or <prefix>/dsh
			const root = resolve(manifest.installRoot);
			const p1 = dirname(dirname(root));
			const p2 = dirname(p1);
			const candidates = [
				join(p2, "bin", "dsh"),
				join(p1, "bin", "dsh"),
				join(p1, "dsh"),
				join(p2, "dsh"),
			];
			for (const cand of candidates) {
				if (existsSync(cand)) return { command: cand, args };
			}
		}
	}
	return { command: "dsh", args };
}

function tail(text, max = 500) {
	const s = String(text ?? "");
	return s.length > max ? `…${s.slice(-max)}` : s;
}

//#region semver (small subset: major.minor.patch[-pre][+build])
/** Parse a semver-ish string into comparable parts; null when malformed. */
export function parseVersion(value) {
	if (typeof value !== "string") return null;
	const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value.trim());
	if (!m) return null;
	return {
		major: Number(m[1]),
		minor: Number(m[2]),
		patch: Number(m[3]),
		pre: m[4] === undefined ? null : m[4].split("."),
	};
}

function compareIdentifiers(a, b) {
	const aNum = /^\d+$/.test(a);
	const bNum = /^\d+$/.test(b);
	if (aNum && bNum) return Number(a) - Number(b);
	if (aNum) return -1; // numeric identifiers sort below alphanumeric ones
	if (bNum) return 1;
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Compare two versions. Returns a negative/zero/positive number, or NaN when either is malformed. */
export function compareVersions(a, b) {
	const av = parseVersion(a);
	const bv = parseVersion(b);
	if (!av || !bv) return NaN;
	if (av.major !== bv.major) return av.major - bv.major;
	if (av.minor !== bv.minor) return av.minor - bv.minor;
	if (av.patch !== bv.patch) return av.patch - bv.patch;
	if (av.pre === null && bv.pre === null) return 0;
	if (av.pre === null) return 1; // release > prerelease
	if (bv.pre === null) return -1;
	const len = Math.max(av.pre.length, bv.pre.length);
	for (let i = 0; i < len; i++) {
		const x = av.pre[i];
		const y = bv.pre[i];
		if (x === undefined) return -1;
		if (y === undefined) return 1;
		const c = compareIdentifiers(x, y);
		if (c !== 0) return c;
	}
	return 0;
}

/** True when `candidate` is a strictly newer version than `current`. */
export function isNewerVersion(candidate, current) {
	const c = compareVersions(candidate, current);
	return Number.isFinite(c) && c > 0;
}
//#endregion

//#region install discovery
/** Whether `root` looks like a real @deepseek-ai/dsh npm installation. */
export function isDshInstall(root) {
	try {
		const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
		return pkg.name === PACKAGE_NAME && typeof pkg.version === "string" && pkg.version.length > 0;
	} catch {
		return false;
	}
}

/** Installed version at `root`, or null when `root` is not a dsh install. */
export function readVersionFromInstall(root) {
	try {
		const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
		return pkg.name === PACKAGE_NAME ? pkg.version : null;
	} catch {
		return null;
	}
}

/**
 * Locate the harness installation this process boots from.
 *
 * Strategy order:
 *  1. `config.installRoot` override (explicit).
 *  2. `process.argv[1]` — the npm shim launches `.../node_modules/@deepseek-ai/dsh/lib/bin.js`,
 *     so the install root is two levels up. This is the normal path for a
 *     globally installed `dsh`.
 *  3. Module resolution of `@deepseek-ai/dsh/package.json` (works when the
 *     profile's fallback node_modules exposes it).
 *  4. `npm root -g` (last resort).
 *
 * @returns {{root: string, kind: "npm"} | null} null when the harness is not
 * running from an npm installation (e.g. source checkout via `pnpm dsh`).
 */
export function discoverInstall(overrideRoot) {
	if (overrideRoot) {
		const root = resolve(overrideRoot);
		if (!isDshInstall(root)) {
			throw new Error(`configured installRoot is not a ${PACKAGE_NAME} install: ${root}`);
		}
		return { root, kind: "npm" };
	}
	const entry = process.argv[1];
	if (typeof entry === "string" && entry.length > 0) {
		try {
			const p = resolve(entry);
			const m = /^(.+[\\/])@deepseek-ai[\\/]dsh[\\/]lib[\\/]bin\.js$/i.exec(p);
			if (m) {
				const root = join(m[1], "@deepseek-ai", "dsh");
				if (isDshInstall(root)) return { root, kind: "npm" };
			}
		} catch {
			/* fall through */
		}
	}
	try {
		const require = createRequire(import.meta.url);
		const pkg = require.resolve(`${PACKAGE_NAME}/package.json`);
		const root = dirname(pkg);
		if (isDshInstall(root)) return { root, kind: "npm" };
	} catch {
		/* fall through */
	}
	try {
		const out = spawnSync(npmCommand(), ["root", "-g"], {
			encoding: "utf8",
			shell: isWindows(),
			windowsHide: true,
			timeout: 30000,
		});
		if (out.status === 0 && typeof out.stdout === "string" && out.stdout.trim().length > 0) {
			const root = join(out.stdout.trim(), ...PACKAGE_NAME.split("/"));
			if (isDshInstall(root)) return { root, kind: "npm" };
		}
	} catch {
		/* fall through */
	}
	return null;
}

/** npm prefix (the directory holding the `dsh` shim) for an install root. */
export function npmPrefixForInstall(installRoot) {
	// installRoot = <prefix>/node_modules/@deepseek-ai/dsh
	return dirname(dirname(dirname(resolve(installRoot))));
}
//#endregion

//#region npm CLI helpers
/** Run one npm command; resolves with its stdout/stderr, rejects on failure or timeout. */
export function runNpm(args, { timeoutMs = 90_000 } = {}) {
	return new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(npmCommand(), args, {
			shell: isWindows(),
			windowsHide: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => { stdout += chunk; });
		child.stderr.on("data", (chunk) => { stderr += chunk; });
		const timer = setTimeout(() => {
			try { child.kill(); } catch { /* ignore */ }
			rejectPromise(new Error(`npm ${args[0]} timed out after ${Math.round(timeoutMs / 1000)}s`));
		}, timeoutMs);
		child.on("error", (error) => {
			clearTimeout(timer);
			rejectPromise(error);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) {
				resolvePromise({ stdout, stderr, code });
			} else {
				rejectPromise(new Error(`npm ${args.join(" ")} failed (code ${code}): ${tail(stderr || stdout, 400)}`));
			}
		});
	});
}

/**
 * Resolve the version behind a dist-tag through `npm view`, honoring the
 * user's configured registry / mirror / proxy. `registry` (empty by default)
 * overrides the registry when set.
 */
export async function fetchLatestVersion({ distTag, registry }) {
	const args = ["view", `${PACKAGE_NAME}@${distTag}`, "version", "--json"];
	if (registry) args.push("--registry", registry);
	const out = await runNpm(args);
	const text = out.stdout.trim();
	if (!text) throw new Error(`npm view returned empty output for ${PACKAGE_NAME}@${distTag}`);
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch {
		parsed = text;
	}
	const version = typeof parsed === "string" ? parsed : parsed?.version ?? parsed?.[0];
	if (typeof version !== "string" || !parseVersion(version)) {
		throw new Error(`unexpected npm view output for ${PACKAGE_NAME}@${distTag}: ${tail(text, 200)}`);
	}
	return version;
}
//#endregion

//#region pending-update manifest
/** Read the pending-update manifest; null when none exists. */
export async function readManifest(updatesDir) {
	try {
		return JSON.parse(await readFile(join(updatesDir, PENDING_FILE), "utf8"));
	} catch (error) {
		if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
		throw error;
	}
}

/** Synchronous variant — needed from the process 'exit' handler. */
export function readManifestSync(updatesDir) {
	try {
		return JSON.parse(readFileSync(join(updatesDir, PENDING_FILE), "utf8"));
	} catch (error) {
		if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
		throw error;
	}
}

/** Atomically write the pending-update manifest. */
export async function writeManifest(updatesDir, manifest) {
	await mkdir(updatesDir, { recursive: true });
	const target = join(updatesDir, PENDING_FILE);
	const tmp = `${target}.tmp`;
	await writeFile(tmp, JSON.stringify(manifest, null, 2) + "\n", "utf8");
	await rename(tmp, target);
}

/** Archive (not delete) the pending manifest so it never races a reader. */
export async function clearManifest(updatesDir) {
	const target = join(updatesDir, PENDING_FILE);
	try {
		await rename(target, join(updatesDir, `pending-archived-${Date.now()}.json`));
	} catch (error) {
		if (!(error && (error.code === "ENOENT" || error.code === "ENOTDIR"))) throw error;
	}
}

/** Append one entry to the update history (JSONL). */
export async function appendHistory(updatesDir, entry) {
	await mkdir(updatesDir, { recursive: true });
	await appendFile(join(updatesDir, HISTORY_FILE), JSON.stringify(entry) + "\n", "utf8");
}

/** Read the last update-history entry; null when the history is empty. */
export async function readLastHistory(updatesDir) {
	try {
		const raw = await readFile(join(updatesDir, HISTORY_FILE), "utf8");
		const lines = raw.split("\n").filter((line) => line.trim().length > 0);
		return lines.length > 0 ? JSON.parse(lines[lines.length - 1]) : null;
	} catch (error) {
		if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
		throw error;
	}
}
//#endregion

//#region staging
/** Absolute path of the detached apply helper shipped with this plugin. */
export function helperScriptPath() {
	return join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "apply-update.js");
}

/**
 * Download the exact version's tarball (npm pack) and write a pending-update
 * manifest. Nothing touches the live installation here — the helper does the
 * `npm install -g` after the harness exits.
 */
export async function stageUpdate(options) {
	const {
		version,
		currentVersion,
		distTag,
		registry,
		installRoot,
		updatesDir,
		relaunch,
		relaunchArgs,
		pid,
		applyOnExit,
	} = options;
	await mkdir(updatesDir, { recursive: true });
	const packArgs = ["pack", `${PACKAGE_NAME}@${version}`, "--pack-destination", updatesDir, "--json"];
	if (registry) packArgs.push("--registry", registry);
	const out = await runNpm(packArgs, { timeoutMs: 5 * 60 * 1000 });
	let filename = null;
	try {
		const parsed = JSON.parse(out.stdout.trim());
		if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0]?.filename === "string") {
			filename = parsed[0].filename;
		}
	} catch {
		/* fall through */
	}
	if (!filename) throw new Error(`npm pack produced no tarball filename (stdout: ${tail(out.stdout, 200)})`);
	const tarball = join(updatesDir, filename);
	const manifest = {
		package: PACKAGE_NAME,
		from: currentVersion,
		to: version,
		distTag,
		stagedAt: new Date().toISOString(),
		installRoot,
		kind: "npm",
		relaunch: Boolean(relaunch),
		relaunchArgs: Array.isArray(relaunchArgs) ? relaunchArgs : [],
		tarball,
		pid: Number.isInteger(pid) ? pid : null,
		applyOnExit: applyOnExit !== false,
		helper: helperScriptPath(),
	};
	await writeManifest(updatesDir, manifest);
	return manifest;
}
//#endregion

/** Guard against an install helper missing or a stale path. */
export function helperExists(manifest) {
	return Boolean(manifest && typeof manifest.helper === "string" && existsSync(manifest.helper));
}
