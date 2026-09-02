window.__ModuleLoader__.load({
	id: "dsh-auto-update",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		// dsh-i18n local patch: UI copy now follows the app locale (zh / en / nl);
		// the panel subscribes to the locale service and re-renders live on switch.
		const COPY = {
			zh: {
				"pill.label": "检查更新",
				"panel.title": "Harness 更新",
				"row.installed": "当前版本",
				"row.latest": "最新版本",
				"expand": "展开更新面板",
				"collapse": "收起更新面板",
				"status.notConnected": "未连接",
				"status.checking": "正在检查更新…",
				"status.checkFailed": "检查失败: {error}",
				"status.available": "发现更新 {from} → {to}",
				"status.staged": "发现更新 {from} → {to}，已暂存，重启后生效",
				"status.latest": "已是最新（{version}）",
				"status.unknownError": "未知错误",
				"status.notChecked": "未检查",
				"status.lastFailed": "上次更新失败: {error}",
				"msg.fetchFailed": "状态获取失败: {error}",
				"msg.actFailed": "{endpoint} 失败",
				"msg.done": "完成",
				"msg.restarting": "正在重启 harness…",
				"msg.requestFailed": "请求失败: {error}",
				"msg.checkDone": "检查完成",
				"msg.cancelDone": "已取消暂存",
				"confirm.applyRestart": "立即下载并重启 harness 以应用更新？页面会短暂断开，随后自动恢复。",
				"btn.check": "检查更新",
				"btn.applyRestart": "更新并重启",
				"btn.cancelStaged": "取消暂存",
				"pill.title.hasUpdate": "发现更新 {from} → {to}，点击展开"
			},
			en: {
				"pill.label": "Check for updates",
				"panel.title": "Harness update",
				"row.installed": "Installed",
				"row.latest": "Latest",
				"expand": "Expand update panel",
				"collapse": "Collapse update panel",
				"status.notConnected": "Not connected",
				"status.checking": "Checking for updates…",
				"status.checkFailed": "Check failed: {error}",
				"status.available": "Update available {from} → {to}",
				"status.staged": "Update available {from} → {to}; staged, effective after restart",
				"status.latest": "Up to date ({version})",
				"status.unknownError": "Unknown error",
				"status.notChecked": "Not checked",
				"status.lastFailed": "Last update failed: {error}",
				"msg.fetchFailed": "Failed to fetch status: {error}",
				"msg.actFailed": "{endpoint} failed",
				"msg.done": "Done",
				"msg.restarting": "Restarting harness…",
				"msg.requestFailed": "Request failed: {error}",
				"msg.checkDone": "Check complete",
				"msg.cancelDone": "Staging cancelled",
				"msg.actFallbackDone": "Done",
				"confirm.applyRestart": "Download now and restart harness to apply the update? The page will disconnect briefly and recover automatically.",
				"btn.check": "Check for updates",
				"btn.applyRestart": "Update and restart",
				"btn.cancelStaged": "Cancel staging",
				"pill.title.hasUpdate": "Update available {from} → {to}; click to expand"
			},
			nl: {
				"pill.label": "Controleren op updates",
				"panel.title": "Harness-update",
				"row.installed": "Geïnstalleerd",
				"row.latest": "Nieuwste",
				"expand": "Updatepaneel uitklappen",
				"collapse": "Updatepaneel inklappen",
				"status.notConnected": "Niet verbonden",
				"status.checking": "Controleren op updates…",
				"status.checkFailed": "Controle mislukt: {error}",
				"status.available": "Update beschikbaar {from} → {to}",
				"status.staged": "Update beschikbaar {from} → {to}; klaargezet, actief na herstart",
				"status.latest": "Al up-to-date ({version})",
				"status.unknownError": "Onbekende fout",
				"status.notChecked": "Niet gecontroleerd",
				"status.lastFailed": "Vorige update mislukt: {error}",
				"msg.fetchFailed": "Status ophalen mislukt: {error}",
				"msg.actFailed": "{endpoint} mislukt",
				"msg.done": "Klaar",
				"msg.restarting": "Harness opnieuw starten…",
				"msg.requestFailed": "Aanvraag mislukt: {error}",
				"msg.checkDone": "Controle voltooid",
				"msg.cancelDone": "Klaarzetten geannuleerd",
				"confirm.applyRestart": "Nu downloaden en harness opnieuw starten om de update toe te passen? De pagina wordt kort onderbroken en herstelt daarna automatisch.",
				"btn.check": "Controleren op updates",
				"btn.applyRestart": "Bijwerken en herstarten",
				"btn.cancelStaged": "Klaarzetten annuleren",
				"pill.title.hasUpdate": "Update beschikbaar {from} → {to}; klik om uit te klappen"
			}
		};
		const FALLBACK = "en";
		function trOf(localeId, key, params) {
			const dict = COPY[localeId] ?? COPY[FALLBACK];
			let text = dict[key] ?? COPY[FALLBACK][key] ?? key;
			if (params) for (const name of Object.keys(params)) text = text.replaceAll("{" + name + "}", String(params[name]));
			return text;
		}
		//#region styles
		/**
		* Bottom-right overlay card. Registered into the frame-wide `shell.overlay`
		* layer (absolute, inset 0, click-through); the card opts back into pointer
		* events. Theme tokens come from the presenter stylesheets (--dsw-*), with
		* literals as fallbacks — same convention as the shipped panels.
		*/
		const cssId = "dsh-auto-update/panel.css";
		const css = ".dau-root{position:absolute;right:12px;bottom:12px;width:280px;z-index:5;pointer-events:auto;box-sizing:border-box;background:var(--dsw-specific-menu,#ffffff);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));border-radius:12px;box-shadow:var(--dsw-shadow-lv3,0 6px 24px rgba(0,0,0,.15));font-family:var(--dsw-font-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary,#1f2329);overflow:hidden}.dau-header{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.15))}.dau-title{font-weight:600;font-size:12px;flex:none}.dau-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#8a919f)}.dau-dot.dau-dot-new{background:#22c55e}.dau-dot.dau-dot-warn{background:#f59e0b}.dau-dot.dau-dot-err{background:#ef4444}.dau-toggle{flex:none;margin-left:auto;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8a919f);cursor:pointer;font-size:12px;line-height:14px;padding:1px 3px;border-radius:4px}.dau-toggle:hover{color:var(--dsw-alias-label-primary,#1f2329)}.dau-body{padding:6px 10px 8px;display:flex;flex-direction:column;gap:3px}.dau-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.dau-label{color:var(--dsw-alias-label-secondary,#565e6c);flex:none}.dau-value{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Consolas,monospace);font-variant-numeric:tabular-nums;text-align:right;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dau-note{color:var(--dsw-alias-label-tertiary,#8a919f);font-size:11px;margin-top:2px;word-break:break-word}.dau-actions{display:flex;gap:6px;margin-top:5px;flex-wrap:wrap}.dau-btn{flex:none;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-specific-menu,#ffffff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:6px;padding:3px 9px;font-size:12px;line-height:18px;cursor:pointer}.dau-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l1,rgba(127,127,127,.35))}.dau-btn:disabled{opacity:.55;cursor:default}.dau-btn-primary{background:var(--dsw-alias-state-business-primary,#4f6bfa);border-color:var(--dsw-alias-state-business-primary,#4f6bfa);color:#fff}.dau-btn-danger{background:var(--dsw-alias-state-danger,#ef4444);border-color:var(--dsw-alias-state-danger,#ef4444);color:#fff}.dau-pill{position:absolute;right:12px;bottom:12px;z-index:6;pointer-events:auto;display:inline-flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-specific-menu,#ffffff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:999px;padding:6px 12px;font-family:var(--dsw-font-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif);font-size:12px;line-height:18px;cursor:pointer;box-shadow:var(--dsw-shadow-lv3,0 6px 24px rgba(0,0,0,.15))}.dau-pill:hover{border-color:var(--dsw-alias-border-l1,rgba(127,127,127,.35))}";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(cssId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-auto-update";
			tag.dataset.pluginCss = cssId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		//#endregion
		//#region rpc
		/**
		* Loopback-only unary RPC to the host channel `/autoUpdate`, following the
		* connection protocol envelope ({type, rpcId, method, payload} →
		* {type, rpcId, result}).
		*/
		async function rpc(endpoint, payload) {
			const rpcId = typeof crypto !== "undefined" && crypto.randomUUID
				? crypto.randomUUID()
				: String(Date.now()) + "-" + Math.random().toString(36).slice(2);
			const response = await fetch(`/autoUpdate/${endpoint}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload: payload === void 0 ? {} : payload }),
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const full = await response.json();
			if (full.rpcId !== rpcId) throw new Error("rpcId mismatch");
			return full.result;
		}
		//#endregion
		//#region component
		/** Bottom-right overlay card showing harness update status + actions. */
		function AutoUpdatePanel(props) {
			const locale = props.locale;
			const [status, setStatus] = react.useState(null);
			const [busy, setBusy] = react.useState(false);
			const [message, setMessage] = react.useState(null);
			const [collapsed, setCollapsed] = react.useState(true);
			const [, setTick] = react.useState(0);
			react.useEffect(() => {
				if (!locale?.subscribe) return;
				return locale.subscribe(() => setTick((t) => t + 1));
			}, [locale]);
			const activeLocale = locale?.getLocale?.().active;
			const tr = (key, params) => trOf(activeLocale && COPY[activeLocale] ? activeLocale : FALLBACK, key, params);

			const refresh = react.useCallback(async () => {
				try {
					const r = await rpc("status");
					if (r && r.ok) setStatus(r.status);
				} catch (error) {
					setMessage(tr("msg.fetchFailed", { error: error && error.message ? error.message : String(error) }));
				}
				// eslint-disable-next-line react-hooks/exhaustive-deps
			}, []);

			react.useEffect(() => {
				refresh();
				const timer = setInterval(refresh, 30000);
				return () => clearInterval(timer);
			}, [refresh]);

			const act = react.useCallback(async (endpoint, doneText) => {
				if (busy) return;
				setBusy(true);
				setMessage(null);
				try {
					const r = await rpc(endpoint);
					if (!r || !r.ok) {
						setMessage((r && r.error && r.error.message) || tr("msg.actFailed", { endpoint }));
					} else {
						setMessage(doneText || tr("msg.done"));
						if (r.status) setStatus(r.status);
						if (r.applied && r.applied.restarted) setMessage(r.applied.message || tr("msg.restarting"));
					}
				} catch (error) {
					setMessage(tr("msg.requestFailed", { error: error && error.message ? error.message : String(error) }));
				} finally {
					setBusy(false);
				}
				// eslint-disable-next-line react-hooks/exhaustive-deps
			}, [busy]);

			const onApplyRestart = react.useCallback(() => {
				if (busy) return;
				const ok = typeof window !== "undefined" && window.confirm
					? window.confirm(tr("confirm.applyRestart"))
					: true;
				if (ok) act("applyRestart", tr("msg.restarting"));
				// eslint-disable-next-line react-hooks/exhaustive-deps
			}, [busy, act]);

			if (status === null && message === null) {
				return react.createElement("button", {
					type: "button",
					className: "dau-pill",
					title: tr("expand"),
					onClick: () => setCollapsed(false),
				}, react.createElement("span", { className: "dau-dot" }, ""), react.createElement("span", null, tr("pill.label")));
			}
			const dot = !status ? "dau-dot" : status.checkState === "error" ? "dau-dot dau-dot-err" : status.updateAvailable ? "dau-dot dau-dot-warn" : status.staged ? "dau-dot dau-dot-warn" : "dau-dot";
			const hasUpdate = Boolean(status && status.updateAvailable);
			const staged = Boolean(status && status.staged && status.staged.to);
			const close = react.createElement("button", {
				type: "button",
				className: "dau-toggle",
				title: collapsed ? tr("expand") : tr("collapse"),
				onClick: () => setCollapsed(!collapsed),
			}, collapsed ? "+" : "–");
			if (collapsed) {
				return react.createElement("button", {
					type: "button",
					className: "dau-pill",
					title: hasUpdate ? tr("pill.title.hasUpdate", { from: status.installed, to: status.latest }) : tr("expand"),
					onClick: () => setCollapsed(false),
				}, react.createElement("span", { className: dot }, ""), react.createElement("span", null, tr("pill.label")));
			}
			const statusLine = !status
				? tr("status.notConnected")
				: status.checkState === "checking"
					? tr("status.checking")
					: status.checkState === "error"
						? tr("status.checkFailed", { error: status.lastError || tr("status.unknownError") })
						: hasUpdate
							? staged
								? tr("status.staged", { from: status.installed, to: status.staged.to })
								: tr("status.available", { from: status.installed, to: status.latest })
							: status.latest
								? tr("status.latest", { version: status.latest })
								: tr("status.notChecked");
			const lastResult = status && status.lastResult && status.lastResult.ok === false
				? tr("status.lastFailed", { error: status.lastResult.error || tr("status.unknownError") })
				: null;
			const row = (label, value, title) => react.createElement("div", { className: "dau-row", title: title },
				react.createElement("span", { className: "dau-label" }, label),
				react.createElement("span", { className: "dau-value" }, value));
			return react.createElement("div", { className: "dau-root", "data-dsh-auto-update": true },
				react.createElement("div", { className: "dau-header" },
					react.createElement("span", { className: dot }, ""),
					react.createElement("span", { className: "dau-title" }, tr("panel.title")),
					close),
				react.createElement("div", { className: "dau-body" },
					row(tr("row.installed"), status ? status.installed || "—" : "—"),
					row(tr("row.latest"), status && status.latest ? status.latest : "—", status ? status.distTag + " dist-tag" : ""),
					react.createElement("div", { className: "dau-note" }, statusLine),
					lastResult === null ? null : react.createElement("div", { className: "dau-note" }, lastResult),
					message === null ? null : react.createElement("div", { className: "dau-note" }, message),
					react.createElement("div", { className: "dau-actions" },
						react.createElement("button", { type: "button", className: "dau-btn", disabled: busy, onClick: () => act("check", tr("msg.checkDone")) }, tr("btn.check")),
						hasUpdate || staged ? react.createElement("button", { type: "button", className: "dau-btn dau-btn-primary", disabled: busy, onClick: onApplyRestart }, tr("btn.applyRestart")) : null,
						staged ? react.createElement("button", { type: "button", className: "dau-btn dau-btn-danger", disabled: busy, onClick: () => act("cancel", tr("msg.cancelDone")) }, tr("btn.cancelStaged")) : null)));
		}
		//#endregion
		//#region entry
		/** Required services: slots (for the overlay registration) + locale. */
		const inject = ["slots", "locale"];
		/**
		* Client plugin body: register the update card into the frame-wide
		* `shell.overlay` layer (bottom-right). Additive — no shipped occupant is
		* replaced.
		*/
		function apply(ctx) {
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "auto-update",
				order: 0,
				inject: () => ({ locale: ctx.locale }),
			}, AutoUpdatePanel));
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
