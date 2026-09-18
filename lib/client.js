window.__ModuleLoader__.load({
	id: "dsh-auto-update",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		//#region styles
		/**
		* Bottom-right overlay card. Registered into the frame-wide `shell.overlay`
		* layer (absolute, inset 0, click-through); the card opts back into pointer
		* events. Theme tokens come from the presenter stylesheets (--dsw-*), with
		* literals as fallbacks — same convention as the shipped panels.
		*/
		const cssId = "dsh-auto-update/panel.css";
		const css = ".dau-root{position:absolute;right:12px;bottom:12px;width:280px;z-index:5;pointer-events:auto;box-sizing:border-box;background:var(--dsw-specific-menu,#ffffff);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));border-radius:12px;box-shadow:var(--dsw-shadow-lv3,0 6px 24px rgba(0,0,0,.15));font-family:var(--dsw-font-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary,#1f2329);overflow:hidden}.dau-header{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.15))}.dau-title{font-weight:600;font-size:12px;flex:none}.dau-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#8a919f)}.dau-dot.dau-dot-new{background:#22c55e}.dau-dot.dau-dot-warn{background:#f59e0b}.dau-dot.dau-dot-err{background:#ef4444}.dau-toggle{flex:none;margin-left:auto;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8a919f);cursor:pointer;font-size:12px;line-height:14px;padding:1px 3px;border-radius:4px}.dau-toggle:hover{color:var(--dsw-alias-label-primary,#1f2329)}.dau-body{padding:6px 10px 8px;display:flex;flex-direction:column;gap:3px}.dau-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.dau-label{color:var(--dsw-alias-label-secondary,#565e6c);flex:none}.dau-value{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Consolas,monospace);font-variant-numeric:tabular-nums;text-align:right;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dau-note{color:var(--dsw-alias-label-tertiary,#8a919f);font-size:11px;margin-top:2px;word-break:break-word}.dau-actions{display:flex;gap:6px;margin-top:5px;flex-wrap:wrap}.dau-btn{flex:none;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));background:var(--dsw-specific-menu,#ffffff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:6px;padding:3px 9px;font-size:11px;line-height:16px;cursor:pointer}.dau-btn:hover:not(:disabled){border-color:var(--dsw-alias-border-l3,rgba(127,127,127,.4))}.dau-btn:disabled{opacity:.55;cursor:default}.dau-btn.dau-btn-primary{background:var(--dsw-accent-strong,#2563eb);border-color:transparent;color:#fff}.dau-btn.dau-btn-danger{color:var(--dsw-alias-danger,#dc2626)}.dau-pill{position:absolute;right:12px;bottom:12px;z-index:5;pointer-events:auto;display:flex;align-items:center;gap:6px;max-width:280px;padding:4px 10px;background:var(--dsw-specific-menu,#ffffff);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));border-radius:999px;box-shadow:var(--dsw-shadow-lv3,0 6px 24px rgba(0,0,0,.15));font-family:var(--dsw-font-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif);font-size:11px;line-height:16px;color:var(--dsw-alias-label-primary,#1f2329);cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}";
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
		* Loopback-only unary RPC to the host channel `/auto-update`, following the
		* envelope ({type, rpcId, method, payload} → {type, rpcId, result}).
		*/
		async function rpc(endpoint, payload) {
			const rpcId = typeof crypto !== "undefined" && crypto.randomUUID
				? crypto.randomUUID()
				: String(Date.now()) + "-" + Math.random().toString(36).slice(2);
			const response = await fetch(`/auto-update/${endpoint}`, {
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
			const [status, setStatus] = react.useState(null);
			const [busy, setBusy] = react.useState(false);
			const [message, setMessage] = react.useState(null);
			const [collapsed, setCollapsed] = react.useState(true); // 默认收纳成小胶囊

			const refresh = react.useCallback(async () => {
				try {
					const r = await rpc("status");
					if (r && r.ok) setStatus(r.status);
				} catch (error) {
					setMessage("状态获取失败: " + (error && error.message ? error.message : String(error)));
				}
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
						setMessage((r && r.error && r.error.message) || (endpoint + " 失败"));
					} else {
						setMessage(doneText || "完成");
						if (r.status) setStatus(r.status);
						if (r.applied && r.applied.restarted) setMessage(r.applied.message || "正在重启 harness…");
					}
				} catch (error) {
					setMessage("请求失败: " + (error && error.message ? error.message : String(error)));
				} finally {
					setBusy(false);
				}
			}, [busy]);

			const onApplyRestart = react.useCallback(() => {
				if (busy) return;
				const ok = typeof window !== "undefined" && window.confirm
					? window.confirm("立即下载并重启 harness 以应用更新？页面会短暂断开，随后自动恢复。")
					: true;
				if (ok) act("applyRestart", "正在重启 harness…");
			}, [busy, act]);

			if (status === null && message === null) {
				return react.createElement("button", {
					type: "button",
					className: "dau-pill",
					title: "展开更新面板",
					onClick: () => setCollapsed(false),
				}, react.createElement("span", { className: "dau-dot" }, ""), react.createElement("span", null, "检查更新"));
			}
			const dot = !status ? "dau-dot" : status.checkState === "error" ? "dau-dot dau-dot-err" : status.updateAvailable ? "dau-dot dau-dot-warn" : status.staged ? "dau-dot dau-dot-warn" : "dau-dot";
			const hasUpdate = Boolean(status && status.updateAvailable);
			const staged = Boolean(status && status.staged && status.staged.to);
			const close = react.createElement("button", {
				type: "button",
				className: "dau-toggle",
				title: collapsed ? "展开更新面板" : "收起更新面板",
				onClick: () => setCollapsed(!collapsed),
			}, collapsed ? "+" : "–");
			if (collapsed) {
				// 默认状态：只显示一个「检查更新」胶囊，点击展开完整面板
				return react.createElement("button", {
					type: "button",
					className: "dau-pill",
					title: hasUpdate ? `发现更新 ${status.installed} → ${status.latest}，点击展开` : "展开更新面板",
					onClick: () => setCollapsed(false),
				}, react.createElement("span", { className: dot }, ""), react.createElement("span", null, "检查更新"));
			}
			const inContainer = Boolean(status && status.inContainer);
			const statusLine = !status
				? "未连接"
				: status.checkState === "checking"
					? "正在检查更新…"
					: status.checkState === "error"
						? "检查失败: " + (status.lastError || "未知错误")
						: hasUpdate
							? inContainer
								? "发现更新 " + status.installed + " → " + status.latest + "（容器环境：请拉取新镜像更新）"
								: staged
									? "发现更新 " + status.installed + " → " + status.staged.to + "，已暂存，重启后生效"
									: "发现更新 " + status.installed + " → " + status.latest
							: status.latest
								? "已是最新（" + status.latest + "）"
								: "未检查";
			const lastResult = status && status.lastResult && status.lastResult.ok === false
				? "上次更新失败: " + (status.lastResult.error || "未知错误")
				: null;
			const row = (label, value, title) => react.createElement("div", { className: "dau-row", title: title },
				react.createElement("span", { className: "dau-label" }, label),
				react.createElement("span", { className: "dau-value" }, value));
			return react.createElement("div", { className: "dau-root", "data-dsh-auto-update": true },
				react.createElement("div", { className: "dau-header" },
					react.createElement("span", { className: dot }, ""),
					react.createElement("span", { className: "dau-title" }, "Harness 更新"),
					close),
				react.createElement("div", { className: "dau-body" },
					row("当前版本", status ? status.installed || "—" : "—"),
					row("最新版本", status && status.latest ? status.latest : "—", status ? status.distTag + " dist-tag" : ""),
					react.createElement("div", { className: "dau-note" }, statusLine),
					lastResult === null ? null : react.createElement("div", { className: "dau-note" }, lastResult),
					message === null ? null : react.createElement("div", { className: "dau-note" }, message),
					react.createElement("div", { className: "dau-actions" },
						react.createElement("button", { type: "button", className: "dau-btn", disabled: busy, onClick: () => act("check", "检查完成") }, "检查更新"),
						!inContainer && (hasUpdate || staged) ? react.createElement("button", { type: "button", className: "dau-btn dau-btn-primary", disabled: busy, onClick: onApplyRestart }, "更新并重启") : null,
						!inContainer && staged ? react.createElement("button", { type: "button", className: "dau-btn dau-btn-danger", disabled: busy, onClick: () => act("cancel", "已取消暂存") }, "取消暂存") : null)));
		}
		//#endregion
		//#region entry
		/** Required services: slots (for the overlay registration). */
		const inject = ["slots"];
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
				inject: () => ({}),
			}, AutoUpdatePanel));
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
