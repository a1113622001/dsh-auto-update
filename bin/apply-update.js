#!/usr/bin/env node
/**
 * Detached apply helper for dsh-auto-update.
 *
 * Spawned by the host plugin from the harness's `process.on('exit')` handler
 * (detached, stdio ignored, unref'd) when a pending update exists. It:
 *
 *   1. reads the pending-update manifest in <updatesDir>,
 *   2. waits for the old harness process (manifest.pid) to actually exit,
 *   3. runs `npm install -g <tarball|@deepseek-ai/dsh@<version>>` (the running
 *      harness is gone, so Windows file locks are released),
 *   4. verifies the installed version, records the result in the history,
 *   5. optionally relaunches `dsh` with the original arguments.
 *
 * Usage: node apply-update.js <updatesDir>
 */

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const PENDING_FILE = "pending-update.json";
const RESULT_FILE = "update-result.json";
const HISTORY_FILE = "update-history.jsonl";
const MAX_WAIT_MS = 20 * 60 * 1000; // wait for the old harness this long
const INSTALL_TIMEOUT_MS = 15 * 60 * 1000;

const isWindows = () => process.platform === "win32";
const npmCommand = () => (isWindows() ? "npm.cmd" : "npm");

function log(message) {
	const line = `[apply-update ${new Date().toISOString()}] ${message}`;
	process.stderr.write(line + "\n");
	try {
		appendFileSync(join(process.argv[2] ?? ".", "apply.log"), line + "\n");
	} catch {
		/* ignore */
	}
}

function readManifest(updatesDir) {
	try {
		return JSON.parse(readFileSync(join(updatesDir, PENDING_FILE), "utf8"));
	} catch (error) {
		if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return null;
		throw error;
	}
}

function processAlive(pid) {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error?.code === "EPERM"; // exists but not ours
	}
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForParentExit(pid) {
	if (!processAlive(pid)) return true;
	log(`waiting for harness (pid ${pid}) to exit…`);
	const deadline = Date.now() + MAX_WAIT_MS;
	while (Date.now() < deadline) {
		await sleep(1000);
		if (!processAlive(pid)) {
			log("harness exited");
			return true;
		}
	}
	log(`harness (pid ${pid}) did not exit within ${MAX_WAIT_MS / 60000} minutes; aborting`);
	return false;
}

async function installWithNpm(target, installRoot) {
	const args = ["install", "-g", target, "--no-audit", "--no-fund"];
	// On Windows, `npm install -g` swaps the old directory out by renaming it
	// (EBUSY when any file is still locked). The harness that staged the update
	// is gone by now, but the OS can take a moment to release the native-module
	// file handles. Retrying on EBUSY/EPERM with a small backoff settles races
	// where the very first attempt lands while handles are still draining.
	const MAX_ATTEMPTS = 5;
	let last = null;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		log(`running: npm ${args.join(" ")} (attempt ${attempt}/${MAX_ATTEMPTS})`);
		const result = spawnSync(npmCommand(), args, {
			shell: isWindows(),
			windowsHide: true,
			encoding: "utf8",
			timeout: INSTALL_TIMEOUT_MS,
			maxBuffer: 16 * 1024 * 1024,
			cwd: installRoot,
		});
		const errText = `${result.stderr || ""} ${result.stdout || ""}`;
		const locked = /EBUSY|resource busy|errno -4082|EPERM|EACCES/.test(errText);
		last = result;
		if (result.status === 0 || !locked) return result;
		log(`npm hit a file-lock error (attempt ${attempt}); waiting ${8000 * attempt}ms for handles to drain…`);
		await sleep(8000 * attempt);
	}
	return last;
}


function readInstalledVersion(installRoot) {
	try {
		const pkg = JSON.parse(readFileSync(join(installRoot, "package.json"), "utf8"));
		return typeof pkg.version === "string" ? pkg.version : null;
	} catch {
		return null;
	}
}

function tail(text, max = 800) {
	const s = String(text ?? "");
	return s.length > max ? `…${s.slice(-max)}` : s;
}

function recordResult(updatesDir, entry) {
	try {
		mkdirSync(updatesDir, { recursive: true });
		appendFileSync(join(updatesDir, HISTORY_FILE), JSON.stringify(entry) + "\n", "utf8");
		writeFileSync(join(updatesDir, RESULT_FILE), JSON.stringify(entry, null, 2) + "\n", "utf8");
	} catch (error) {
		log(`failed to record result: ${error?.message ?? error}`);
	}
}

/** Resolve the relaunch command: the npm `dsh` shim next to the install, else PATH. */
function resolveRelaunch(manifest) {
	const args =
		Array.isArray(manifest.relaunchArgs) && manifest.relaunchArgs.length > 0
			? manifest.relaunchArgs
			: ["web"];
	if (typeof manifest.installRoot === "string" && manifest.installRoot.length > 0) {
		// installRoot = <prefix>/node_modules/@deepseek-ai/dsh → prefix is 3 dirnames up
		const prefix = dirname(dirname(dirname(manifest.installRoot)));
		const shim = join(prefix, isWindows() ? "dsh.cmd" : "dsh");
		if (existsSync(shim)) return { command: shim, args };
	}
	return { command: "dsh", args };
}

async function main() {
	const updatesDir = process.argv[2];
	if (!updatesDir) {
		process.stderr.write("usage: node apply-update.js <updatesDir>\n");
		return 1;
	}
	const manifest = readManifest(updatesDir);
	if (!manifest) {
		log("no pending update manifest");
		return 0;
	}
	log(`pending update: ${manifest.from} → ${manifest.to} (${manifest.package})`);
	if (!manifest.installRoot || !existsSync(join(manifest.installRoot, "package.json"))) {
		log(`install root missing or invalid: ${manifest.installRoot}`);
		return 1;
	}
	if (!(await waitForParentExit(manifest.pid))) return 1;

	// Give the OS a moment to fully release the leaving process's file handles
	// on Windows before npm tries to rename the install directory.
	await sleep(1500);

	const tarball =
		typeof manifest.tarball === "string" && existsSync(manifest.tarball) ? manifest.tarball : null;
	const target = tarball ?? `${manifest.package}@${manifest.to}`;
	const result = await installWithNpm(target, manifest.installRoot);

	const installed = readInstalledVersion(manifest.installRoot);
	const ok = result.status === 0 && installed === manifest.to;
	const entry = {
		at: new Date().toISOString(),
		from: manifest.from,
		to: manifest.to,
		ok,
		installed,
		error: ok
			? null
			: tail(result.stderr || result.stdout, 800) || `npm exited with code ${result.status}`,
		npmStatus: result.status,
		source: tarball ? "tarball" : "registry",
	};
	recordResult(updatesDir, entry);
	log(`result: ${JSON.stringify(entry)}`);
	if (!ok) return 1;

	try {
		renameSync(join(updatesDir, PENDING_FILE), join(updatesDir, `applied-${Date.now()}.json`));
	} catch (error) {
		log(`manifest cleanup failed: ${error?.message ?? error}`);
	}

	if (manifest.relaunch) {
		const relaunch = resolveRelaunch(manifest);
		log(`relaunching: ${relaunch.command} ${relaunch.args.join(" ")}`);
		try {
			const child = spawn(relaunch.command, relaunch.args, {
				detached: true,
				stdio: "ignore",
				shell: isWindows(),
				windowsHide: true,
			});
			child.unref();
		} catch (error) {
			log(`relaunch failed: ${error?.message ?? error}`);
		}
	} else {
		log("update applied; start the harness manually (dsh web) to use the new version");
	}
	return 0;
}

main().then(
	(code) => process.exit(code),
	(error) => {
		log(`fatal: ${error?.message ?? error}`);
		process.exit(1);
	},
);
