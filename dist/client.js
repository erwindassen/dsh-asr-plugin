window.__ModuleLoader__.load({
	id: "@huliux/dsh-asr-plugin",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/appearance.ts
		/**
		* The plugin's own typography, as CSS custom properties.
		*
		* The panel and the settings page read two variables each time they paint, so a
		* change lands without a remount: `--dsh-asr-font-family` and
		* `--dsh-asr-font-size` for the panel, `--dsh-asr-settings-font-size` for the
		* settings page, whose root size differs. Empty or out-of-range values are
		* dropped here and the stylesheet's own defaults take over, so a profile that
		* predates these keys renders exactly as before.
		*/
		/** Smallest accepted text size, in px, at scale 1. */
		const UI_FONT_SIZE_MIN = .75;
		/** Largest accepted text size, in px, at scale 1. */
		const UI_FONT_SIZE_MAX = 1.75;
		/** Fonts offered by name; anything else can still be typed by hand. */
		const UI_FONT_CHOICES = [
			{
				label: "system",
				value: ""
			},
			{
				label: "Sans",
				value: "Helvetica Neue, Helvetica, Arial, sans-serif"
			},
			{
				label: "Serif",
				value: "Iowan Old Style, Palatino, Georgia, serif"
			},
			{
				label: "Mono",
				value: "SF Mono, Menlo, Monaco, monospace"
			}
		];
		/**
		* Characters that would end the CSS declaration or open a new rule.
		* Written without a backslash so it survives every bundler and template layer
		* unchanged: the family reaches a `style` attribute, and this is its only guard.
		*/
		const FORBIDDEN_FAMILY = /[;&{}<>"'|]/u;
		/**
		* Whether a font family is safe to put in a CSS declaration.
		* @param value - the candidate family list.
		* @returns whether it can be used as-is.
		*/
		function isSafeFontFamily(value) {
			return value.length <= 120 && !FORBIDDEN_FAMILY.test(value) && !value.includes(String.fromCharCode(92));
		}
		/**
		* Read the appearance keys out of an unknown config value.
		* @param value - the plugin config, as the settings form exposes it.
		* @returns the accepted pair, falling back to the stylesheet defaults.
		*/
		function readUiAppearance(value) {
			if (typeof value !== "object" || value === null) return {
				family: "",
				scale: 1
			};
			const fields = value;
			const family = fields.ui_font_family;
			const scale = fields.ui_font_scale;
			return {
				family: typeof family === "string" && isSafeFontFamily(family) ? family : "",
				scale: typeof scale === "number" && Number.isFinite(scale) && scale >= .75 && scale <= 1.75 ? scale : 1
			};
		}
		/**
		* Quote a multi-word family the way CSS expects, so `Hack Nerd Font` resolves
		* as one family instead of two words that match nothing. A name that cannot be
		* a CSS identifier without quotes is wrapped in double quotes; the guard above
		* already refused every character that could escape that quoting.
		* @param family - the accepted family list.
		* @returns the value to put in the declaration, or `""` when it is empty.
		*/
		function cssFontFamily(family) {
			const value = family.trim();
			if (value === "") return "";
			return value.split(",").map((part) => {
				const name = part.trim();
				if (name === "") return "";
				return /^[a-zA-Z][a-zA-Z0-9-]*$/u.test(name) || /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system)$/u.test(name) ? name : `"${name}"`;
			}).filter((part) => part !== "").join(", ");
		}
		/**
		* Build the custom properties the stylesheets read.
		* @param appearance - the accepted pair.
		* @returns declarations for a `style` attribute; empty when nothing is set.
		*/
		function uiAppearanceStyle(appearance) {
			const style = {};
			const family = cssFontFamily(appearance.family);
			if (family !== "") style["--dsh-asr-font-family"] = family;
			if (appearance.scale !== 1) {
				style["--dsh-asr-font-size"] = `${round(12 * appearance.scale)}px`;
				style["--dsh-asr-settings-font-size"] = `${round(13 * appearance.scale)}px`;
			}
			return style;
		}
		/**
		* The text size in px the settings page will use, for the preview line.
		* @param scale - the accepted multiplier.
		* @returns whole pixels, rounded once so every surface snaps the same way.
		*/
		function settingsFontSizePx(scale) {
			return round(13 * scale);
		}
		/**
		* The text size in px the panel will use, for the preview line.
		* @param scale - the accepted multiplier.
		* @returns whole pixels.
		*/
		function panelFontSizePx(scale) {
			return round(12 * scale);
		}
		function round(px) {
			return Math.round(px);
		}
		//#endregion
		//#region src/assets/model-download-contract.ts
		var ModelDownloadError = class extends Error {
			constructor(code) {
				super(code);
				this.code = code;
			}
		};
		function modelProxyUrl(value) {
			try {
				if (value === void 0 || value.length > 2048) throw new Error();
				const url = new URL(value.trim());
				if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.pathname !== "/" && url.pathname !== "" || url.search || url.hash) throw new Error();
				return url.href;
			} catch {
				throw new ModelDownloadError("MODEL_PROXY_INVALID");
			}
		}
		//#endregion
		//#region src/client/recording-rpc-transport.ts
		const READ_ENDPOINTS = new Set([
			"state",
			"models/status",
			"models/download/status",
			"permissions/status",
			"apple-speech/locales"
		]);
		const RETRY_MS = 250;
		const MAX_RETRIES = 20;
		async function callRecordingRpc(rpc, endpoint, payload, signal) {
			const method = `dsh-asr-recording/${endpoint}`;
			for (let attempt = 0;; attempt++) {
				signal?.throwIfAborted();
				try {
					return await rpc.call("/api", method, payload, signal);
				} catch (cause) {
					if (signal?.aborted || attempt >= MAX_RETRIES || !READ_ENDPOINTS.has(endpoint) || !(cause instanceof Error) || ![404, 405].some((status) => cause.message === `transport failure for /api/${method}: HTTP ${status}`)) throw cause;
					await waitForRoute(signal);
				}
			}
		}
		function waitForRoute(signal) {
			return new Promise((resolve, reject) => {
				const aborted = () => {
					clearTimeout(timer);
					reject(signal?.reason);
				};
				const timer = setTimeout(() => {
					signal?.removeEventListener("abort", aborted);
					resolve();
				}, RETRY_MS);
				signal?.addEventListener("abort", aborted, { once: true });
				if (signal?.aborted) aborted();
			});
		}
		//#endregion
		//#region src/client/model-download-client.ts
		async function readDownloadStatus(rpc, signal) {
			const response = await callRecordingRpc(rpc, "models/download/status", {}, signal);
			if (!response.ok || typeof response.value !== "object" || response.value === null) throw new Error("INVALID_RESPONSE");
			const value = response.value;
			if (![
				"idle",
				"downloading",
				"verifying",
				"installing",
				"completed",
				"failed",
				"cancelled"
			].includes(String(value.phase)) || value.pack !== null && ![
				"base",
				"parakeet",
				"punctuation"
			].includes(String(value.pack)) || value.jobId !== null && typeof value.jobId !== "string" || value.errorCode !== null && typeof value.errorCode !== "string" || !Number.isSafeInteger(value.downloadedBytes) || !Number.isSafeInteger(value.totalBytes) || Number(value.downloadedBytes) < 0 || Number(value.totalBytes) < Number(value.downloadedBytes)) throw new Error("INVALID_RESPONSE");
			return {
				phase: value.phase,
				pack: value.pack,
				downloadedBytes: Number(value.downloadedBytes),
				totalBytes: Number(value.totalBytes),
				jobId: value.jobId,
				errorCode: value.errorCode
			};
		}
		async function saveDownloadSettings(form, route, proxy, revision, kind) {
			let proxyUrl = proxy.trim();
			try {
				if (route === "proxy" && kind !== "mirror" || proxyUrl !== "") proxyUrl = modelProxyUrl(proxyUrl);
			} catch {
				return "invalid";
			}
			const changes = [{
				op: "set",
				path: ["hf_download_route"],
				value: route
			}, {
				op: "set",
				path: ["hf_proxy_url"],
				value: proxyUrl
			}];
			if (kind !== void 0) changes.push({
				op: "set",
				path: ["hf_proxy_kind"],
				value: kind
			});
			return await form.mutate(changes, revision) ? "saved" : "conflict";
		}
		async function startModelDownload(rpc, form, pack, draft, onSaved) {
			if (draft !== null) {
				if (form === void 0) return "conflict";
				const saved = await saveDownloadSettings(form, draft.route, draft.proxy, draft.revision, draft.kind);
				if (saved !== "saved") return saved;
				onSaved?.();
			}
			const response = await callRecordingRpc(rpc, "models/download/start", { pack });
			return response.ok ? "started" : response.error.message === "MODEL_PROXY_INVALID" ? "invalid" : "failed";
		}
		//#endregion
		//#region src/client/ModelSettingsPage.module.css
		var ModelSettingsPage_module_default = {
			"card": "ntoeCq_card",
			"command": "ntoeCq_command",
			"connectionSummary": "ntoeCq_connectionSummary",
			"description": "ntoeCq_description",
			"diagnosticGroup": "ntoeCq_diagnosticGroup",
			"diagnosticGroups": "ntoeCq_diagnosticGroups",
			"diagnostics": "ntoeCq_diagnostics",
			"downloadActions": "ntoeCq_downloadActions",
			"downloadProgress": "ntoeCq_downloadProgress",
			"downloadRouting": "ntoeCq_downloadRouting",
			"error": "ntoeCq_error",
			"heading": "ntoeCq_heading",
			"helpHeading": "ntoeCq_helpHeading",
			"instructions": "ntoeCq_instructions",
			"label": "ntoeCq_label",
			"loading": "ntoeCq_loading",
			"modelBlock": "ntoeCq_modelBlock",
			"modelCopy": "ntoeCq_modelCopy",
			"modelRow": "ntoeCq_modelRow",
			"modelTitle": "ntoeCq_modelTitle",
			"notice": "ntoeCq_notice",
			"page": "ntoeCq_page",
			"preparationSteps": "ntoeCq_preparationSteps",
			"progressBytes": "ntoeCq_progressBytes",
			"progressHeading": "ntoeCq_progressHeading",
			"proxyOptions": "ntoeCq_proxyOptions",
			"runtimeRow": "ntoeCq_runtimeRow",
			"saveRow": "ntoeCq_saveRow",
			"title": "ntoeCq_title"
		};
		//#endregion
		//#region src/client/ModelDownloadSettings.tsx
		const busy = (state) => state !== null && [
			"downloading",
			"verifying",
			"installing"
		].includes(state.phase);
		const mib = (value) => `${(value / 1048576).toFixed(1)} MiB`;
		function useDownloadPolling(rpc, onInstalled, setStatus) {
			const [readFailed, setReadFailed] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				let timer;
				let completed = null;
				const poll = async () => {
					try {
						const next = await readDownloadStatus(rpc, controller.signal);
						if (controller.signal.aborted) return;
						setStatus(next);
						setReadFailed(false);
						if (next.phase === "completed" && completed !== next.jobId) {
							completed = next.jobId;
							onInstalled();
						}
					} catch {
						if (!controller.signal.aborted) setReadFailed(true);
					}
					if (!controller.signal.aborted) timer = setTimeout(() => {
						poll();
					}, 1e3);
				};
				poll();
				return () => {
					controller.abort();
					clearTimeout(timer);
				};
			}, [rpc, onInstalled]);
			return readFailed;
		}
		function useDownloadSettings({ form, rpc, onInstalled }) {
			const [status, setStatus] = (0, react.useState)(null);
			const [draft, setDraft] = (0, react.useState)(null);
			const [saving, setSaving] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(null);
			const value = form?.state.value;
			const acceptedProxy = value?.hf_download_route !== "direct" && value?.hf_proxy_kind !== "mirror" && typeof value?.hf_proxy_url === "string" ? value.hf_proxy_url : "";
			const proxy = draft?.proxy ?? acceptedProxy;
			const writable = form?.state.writable === true && form.state.status === "ready";
			const readFailed = useDownloadPolling(rpc, onInstalled, setStatus);
			const edit = (next) => {
				if (form?.state.revision === void 0) return;
				setError((current) => current === "proxyInvalid" ? null : current);
				const candidate = {
					route: "default",
					proxy,
					kind: "http",
					revision: draft?.revision ?? form.state.revision,
					...next
				};
				setDraft(candidate.proxy.trim() === acceptedProxy.trim() ? null : candidate);
			};
			const save = async () => {
				if (draft === null || form === void 0) return;
				setSaving(true);
				setError(null);
				try {
					const result = await saveDownloadSettings(form, draft.route, draft.proxy, draft.revision, draft.kind);
					if (result === "saved") setDraft(null);
					else setError(result === "invalid" ? "proxyInvalid" : "conflict");
				} catch {
					setError("conflict");
				} finally {
					setSaving(false);
				}
			};
			const { acting, act } = useDownloadActions({
				rpc,
				form,
				draft,
				setDraft,
				setStatus,
				setError
			});
			const active = busy(status);
			return {
				status,
				proxy,
				writable,
				draft,
				saving,
				acting,
				error: error ?? (readFailed ? "downloadFailed" : null),
				active,
				edit,
				save,
				act
			};
		}
		function useDownloadActions({ rpc, form, draft, setDraft, setStatus, setError }) {
			const [acting, setActing] = (0, react.useState)(false);
			const act = async (action, pack) => {
				setActing(true);
				setError(null);
				try {
					if (action === "start" && pack !== void 0) {
						const result = await startModelDownload(rpc, form, pack, draft, () => setDraft(null));
						if (result !== "started") {
							setError(result === "invalid" ? "proxyInvalid" : result === "conflict" ? "conflict" : "downloadFailed");
							return;
						}
						setDraft(null);
					} else if (!(await callRecordingRpc(rpc, "models/download/cancel", {})).ok) setError("downloadFailed");
					setStatus(await readDownloadStatus(rpc));
				} catch {
					setError("downloadFailed");
				} finally {
					setActing(false);
				}
			};
			return {
				acting,
				act
			};
		}
		function ModelDownloadSettings(props) {
			const { form, t, models } = props;
			const state = useDownloadSettings(props);
			const [proxyOpen, setProxyOpen] = (0, react.useState)(false);
			const { writable, status, active, acting, saving, act, error } = state;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: ModelSettingsPage_module_default.card,
				"aria-label": t("assets"),
				children: [
					[
						"base",
						"parakeet",
						"punctuation"
					].map((pack) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.modelBlock,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: ModelSettingsPage_module_default.modelRow,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: ModelSettingsPage_module_default.modelCopy,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: ModelSettingsPage_module_default.modelTitle,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: ModelSettingsPage_module_default.label,
										children: t(pack)
									}), models !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
										tone: models[pack].state === "ready" ? "success" : models[pack].state === "invalid" ? "danger" : "neutral",
										children: t(models[pack].state)
									}) : null]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
									className: ModelSettingsPage_module_default.description,
									children: [
										t(`${pack}Description`),
										" · ",
										t(`${pack}Size`)
									]
								})]
							}), models?.[pack].state !== "ready" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								size: "sm",
								variant: pack === "base" ? "primary" : "outline",
								"aria-label": t(pack === "base" ? "downloadBase" : pack === "parakeet" ? "downloadParakeet" : "downloadPunctuation"),
								disabled: !writable || status === null || active || acting || saving || models === null,
								onClick: () => {
									act("start", pack);
								},
								children: t(models?.[pack].state === "invalid" ? "repair" : "download")
							}) : null]
						}), status?.pack === pack && (models?.[pack].state !== "ready" || active || status.phase === "completed") ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(DownloadProgress, {
							status,
							t,
							cancel: active ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								size: "sm",
								variant: "ghost",
								disabled: acting,
								onClick: () => {
									act("cancel");
								},
								children: t("cancelDownload")
							}) : null,
							recovery: status.phase === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: ModelSettingsPage_module_default.downloadActions,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									variant: "outline",
									disabled: !writable || saving || acting,
									onClick: () => {
										act("start", pack);
									},
									children: t("retry")
								}), status.errorCode === "MODEL_DOWNLOAD_PROXY_REQUIRED" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									variant: "ghost",
									onClick: () => setProxyOpen(true),
									children: t("configureProxy")
								}) : null]
							}) : null
						}) : null]
					}, pack)),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.runtimeRow,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelSettingsPage_module_default.description,
							children: t("native")
						}), models !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
							tone: models.native.state === "ready" ? "success" : "danger",
							children: t(models.native.state)
						}) : null]
					}),
					models !== null && !models.selectedReady ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: ModelSettingsPage_module_default.notice,
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "warning" }), t("blocked")]
					}) : null,
					error !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.error,
						role: "status",
						children: t(error)
					}) : null
				]
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(DownloadRoute, {
				form,
				t,
				state,
				open: proxyOpen,
				onToggle: () => setProxyOpen((value) => !value)
			})] });
		}
		function DownloadRoute({ form, t, state, open, onToggle }) {
			const { writable, draft, saving, save, proxy, active, acting, edit, status, act } = state;
			const retry = status?.phase === "failed" && status.errorCode === "MODEL_DOWNLOAD_PROXY_REQUIRED" && status.pack !== null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
				className: ModelSettingsPage_module_default.card,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
					icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconInfoOutlineRegular, {}),
					title: `${t("connectionSettings")}${draft !== null ? ` · ${t("unsaved")}` : ""}`,
					open,
					expandable: true,
					expandOnRowClick: true,
					onToggle,
					collapsedContent: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelSettingsPage_module_default.connectionSummary,
						children: t(proxy.trim() ? "configured" : "notConfigured")
					}),
					children: [
						form?.state.status !== "ready" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: ModelSettingsPage_module_default.notice,
							children: t("unavailable")
						}) : !writable ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: ModelSettingsPage_module_default.notice,
							children: t("readOnly")
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: ModelSettingsPage_module_default.downloadRouting,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: ModelSettingsPage_module_default.downloadRouting,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("proxyAddress") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
									value: proxy,
									placeholder: "http://127.0.0.1:7890",
									autoComplete: "off",
									spellCheck: false,
									disabled: !writable || saving || acting || active,
									onChange: (event) => edit({ proxy: event.target.value })
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: ModelSettingsPage_module_default.description,
								children: t("proxyHint")
							})]
						}),
						draft !== null || retry ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: ModelSettingsPage_module_default.saveRow,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								size: "sm",
								disabled: !writable || saving || acting || active,
								onClick: () => {
									if (retry && status?.pack) act("start", status.pack);
									else save();
								},
								children: t(saving || acting ? "saving" : retry ? "saveRetry" : "save")
							})
						}) : null
					]
				})
			});
		}
		function DownloadProgress({ status, t, cancel, recovery }) {
			const active = busy(status);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: status !== null && status.phase !== "idle" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: ModelSettingsPage_module_default.downloadProgress,
				role: "status",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.progressHeading,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: active ? "ongoing" : status.phase === "failed" ? "error" : "idle" }), t(status.phase === "failed" ? "downloadErrorTitle" : status.phase)] }), cancel]
					}),
					status.phase === "downloading" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("progress", {
						"aria-label": t("downloading"),
						value: status.totalBytes > 0 ? status.downloadedBytes : void 0,
						max: status.totalBytes || 1
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: ModelSettingsPage_module_default.progressBytes,
						children: [
							mib(status.downloadedBytes),
							" / ",
							mib(status.totalBytes),
							status.totalBytes > 0 ? ` · ${Math.floor(status.downloadedBytes * 100 / status.totalBytes)}%` : ""
						]
					})] }) : null,
					status.phase === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.description,
						children: t(downloadFailureKey(status.errorCode))
					}), recovery] }) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PreparationSteps, {
						status,
						t
					})
				]
			}) : null });
		}
		function downloadFailureKey(code) {
			if (code === "MODEL_DOWNLOAD_PROXY_REQUIRED") return "proxyRequired";
			if (code === "MODEL_DOWNLOAD_SOURCE_UNAVAILABLE") return "sourceUnavailable";
			if (code === "MODEL_DOWNLOAD_DISK_FULL") return "diskFull";
			if ([
				"MODEL_DOWNLOAD_STORAGE_DENIED",
				"MODEL_DOWNLOAD_WRITE_FAILED",
				"ASSET_PATH_INVALID"
			].includes(code ?? "")) return "storageFailed";
			if ([
				"MODEL_DOWNLOAD_HASH_MISMATCH",
				"MODEL_DOWNLOAD_SIZE_MISMATCH",
				"MODEL_DOWNLOAD_TOO_LARGE",
				"ASSET_HASH_MISMATCH",
				"ASSET_SIZE_MISMATCH"
			].includes(code ?? "")) return "verificationFailed";
			return "downloadFailed";
		}
		function PreparationSteps({ status, t }) {
			const phases = [
				"downloading",
				"verifying",
				"installing"
			];
			const index = status.phase === "completed" ? phases.length : phases.findIndex((phase) => phase === status.phase);
			if (index < 0) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ol", {
				className: ModelSettingsPage_module_default.preparationSteps,
				"aria-label": t("preparationSteps"),
				children: phases.map((phase, step) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, {
					appearance: "step",
					size: 16,
					state: step < index ? "done" : step === index ? "ongoing" : "idle"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t(phase === "downloading" ? "prepareDownload" : phase === "verifying" ? "prepareVerify" : "prepareInstall") })] }, phase))
			});
		}
		//#endregion
		//#region src/client/model-settings-client.ts
		function record$2(value) {
			if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("INVALID_RESPONSE");
			return value;
		}
		function group(value) {
			const item = record$2(value);
			if (![
				"ready",
				"missing",
				"invalid"
			].includes(String(item.state)) || !Array.isArray(item.issues)) throw new Error("INVALID_RESPONSE");
			const issues = item.issues.map((value) => {
				const issue = record$2(value);
				if (typeof issue.id !== "string" || typeof issue.code !== "string" || typeof issue.action !== "string") throw new Error("INVALID_RESPONSE");
				return {
					id: issue.id,
					code: issue.code,
					action: issue.action
				};
			});
			return {
				state: item.state,
				issues
			};
		}
		function textList(value) {
			if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) throw new Error("INVALID_RESPONSE");
			return value;
		}
		function nullableString$1(value) {
			if (value !== null && typeof value !== "string") throw new Error("INVALID_RESPONSE");
			return value;
		}
		function appleReadiness(value) {
			const item = record$2(value);
			if (typeof item.available !== "boolean" || item.reason !== null && typeof item.reason !== "string" || item.locale !== null && typeof item.locale !== "string" || typeof item.localeAllowlisted !== "boolean" || typeof item.localeInstalled !== "boolean" || item.osVersion !== null && typeof item.osVersion !== "string" || item.osBuild !== null && typeof item.osBuild !== "string") throw new Error("INVALID_RESPONSE");
			return {
				available: item.available,
				reason: nullableString$1(item.reason),
				locale: nullableString$1(item.locale),
				localeAllowlisted: item.localeAllowlisted,
				localeInstalled: item.localeInstalled,
				osVersion: nullableString$1(item.osVersion),
				osBuild: nullableString$1(item.osBuild),
				supported: textList(item.supported),
				installed: textList(item.installed)
			};
		}
		async function readModelStatus(rpc, signal) {
			const response = await callRecordingRpc(rpc, "models/status", {}, signal);
			if (!response.ok) throw new Error("MODEL_STATUS_FAILED");
			const item = record$2(response.value);
			if (item.engine !== "paraformer" && item.engine !== "parakeet" && item.engine !== "apple" || item.mode !== "base" && item.mode !== "enhanced" || item.preference !== null && typeof item.preference !== "boolean" || typeof item.inheritedLegacy !== "boolean" || typeof item.selectedReady !== "boolean" || typeof item.dataDirectory !== "string") throw new Error("INVALID_RESPONSE");
			return {
				engine: item.engine,
				mode: item.mode,
				preference: item.preference,
				inheritedLegacy: item.inheritedLegacy,
				selectedReady: item.selectedReady,
				dataDirectory: item.dataDirectory,
				base: group(item.base),
				parakeet: group(item.parakeet),
				punctuation: group(item.punctuation),
				native: group(item.native),
				...item.apple === void 0 ? {} : { apple: appleReadiness(item.apple) }
			};
		}
		function appleLocaleEntry(value) {
			const item = record$2(value);
			if (typeof item.identifier !== "string" || item.identifier === "" || typeof item.installed !== "boolean" || typeof item.qualified !== "boolean") throw new Error("INVALID_RESPONSE");
			return {
				identifier: item.identifier,
				installed: item.installed,
				qualified: item.qualified
			};
		}
		function appleInstallProgress(value) {
			const item = record$2(value);
			if (typeof item.locale !== "string" || item.locale === "" || typeof item.fractionCompleted !== "number" || !Number.isFinite(item.fractionCompleted) || item.fractionCompleted < 0 || item.fractionCompleted > 1) throw new Error("INVALID_RESPONSE");
			return {
				locale: item.locale,
				fractionCompleted: item.fractionCompleted
			};
		}
		function parseAppleSpeechLocaleStatus(value) {
			const item = record$2(value);
			if (typeof item.available !== "boolean" || item.reason !== null && typeof item.reason !== "string" || item.osVersion !== null && typeof item.osVersion !== "string" || item.osBuild !== null && typeof item.osBuild !== "string" || !Array.isArray(item.locales) || item.install !== null && item.install !== void 0 && typeof item.install !== "object") throw new Error("INVALID_RESPONSE");
			return {
				available: item.available,
				reason: nullableString$1(item.reason),
				osVersion: nullableString$1(item.osVersion),
				osBuild: nullableString$1(item.osBuild),
				locales: item.locales.map(appleLocaleEntry),
				install: item.install === null || item.install === void 0 ? null : appleInstallProgress(item.install)
			};
		}
		async function readAppleLocaleStatus(rpc, signal) {
			const response = await callRecordingRpc(rpc, "apple-speech/locales", {}, signal);
			if (!response.ok) throw new Error(response.error.message);
			return parseAppleSpeechLocaleStatus(response.value);
		}
		/**
		* Requests an on-demand locale installation. The RPC resolves once the
		* installer reports completion; progress is observed through locale status.
		* A failed install rejects with an `AppleSpeechInstallErrorCode` message.
		*/
		async function installAppleSpeechLocale(rpc, locale, signal) {
			const response = await callRecordingRpc(rpc, "apple-speech/install", { locale }, signal);
			if (!response.ok) throw new Error(response.error.message);
			const item = record$2(response.value);
			if (item.locale !== locale || item.installed !== true) throw new Error("INVALID_RESPONSE");
			return {
				locale,
				installed: true
			};
		}
		//#endregion
		//#region src/client/AppleSpeechSettings.tsx
		const POLL_MS$1 = 500;
		/** Display name for a locale identifier; unknown identifiers fall back to the raw tag. */
		function appleLocaleLabel(identifier, t) {
			if (identifier === "en_US") return t("appleLocaleEn");
			if (identifier === "zh_CN") return t("appleLocaleZh");
			return identifier;
		}
		/** Maps a Host install error code to the message the settings page shows. */
		function appleInstallErrorKey(code) {
			switch (code) {
				case "LOCALE_NOT_ALLOWED": return "appleInstallNotAllowed";
				case "LOCALE_UNAVAILABLE": return "appleLocaleUnavailable";
				case "UNSUPPORTED_OS": return "appleUnsupportedOs";
				case "INSTALL_IN_PROGRESS": return "appleInstallInProgress";
				case "INSTALL_REQUEST_FAILED": return "appleInstallRequestFailed";
				case "INSTALL_NOT_COMPLETED": return "appleInstallNotCompleted";
				case "INSTALL_ABORTED": return "appleInstallAborted";
				case "INSTALL_TIMEOUT": return "appleInstallTimeout";
				default: return "appleInstallFailed";
			}
		}
		function engineOf$1(form) {
			const value = form?.state.value;
			return value?.asr_engine === "apple" ? "apple" : typeof value?.asr_engine === "string" ? value.asr_engine : "";
		}
		function acceptedLocaleOf(form) {
			const value = form?.state.value;
			return typeof value?.apple_speech_locale === "string" ? value.apple_speech_locale : "";
		}
		/**
		* The Apple section stays quiet unless it is relevant: either Apple Speech is
		* the selected engine, or this build can run it. A macOS 26+ machine sees the
		* locale pack controls before switching engines so installation can happen
		* first; a machine without the runtime sees nothing until Apple is selected,
		* where the section names the unavailable reason.
		*/
		function AppleSpeechSettings(props) {
			if (!(engineOf$1(props.form) === "apple" || props.models?.apple?.available === true)) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(AppleSpeechSettingsSection, { ...props });
		}
		function AppleSpeechSettingsSection({ form, rpc, t }) {
			const [status, setStatus] = (0, react.useState)(null);
			const [loadFailed, setLoadFailed] = (0, react.useState)(false);
			const [refresh, setRefresh] = (0, react.useState)(0);
			const [draft, setDraft] = (0, react.useState)(null);
			const [saving, setSaving] = (0, react.useState)(false);
			const [installingLocale, setInstallingLocale] = (0, react.useState)(null);
			const [progress, setProgress] = (0, react.useState)(null);
			const [actionError, setActionError] = (0, react.useState)(null);
			const [errorCode, setErrorCode] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				let timer;
				let stopped = false;
				const poll = async () => {
					let keepPolling = installingLocale !== null;
					try {
						const next = await readAppleLocaleStatus(rpc, controller.signal);
						if (stopped) return;
						setStatus(next);
						setLoadFailed(false);
						if (next.install !== null) {
							setProgress(next.install);
							keepPolling = true;
						}
					} catch {
						if (!stopped) setLoadFailed(true);
					}
					if (!stopped && keepPolling) timer = setTimeout(() => {
						poll();
					}, POLL_MS$1);
				};
				poll();
				return () => {
					stopped = true;
					controller.abort();
					if (timer !== void 0) clearTimeout(timer);
				};
			}, [
				rpc,
				refresh,
				installingLocale
			]);
			const accepted = acceptedLocaleOf(form);
			const value = draft ?? accepted;
			const writable = form?.state.writable === true && form.state.status === "ready";
			const busy = installingLocale !== null;
			const install = async (locale) => {
				if (busy) return;
				setInstallingLocale(locale);
				setProgress({
					locale,
					fractionCompleted: 0
				});
				setActionError(null);
				setErrorCode(null);
				try {
					const result = await installAppleSpeechLocale(rpc, locale);
					setStatus((current) => current === null ? current : {
						...current,
						locales: current.locales.map((entry) => entry.identifier === result.locale ? {
							...entry,
							installed: true
						} : entry)
					});
				} catch (error) {
					const code = error instanceof Error ? error.message : "INSTALL_FAILED";
					setErrorCode(code);
					setActionError(appleInstallErrorKey(code));
				} finally {
					setProgress(null);
					setInstallingLocale(null);
					setRefresh((current) => current + 1);
				}
			};
			const save = async () => {
				if (form === void 0 || draft === null || draft === accepted || !writable) return;
				const fence = form.state.revision;
				if (fence === void 0) return;
				setSaving(true);
				setActionError(null);
				setErrorCode(null);
				try {
					if (await form.mutate([{
						op: "set",
						path: ["apple_speech_locale"],
						value: draft
					}], fence)) setDraft(null);
					else setActionError("conflict");
				} catch {
					setActionError("appleSaveFailed");
				} finally {
					setSaving(false);
				}
			};
			const shownError = actionError ?? (loadFailed && status === null ? "appleLoadFailed" : null);
			const percent = progress === null ? 0 : Math.max(0, Math.min(100, Math.round(progress.fractionCompleted * 100)));
			const installingLabel = installingLocale === null ? "" : appleLocaleLabel(installingLocale, t);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: ModelSettingsPage_module_default.card,
				"aria-label": t("appleSpeech"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: ModelSettingsPage_module_default.heading,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", {
							className: ModelSettingsPage_module_default.title,
							children: t("appleSpeech")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: ModelSettingsPage_module_default.description,
							children: t("appleSpeechDescription")
						})] })
					}),
					status === null ? shownError === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: ModelSettingsPage_module_default.loading,
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "ongoing" }), t("appleLoading")]
					}) : null : !status.available ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: ModelSettingsPage_module_default.notice,
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "warning" }), status.reason === "OS_UNSUPPORTED" ? t("appleUnsupportedOs") : t("appleRuntimeUnavailable").replace("{reason}", status.reason ?? "RUNTIME_UNAVAILABLE")]
					}) : status.locales.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: ModelSettingsPage_module_default.notice,
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "warning" }), t("appleNoLocales")]
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: ModelSettingsPage_module_default.modelBlock,
							children: status.locales.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: ModelSettingsPage_module_default.modelRow,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: ModelSettingsPage_module_default.modelCopy,
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: ModelSettingsPage_module_default.modelTitle,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: ModelSettingsPage_module_default.label,
											children: appleLocaleLabel(entry.identifier, t)
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tag, {
											tone: entry.installed ? "success" : "neutral",
											children: t(entry.installed ? "appleLocaleInstalled" : "appleLocaleNotInstalled")
										})]
									})
								}), entry.installed ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									variant: "outline",
									disabled: busy,
									onClick: () => {
										install(entry.identifier);
									},
									children: t("appleInstall")
								})]
							}, entry.identifier))
						}),
						installingLocale !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: ModelSettingsPage_module_default.downloadProgress,
							role: "status",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: ModelSettingsPage_module_default.progressHeading,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "ongoing" }), t("appleInstalling").replace("{locale}", installingLabel).replace("{percent}", String(percent))] })
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("progress", {
								max: 100,
								value: percent,
								"aria-label": t("appleInstall")
							})]
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: ModelSettingsPage_module_default.downloadRouting,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: ModelSettingsPage_module_default.label,
								children: t("appleLocale")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
								value,
								disabled: !writable || saving || busy,
								"aria-label": t("appleLocale"),
								onChange: (event) => setDraft(event.target.value === accepted ? null : event.target.value),
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
									value: "",
									disabled: true,
									children: t("appleLocalePlaceholder")
								}), status.locales.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
									value: entry.identifier,
									disabled: !entry.installed,
									children: [appleLocaleLabel(entry.identifier, t), entry.installed ? "" : ` · ${t("appleLocaleNotInstalled")}`]
								}, entry.identifier))]
							})] }), writable ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: ModelSettingsPage_module_default.description,
								children: t("readOnly")
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: ModelSettingsPage_module_default.saveRow,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								size: "sm",
								disabled: !writable || saving || busy || draft === null || draft === accepted,
								onClick: () => {
									save();
								},
								children: saving ? t("saving") : t("save")
							})
						})
					] }),
					shownError !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: ModelSettingsPage_module_default.error,
						role: "status",
						title: errorCode ?? void 0,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "error" }), t(shownError)]
					}) : null
				]
			});
		}
		//#endregion
		//#region src/recording/permission-contract.ts
		function parseRecordingPermissions(value) {
			if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("INVALID_RESPONSE");
			const item = value;
			if (Object.keys(item).length !== 2 || typeof item.microphone !== "string" || typeof item.system !== "string" || ![
				"granted",
				"denied",
				"restricted",
				"notDetermined"
			].includes(item.microphone) || ![
				"verified",
				"unverified",
				"unsupported"
			].includes(item.system)) throw new Error("INVALID_RESPONSE");
			return item;
		}
		//#endregion
		//#region src/client/RecordingPermissionSettings.tsx
		async function permissions(rpc, test, signal) {
			const response = await callRecordingRpc(rpc, test ? "permissions/test" : "permissions/status", {}, signal);
			if (!response.ok) throw new Error("PERMISSION_CHECK_FAILED");
			return parseRecordingPermissions(response.value);
		}
		function RecordingPermissionSettings({ rpc, t }) {
			const [status, setStatus] = (0, react.useState)(null);
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(false);
			const [test, setTest] = (0, react.useState)(0);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				setBusy(true);
				permissions(rpc, test > 0, controller.signal).then((value) => {
					if (!controller.signal.aborted) {
						setStatus(value);
						setError(false);
						setBusy(false);
					}
				}, () => {
					if (!controller.signal.aborted) {
						setError(true);
						setBusy(false);
					}
				});
				return () => controller.abort();
			}, [rpc, test]);
			async function open(track) {
				try {
					if (!(await callRecordingRpc(rpc, "permissions/open-settings", { track })).ok) setError(true);
				} catch {
					setError(true);
				}
			}
			const micReady = status?.microphone === "granted";
			const systemReady = status?.system === "verified";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: ModelSettingsPage_module_default.card,
				"aria-label": t("permissions"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.heading,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
							className: ModelSettingsPage_module_default.title,
							children: t("permissions")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							disabled: busy,
							onClick: () => setTest((value) => value + 1),
							children: t(busy ? "permissionChecking" : "permissionTest")
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.description,
						children: t("permissionHint")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.diagnosticGroups,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: ModelSettingsPage_module_default.modelRow,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("microphone") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: micReady ? "done" : "warning" }),
									" ",
									t(micReady ? "permissionAllowed" : status === null ? "permissionUnknown" : "permissionNeeded")
								] }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									variant: "ghost",
									onClick: () => void open("microphone"),
									children: t("openMicSettings")
								})
							]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: ModelSettingsPage_module_default.modelRow,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("systemAudio") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: systemReady ? "done" : "warning" }),
									" ",
									t(systemReady ? "permissionVerified" : status?.system === "unsupported" ? "permissionUnsupported" : test > 0 && status !== null ? "permissionUnverified" : "permissionUnknown")
								] }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									variant: "ghost",
									onClick: () => void open("system"),
									children: t("openSystemSettings")
								})
							]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.description,
						children: t("permissionSettingsHint")
					}),
					error && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.error,
						role: "alert",
						children: t("permissionFailed")
					})
				]
			});
		}
		//#endregion
		//#region src/client/TranscriptSettings.tsx
		function okfAccepted(value) {
			if (typeof value !== "object" || value === null) return {
				directory: "",
				autoIngest: true
			};
			const fields = value;
			const directory = fields.okf_directory;
			const autoIngest = fields.okf_ingest;
			return {
				directory: typeof directory === "string" ? directory : "",
				autoIngest: typeof autoIngest === "boolean" ? autoIngest : true
			};
		}
		function OkfSettingsSection({ binding, t }) {
			const accepted = {
				directory: binding.directory,
				autoIngest: binding.autoIngest
			};
			const [draft, setDraft] = (0, react.useState)(null);
			const [picking, setPicking] = (0, react.useState)(false);
			const [failure, setFailure] = (0, react.useState)(null);
			const value = draft ?? accepted;
			const writable = binding.writable;
			const unchanged = value.directory.trim() === accepted.directory.trim() && value.autoIngest === accepted.autoIngest;
			const choose = async () => {
				setPicking(true);
				setFailure(null);
				try {
					const chosen = await binding.chooseDirectory();
					if (chosen !== null) setDraft({
						directory: chosen,
						autoIngest: value.autoIngest
					});
				} catch {
					setFailure("save");
				} finally {
					setPicking(false);
				}
			};
			const save = async () => {
				const next = value.directory.trim();
				if (next !== "" && !next.startsWith("/")) {
					setFailure("invalid");
					return;
				}
				setFailure(null);
				try {
					if (await binding.save({
						directory: next,
						autoIngest: value.autoIngest
					})) setDraft(null);
					else setFailure("save");
				} catch {
					setFailure("save");
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: ModelSettingsPage_module_default.card,
				"aria-label": t("okf"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: ModelSettingsPage_module_default.heading,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", {
							className: ModelSettingsPage_module_default.title,
							children: t("okf")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: ModelSettingsPage_module_default.description,
							children: t("okfConsent")
						})] })
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.downloadRouting,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelSettingsPage_module_default.label,
							children: t("okfFolder")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
							value: value.directory,
							placeholder: t("transcriptFolderUnset"),
							autoComplete: "off",
							spellCheck: false,
							disabled: !writable || picking,
							onChange: (event) => setDraft({
								directory: event.target.value,
								autoIngest: value.autoIngest
							})
						})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: ModelSettingsPage_module_default.runtimeRow,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: ModelSettingsPage_module_default.label,
								children: t("okfAutoIngest")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
								checked: value.autoIngest,
								label: t("okfAutoIngest"),
								disabled: !writable || picking,
								onChange: (next) => setDraft({
									directory: value.directory,
									autoIngest: next
								})
							})]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.downloadActions,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							variant: "outline",
							disabled: !writable || picking,
							onClick: () => {
								choose();
							},
							children: t("chooseFolder")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							disabled: !writable || picking || unchanged,
							onClick: () => {
								save();
							},
							children: t("save")
						})]
					}),
					failure === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.error,
						role: "status",
						children: t(failure === "invalid" ? "transcriptFolderInvalid" : "okfSaveFailed")
					})
				]
			});
		}
		/**
		* Default folder for exported transcripts and the Open knowledge base section.
		* The macOS chooser runs on the host, so the same dialog is available from the
		* recording panel when no folder is configured yet.
		*/
		/** The Config namespace this page edits, which is also the plugin entry id. */
		const APPEARANCE_NAMESPACE = "dsh-asr";
		/** The step the size slider moves by, as a fraction of the base size. */
		const SIZE_STEP = .05;
		function appearanceFailure(family) {
			if (family.trim() !== "" && !isSafeFontFamily(family)) return "unsafe";
			return null;
		}
		/**
		* Font family and text size for the plugin's own surfaces.
		*
		* Both are written as CSS custom properties on a live preview, so the change is
		* visible before it is saved; an untouched pair keeps DSH's typography.
		* @param props - the binding and the settings dictionary.
		*/
		function AppearanceSettingsSection({ binding, t }) {
			const [draft, setDraft] = (0, react.useState)(null);
			const [failure, setFailure] = (0, react.useState)(null);
			const [refusal, setRefusal] = (0, react.useState)(null);
			const [saving, setSaving] = (0, react.useState)(false);
			const familyId = (0, react.useId)();
			const sizeId = (0, react.useId)();
			const accepted = binding.value;
			const value = draft ?? accepted;
			const writable = binding.writable;
			const unchanged = value.family.trim() === accepted.family.trim() && value.scale === accepted.scale;
			const persist = async () => {
				const problem = appearanceFailure(value.family);
				if (problem !== null) {
					setFailure(problem);
					return;
				}
				setSaving(true);
				setFailure(null);
				setRefusal(null);
				try {
					if (await binding.save({
						family: value.family.trim(),
						scale: value.scale
					})) setDraft(null);
					else {
						setFailure("save");
						setRefusal(binding.refusal?.() ?? null);
					}
				} finally {
					setSaving(false);
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: ModelSettingsPage_module_default.card,
				"aria-label": t("appearance"),
				style: uiAppearanceStyle(value),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: ModelSettingsPage_module_default.label,
						children: t("appearance")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.description,
						children: t("appearanceIntro")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						htmlFor: familyId,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelSettingsPage_module_default.label,
							children: t("fontFamily")
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Input, {
						id: familyId,
						value: value.family,
						disabled: !writable,
						placeholder: t("fontFamilyDefault"),
						onChange: (event) => {
							setFailure(null);
							setDraft({
								family: event.target.value,
								scale: value.scale
							});
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: ModelSettingsPage_module_default.row,
						children: UI_FONT_CHOICES.map((choice) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							variant: "ghost",
							disabled: !writable,
							onClick: () => {
								setFailure(null);
								setDraft({
									family: choice.value,
									scale: value.scale
								});
							},
							children: t(choice.label === "system" ? "fontSystem" : choice.label === "Sans" ? "fontSans" : choice.label === "Serif" ? "fontSerif" : "fontMono")
						}, choice.value))
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						htmlFor: sizeId,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ModelSettingsPage_module_default.label,
							children: t("fontSize")
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						id: sizeId,
						type: "range",
						min: UI_FONT_SIZE_MIN,
						max: UI_FONT_SIZE_MAX,
						step: SIZE_STEP,
						value: value.scale,
						disabled: !writable,
						"aria-valuetext": `${settingsFontSizePx(value.scale)} px`,
						onChange: (event) => {
							setDraft({
								family: value.family,
								scale: Number(event.target.value)
							});
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.description,
						"aria-live": "polite",
						children: t("fontSizeValue").replace("{px}", String(settingsFontSizePx(value.scale))).replace("{panelPx}", String(panelFontSizePx(value.scale)))
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.description,
						"data-appearance-preview": "",
						style: { fontFamily: cssFontFamily(value.family) === "" ? void 0 : cssFontFamily(value.family) },
						children: t("appearancePreview")
					}),
					failure === "unsafe" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.error,
						role: "alert",
						children: t("fontFamilyUnsafe")
					}) : null,
					failure === "save" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ModelSettingsPage_module_default.error,
						role: "alert",
						"data-appearance-refusal": refusal === null ? "" : refusal,
						children: refusal === null ? t("appearanceSaveFailed") : `${t("appearanceSaveFailed")} (${refusal})`
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.row,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							disabled: !writable || saving || unchanged,
							onClick: () => void persist(),
							children: saving ? t("appearanceSaving") : t("save")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							variant: "ghost",
							disabled: draft === null,
							onClick: () => {
								setDraft(null);
								setFailure(null);
							},
							children: t("reset")
						})]
					})
				]
			});
		}
		/**
		* The plugin's settings page.
		*
		* Transcripts live in the database and a one-off save asks for its own file, so
		* there is no transcript folder to configure: the Open knowledge base section is
		* the whole page.
		*/
		function TranscriptSettings({ form, rpc, t, okf, remote }) {
			const writable = form?.state.writable === true && form.state.status === "ready";
			const chooseOkf = async () => {
				const result = await callRecordingRpc(rpc, "okf/choose-directory", {});
				if (result.ok && typeof result.value === "string") return result.value;
				if (!result.ok && result.error.message === "CANCELLED_BY_USER") return null;
				throw new Error("OKF_DIRECTORY_PICK_FAILED");
			};
			const saveOkf = async (next) => {
				const target = form;
				const fence = target?.state.revision;
				if (target === void 0 || fence === void 0) return false;
				try {
					return await target.mutate([{
						op: "set",
						path: ["okf_directory"],
						value: next.directory
					}, {
						op: "set",
						path: ["okf_ingest"],
						value: next.autoIngest
					}], fence);
				} catch {
					return false;
				}
			};
			const binding = okf ?? {
				...okfAccepted(form?.state.value),
				writable,
				chooseDirectory: chooseOkf,
				save: saveOkf
			};
			const lastRefusal = (0, react.useRef)(null);
			const saveAppearance = async (next) => {
				lastRefusal.current = null;
				const target = form;
				const fence = target?.state.revision;
				if (target === void 0 || fence === void 0) return false;
				const ops = [{
					op: "set",
					path: ["ui_font_family"],
					value: next.family
				}, {
					op: "set",
					path: ["ui_font_scale"],
					value: next.scale
				}];
				try {
					const accepted = await target.mutate(ops, fence);
					if (accepted || remote === void 0) return accepted;
					const answer = await remote.mutate(APPEARANCE_NAMESPACE, ops, fence).catch((error) => ({
						ok: false,
						error: { message: String(error) }
					}));
					lastRefusal.current = answer.ok ? null : answer.error.message;
					return answer.ok;
				} catch (error) {
					lastRefusal.current = String(error);
					return false;
				}
			};
			const appearance = {
				value: readUiAppearance(form?.state.value),
				writable,
				save: saveAppearance,
				refusal: () => lastRefusal.current
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(OkfSettingsSection, {
				binding,
				t
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(AppearanceSettingsSection, {
				binding: appearance,
				t
			})] });
		}
		//#endregion
		//#region src/client/ModelSettingsPage.tsx
		function ModelInstructions({ t }) {
			const [open, setOpen] = (0, react.useState)(false);
			const target = "--data-dir /path/to/plugin-data";
			const commands = [
				{
					label: t("base"),
					code: `stage /path/to/base.tar ${target}`
				},
				{
					label: t("punctuation"),
					code: `stage /path/to/punctuation.tar ${target}`
				},
				{
					label: t("diagnostics"),
					code: `doctor ${target}`
				}
			];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
				className: ModelSettingsPage_module_default.card,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
					icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconInfoOutlineRegular, {}),
					title: t("instructions"),
					open,
					expandable: true,
					expandOnRowClick: true,
					rowClassName: ModelSettingsPage_module_default.helpHeading,
					onToggle: () => setOpen((value) => !value),
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: ModelSettingsPage_module_default.instructions,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: ModelSettingsPage_module_default.description,
								children: t("delivery")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: ModelSettingsPage_module_default.description,
								children: t("stage")
							}),
							commands.map((command) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: ModelSettingsPage_module_default.command,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: ModelSettingsPage_module_default.label,
									children: command.label
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.CodeBlock, {
									code: `dsh plugin --profile web exec dsh-asr-assets ${command.code}`,
									lang: "sh",
									copyLabel: t("copy"),
									copiedLabel: t("copied"),
									toolbarLabels: {
										codeLabel: t("command"),
										wrapLabel: t("wrap"),
										unwrapLabel: t("unwrap")
									},
									wrap: true
								})]
							}, command.label))
						]
					})
				})
			});
		}
		function ModelDiagnostics({ status, t }) {
			const [open, setOpen] = (0, react.useState)(false);
			const [details, setDetails] = (0, react.useState)(false);
			const issues = [
				"base",
				"parakeet",
				"punctuation",
				"native"
			].flatMap((key) => status[key].issues.map((issue) => ({
				...issue,
				group: key
			})));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("section", {
				className: ModelSettingsPage_module_default.card,
				"aria-label": t("diagnostics"),
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
					icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconInfoOutlineRegular, {}),
					title: t("diagnostics"),
					open,
					expandable: true,
					expandOnRowClick: true,
					onToggle: () => setOpen((value) => !value),
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: ModelSettingsPage_module_default.description,
							children: t("diagnosticScope")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: ModelSettingsPage_module_default.diagnosticGroups,
							children: [
								"base",
								"parakeet",
								"punctuation",
								"native"
							].map((key) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: ModelSettingsPage_module_default.diagnosticGroup,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: ModelSettingsPage_module_default.modelTitle,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: ModelSettingsPage_module_default.label,
											children: t(key)
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: status[key].state === "ready" ? "done" : key === "punctuation" && status.mode === "base" ? "idle" : "warning" }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t(status[key].state) })
									]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: ModelSettingsPage_module_default.description,
									children: t(status[key].state === "ready" ? `${key}Ready` : `${key}Repair`)
								})]
							}, key))
						}),
						issues.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
							icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconInfoOutlineRegular, {}),
							title: t("technicalDetails"),
							open: details,
							expandable: true,
							expandOnRowClick: true,
							onToggle: () => setDetails((value) => !value),
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
								className: ModelSettingsPage_module_default.diagnostics,
								children: issues.map((issue) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [
									t(issue.group),
									" · ",
									issue.id,
									": ",
									issue.code
								] }, `${issue.group}:${issue.id}`))
							})
						}) : null
					]
				})
			});
		}
		function ModelSettingsPage({ form, rpc, t, remote }) {
			const [status, setStatus] = (0, react.useState)(null);
			const [error, setError] = (0, react.useState)(false);
			const [refresh, setRefresh] = (0, react.useState)(0);
			const [loading, setLoading] = (0, react.useState)(true);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				setLoading(true);
				readModelStatus(rpc, controller.signal).then((value) => {
					if (!controller.signal.aborted) {
						setStatus(value);
						setLoading(false);
						setError(false);
					}
				}, () => {
					if (!controller.signal.aborted) {
						setStatus(null);
						setLoading(false);
						setError(true);
					}
				});
				return () => controller.abort();
			}, [
				rpc,
				refresh,
				form?.state.revision
			]);
			const installed = (0, react.useCallback)(() => setRefresh((value) => value + 1), []);
			const appearance = readUiAppearance(form?.state.value);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: ModelSettingsPage_module_default.page,
				style: uiAppearanceStyle(appearance),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: ModelSettingsPage_module_default.heading,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", {
							className: ModelSettingsPage_module_default.title,
							children: t("assets")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: ModelSettingsPage_module_default.description,
							children: t("downloadIntro")
						})] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							variant: "ghost",
							icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconRefreshOutlineRegular, {}),
							onClick: installed,
							disabled: loading,
							children: t("refresh")
						})]
					}),
					loading ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: ModelSettingsPage_module_default.loading,
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "ongoing" }), t("loading")]
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelDownloadSettings, {
						form,
						rpc,
						t,
						models: status,
						onInstalled: installed
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(AppleSpeechSettings, {
						form,
						rpc,
						t,
						models: status
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingPermissionSettings, {
						rpc,
						t
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(TranscriptSettings, {
						form,
						rpc,
						t,
						remote
					}),
					error ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: ModelSettingsPage_module_default.error,
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, { state: "error" }), t("failed")]
					}) : null,
					status !== null ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelDiagnostics, {
						status,
						t
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelInstructions, {
						status,
						t
					})] }) : null
				]
			});
		}
		//#endregion
		//#region src/client/ModelSettingsBundle.tsx
		function ModelSettingsBundle({ source, rpc, t, remote }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelSettingsPage, {
				form: {
					state: (0, react.useSyncExternalStore)((0, react.useCallback)((listener) => source.subscribe(listener), [source]), (0, react.useCallback)(() => source.getSnapshot(), [source])),
					mutate: (ops, revision) => source.mutate(ops, revision)
				},
				rpc,
				t,
				remote
			});
		}
		//#endregion
		//#region src/client/model-settings-locales.ts
		const MODEL_SETTINGS_NAMESPACE = "dsh-asr.models";
		const modelZh = {
			permissions: "录音权限",
			permissionChecking: "检查中…",
			permissionTest: "检查录音权限",
			permissionHint: "检测不播放声音。首次使用可能请求授权。",
			microphone: "麦克风",
			systemAudio: "系统音频",
			permissionAllowed: "已允许",
			permissionVerified: "检测通过",
			permissionUnverified: "未通过",
			permissionNeeded: "未授权",
			permissionUnknown: "待检测",
			permissionUnsupported: "系统版本不支持",
			permissionFailed: "检测未完成，请检查系统权限后重试。",
			openMicSettings: "麦克风设置",
			openSystemSettings: "系统音频设置",
			permissionSettingsHint: "在系统设置中允许 DSHASRRecordingHelper。修改后重新检测。",
			customProxy: "自定义代理",
			configured: "已配置",
			notConfigured: "未配置",
			retry: "重试",
			configureProxy: "配置代理",
			saveRetry: "保存并重试",
			proxyRequired: "下载源连接失败，请配置代理后重试。",
			sourceUnavailable: "下载源暂时不可用，请稍后重试。",
			diskFull: "磁盘空间不足，请清理后重试。",
			storageFailed: "无法保存模型，请检查磁盘空间和目录权限。",
			verificationFailed: "模型文件校验未通过，请重新下载。",
			unsaved: "未保存",
			download: "下载",
			repair: "重新安装",
			baseSize: "278 MiB",
			punctuationSize: "274 MiB",
			parakeetSize: "640 MiB",
			connectionSettings: "自定义代理（可选）",
			downloadErrorTitle: "下载未完成",
			downloadTitle: "下载与安装",
			downloadIntro: "安装基础模型后即可录音与转写。",
			downloadBase: "下载基础模型",
			downloadPunctuation: "下载标点模型",
			downloadParakeet: "下载英文模型",
			cancelDownload: "取消下载",
			proxyAddress: "HTTP / HTTPS 代理地址",
			proxyHint: "仅用于 Hugging Face 备用下载。留空使用默认下载。",
			proxyInvalid: "请输入 HTTP / HTTPS 地址，不含账号密码、路径或参数。",
			downloadFailed: "下载未完成，请重试。",
			idle: "等待下载",
			downloading: "下载中",
			verifying: "校验中",
			installing: "安装中",
			completed: "安装完成",
			cancelled: "已取消",
			assets: "模型状态",
			baseDescription: "录音与转写所需的离线模型",
			punctuationDescription: "安装后，新录音与转写自动加标点",
			nativeDescription: "随插件提供的本地运行组件",
			parakeetDescription: "英文与欧洲语言模型，自带标点与大小写",
			diagnostics: "检查与诊断",
			copy: "复制命令",
			copied: "已复制",
			command: "命令",
			wrap: "自动换行",
			unwrap: "取消换行",
			transcripts: "转写导出",
			transcriptFolder: "默认保存位置",
			transcriptFolderHint: "导出 Markdown 转写时使用的文件夹。留空则在导出时询问。",
			transcriptFolderUnset: "尚未设置",
			chooseFolder: "选择文件夹…",
			transcriptFolderInvalid: "请输入绝对路径，或选择一个文件夹。",
			okf: "开放知识库",
			okfFolder: "知识库文件夹",
			okfAutoIngest: "自动收录新的转写",
			okfConsent: "开启后，该文件夹会成为 Git 仓库，每次收录的会议都会生成一个提交。",
			okfSaveFailed: "无法保存开放知识库设置。",
			appearance: "外观",
			appearanceIntro: "控制录音面板和本设置页的文字外观。",
			fontFamily: "字体",
			fontFamilyDefault: "留空则使用 DSH 的字体",
			fontSystem: "跟随",
			fontSans: "无衬线",
			fontSerif: "衬线",
			fontMono: "等宽",
			fontSize: "文字大小",
			fontSizeValue: "设置页 {px} px · 录音面板 {panelPx} px",
			appearancePreview: "预览：这条文字会随设置改变大小和字体。",
			fontFamilyUnsafe: "字体名称不能包含 ; & { } < > 引号或反斜杠。",
			appearanceSaveFailed: "无法保存外观设置。",
			appearanceSaving: "正在保存",
			reset: "重置",
			summary: "离线录音与转写 · 仅限 Apple Silicon Mac",
			title: "模型设置",
			base: "基础模型（必需）",
			punctuation: "标点模型（可选）",
			native: "本地推理组件",
			parakeet: "英文模型（可选）",
			ready: "已就绪",
			missing: "未安装",
			invalid: "需修复",
			current: "当前新任务模式",
			baseMode: "基础模式 · 无标点",
			enhancedMode: "增强模式 · 含标点",
			blocked: "请下载或修复上方模型。",
			loading: "正在校验模型…",
			failed: "模型状态读取失败，请重试。",
			refresh: "重新检查",
			save: "保存",
			saving: "保存中…",
			unavailable: "此配置暂不可用，请检查插件是否启用。",
			readOnly: "此连接无法保存设置。",
			conflict: "设置已被其他窗口修改，请重新打开后重试。",
			instructions: "开发者选项：手动导入与诊断命令",
			delivery: "以下命令用于 Web 模式；桌面版请在设置页下载和诊断。",
			stage: "请替换归档路径和数据目录。",
			dependencyRepair: "运行依赖需修复时，请重新安装匹配的插件包；doctor 可查看具体原因。",
			diagnosticScope: "检查模型和推理组件；不包含录音权限。",
			baseReady: "基础模型完整，可以录音与转写。",
			baseRepair: "请在上方下载或重新安装。",
			punctuationReady: "新录音与转写自动加标点。",
			punctuationRepair: "可跳过；需要标点时在上方下载。",
			parakeetReady: "英文与欧洲语言录音可直接转写，标点与大小写由模型给出。",
			parakeetRepair: "可跳过；处理英文会议录音时在上方下载。",
			nativeReady: "插件自带，无需另装。",
			nativeRepair: "请重新安装适用于本机的插件包。",
			technicalDetails: "技术详情",
			preparationSteps: "准备步骤",
			prepareDownload: "下载模型",
			prepareVerify: "校验模型文件",
			prepareInstall: "安装模型",
			appleSpeech: "Apple Speech（本机）",
			appleSpeechDescription: "使用 macOS 26 及以上的 Apple 本机语音识别；首次使用中文或英文前需安装对应的本机语言包。",
			appleLocale: "识别语言",
			appleLocalePlaceholder: "选择语言",
			appleLocaleInstalled: "已安装",
			appleLocaleNotInstalled: "未安装",
			appleInstall: "安装语言",
			appleInstalling: "正在安装 {locale}… {percent}%",
			appleLoading: "正在检查 Apple Speech…",
			appleLoadFailed: "无法读取 Apple Speech 语言状态。",
			appleUnsupportedOs: "Apple Speech 需要 macOS 26 或更高版本。",
			appleRuntimeUnavailable: "此安装包未包含可用的 Apple Speech 组件（{reason}）。",
			appleNoLocales: "系统未报告可用的 Apple Speech 语言。",
			appleLocaleUnavailable: "系统未提供此 Apple Speech 语言。",
			appleInstallNotAllowed: "不支持安装此语言。",
			appleInstallInProgress: "已有语言正在安装，请稍候。",
			appleInstallRequestFailed: "系统拒绝了语言安装请求。",
			appleInstallFailed: "语言安装未完成，请重试。",
			appleInstallNotCompleted: "语言安装未报告完成，请重试。",
			appleInstallAborted: "语言安装已取消。",
			appleInstallTimeout: "语言安装超时，请重试。",
			appleSaveFailed: "无法保存 Apple Speech 语言设置。",
			appleLocaleEn: "英语（美国）",
			appleLocaleZh: "中文（简体，中国）"
		};
		const modelEn = {
			permissions: "Recording permissions",
			permissionChecking: "Checking…",
			permissionTest: "Check recording permissions",
			permissionHint: "The check is silent. First use may request access.",
			microphone: "Microphone",
			systemAudio: "System audio",
			permissionAllowed: "Allowed",
			permissionVerified: "Verified",
			permissionUnverified: "Not verified",
			permissionNeeded: "Access needed",
			permissionUnknown: "Not verified",
			permissionUnsupported: "Unsupported macOS version",
			permissionFailed: "The check did not finish. Check system permissions and retry.",
			openMicSettings: "Microphone settings",
			openSystemSettings: "System audio settings",
			permissionSettingsHint: "Allow DSHASRRecordingHelper in System Settings, then run the check again.",
			customProxy: "Custom proxy",
			configured: "Configured",
			notConfigured: "Not configured",
			retry: "Retry",
			configureProxy: "Configure proxy",
			saveRetry: "Save and retry",
			proxyRequired: "Download sources could not be reached. Configure a proxy and retry.",
			sourceUnavailable: "The download source is unavailable. Retry later.",
			diskFull: "Not enough disk space. Free up space and retry.",
			storageFailed: "Cannot save models. Check disk space and directory permissions.",
			verificationFailed: "Model verification failed. Download again.",
			unsaved: "Unsaved",
			download: "Download",
			repair: "Reinstall",
			baseSize: "278 MiB",
			punctuationSize: "274 MiB",
			parakeetSize: "640 MiB",
			connectionSettings: "Custom proxy (optional)",
			downloadErrorTitle: "Download failed",
			downloadTitle: "Download and install",
			downloadIntro: "Install base models to record and transcribe.",
			downloadBase: "Download base models",
			downloadPunctuation: "Download punctuation",
			downloadParakeet: "Download English models",
			cancelDownload: "Cancel download",
			proxyAddress: "HTTP / HTTPS proxy address",
			proxyHint: "Only for Hugging Face fallback downloads. Leave blank for default downloads.",
			proxyInvalid: "Enter an HTTP / HTTPS address without credentials, paths or query parameters.",
			downloadFailed: "The download did not finish. Retry.",
			idle: "Waiting",
			downloading: "Downloading",
			verifying: "Verifying",
			installing: "Installing",
			completed: "Installed",
			cancelled: "Cancelled",
			assets: "Model status",
			baseDescription: "Offline models required for recording and transcription",
			punctuationDescription: "Adds punctuation to new recordings and transcripts after installation",
			nativeDescription: "Local runtime components included with the plugin",
			parakeetDescription: "English and European languages with built-in punctuation and casing",
			diagnostics: "Check and diagnose",
			copy: "Copy command",
			copied: "Copied",
			command: "Command",
			wrap: "Wrap lines",
			unwrap: "Unwrap lines",
			transcripts: "Transcript export",
			transcriptFolder: "Default save location",
			transcriptFolderHint: "Folder used when exporting Markdown transcripts. Leave empty to ask on export.",
			transcriptFolderUnset: "Not set",
			chooseFolder: "Choose folder…",
			transcriptFolderInvalid: "Enter an absolute path or choose a folder.",
			okf: "Open knowledge base",
			okfFolder: "Bundle folder",
			okfAutoIngest: "Ingest new transcripts automatically",
			okfConsent: "Turning this on makes the folder a Git repository, and every ingested meeting becomes one commit.",
			okfSaveFailed: "Could not save Open knowledge base settings.",
			appearance: "Appearance",
			appearanceIntro: "Type for the recording panel and this settings page.",
			fontFamily: "Font",
			fontFamilyDefault: "Leave empty to keep the DSH font",
			fontSystem: "System",
			fontSans: "Sans",
			fontSerif: "Serif",
			fontMono: "Mono",
			fontSize: "Text size",
			fontSizeValue: "{px} px here · {panelPx} px in the panel",
			appearancePreview: "Preview: this line follows the font and size you pick.",
			fontFamilyUnsafe: "A font family cannot contain ; & { } < > quotes or a backslash.",
			appearanceSaveFailed: "Could not save the appearance settings.",
			appearanceSaving: "Saving",
			reset: "Reset",
			summary: "Offline recording and transcription · Apple Silicon Mac only",
			title: "Models and transcription mode",
			base: "Base models (required)",
			punctuation: "Punctuation models (optional)",
			native: "Local inference components",
			parakeet: "English models (optional)",
			ready: "Ready",
			missing: "Not installed",
			invalid: "Needs repair",
			current: "Mode for new tasks",
			baseMode: "Base · no punctuation",
			enhancedMode: "Enhanced · punctuation",
			blocked: "Download or repair the models above.",
			loading: "Verifying models…",
			failed: "Cannot read model status. Retry.",
			refresh: "Check again",
			save: "Save",
			saving: "Saving…",
			unavailable: "Configuration unavailable. Check that the plugin is enabled.",
			readOnly: "This connection cannot save settings.",
			conflict: "Save refused; another window may have changed the configuration. Reopen this page and retry.",
			instructions: "Developer options: manual import and diagnostic commands",
			delivery: "These commands are for Web mode. Use plugin settings for desktop downloads and diagnostics.",
			stage: "Replace the archive paths and data directory.",
			dependencyRepair: "Reinstall a matching plugin package to repair runtime dependencies. Run doctor for details.",
			diagnosticScope: "Checks models and inference components, not recording permissions.",
			baseReady: "Base models are complete and ready for recording and transcription.",
			baseRepair: "Download or reinstall the base models above before recording.",
			punctuationReady: "New recordings and transcripts use punctuation automatically.",
			punctuationRepair: "Optional. Download above if you need punctuation.",
			parakeetReady: "English and European speech transcribes directly; punctuation and casing come from the model.",
			parakeetRepair: "Optional. Download above to process English meeting recordings.",
			nativeReady: "Included with the plugin; no separate installation needed.",
			nativeRepair: "Reinstall a plugin package compatible with this computer.",
			technicalDetails: "Technical details",
			preparationSteps: "Preparation steps",
			prepareDownload: "Download models",
			prepareVerify: "Verify model files",
			prepareInstall: "Install models",
			appleSpeech: "Apple Speech (on-device)",
			appleSpeechDescription: "Uses Apple's on-device speech recognition on macOS 26 or later. Install the matching on-device language pack before first use in Chinese or English.",
			appleLocale: "Recognition language",
			appleLocalePlaceholder: "Choose a language",
			appleLocaleInstalled: "Installed",
			appleLocaleNotInstalled: "Not installed",
			appleInstall: "Install language",
			appleInstalling: "Installing {locale}… {percent}%",
			appleLoading: "Checking Apple Speech…",
			appleLoadFailed: "Could not read Apple Speech language status.",
			appleUnsupportedOs: "Apple Speech requires macOS 26 or later.",
			appleRuntimeUnavailable: "This build does not include usable Apple Speech components ({reason}).",
			appleNoLocales: "The system reported no available Apple Speech languages.",
			appleLocaleUnavailable: "This Apple Speech language is not available from the system.",
			appleInstallNotAllowed: "This language cannot be installed.",
			appleInstallInProgress: "Another language is already being installed.",
			appleInstallRequestFailed: "The system rejected the language installation request.",
			appleInstallFailed: "The language installation did not finish. Retry.",
			appleInstallNotCompleted: "The language installation did not report completion. Retry.",
			appleInstallAborted: "The language installation was cancelled.",
			appleInstallTimeout: "The language installation timed out. Retry.",
			appleSaveFailed: "Could not save the Apple Speech language setting.",
			appleLocaleEn: "English (United States)",
			appleLocaleZh: "Chinese (Simplified, China)"
		};
		//#endregion
		//#region src/client/current-session.ts
		function currentSessionId(ctx) {
			return Object.values(ctx.sessions.list.getSnapshot().byId).find((session) => (session.retainedBy.mainView ?? 0) > 0)?.id;
		}
		//#endregion
		//#region src/client/meeting-reference-auto-state.ts
		function begin(event) {
			const mode = event.mode ?? "auto";
			return {
				effect: mode === "auto" && !event.present ? "insert" : "none",
				state: {
					initialized: true,
					inputPhase: event.inputPhase,
					meetingId: event.meetingId,
					mode,
					present: event.present
				}
			};
		}
		function observe(state, event) {
			const next = {
				...state,
				inputPhase: event.inputPhase,
				present: event.present
			};
			if (state.mode === "suppressed" || event.selfMutation || !state.present || event.present) return {
				effect: "none",
				state: next
			};
			if (state.inputPhase === "submitting" && event.inputPhase === "plain") return {
				effect: "insert",
				state: next
			};
			return {
				effect: "none",
				state: {
					...next,
					mode: "suppressed"
				}
			};
		}
		function reduceAutoReference(state, event) {
			if (event.type === "restore" || event.type === "activate") return begin(event);
			if (event.type === "retire") return event.meetingId === state?.meetingId ? {
				effect: "none",
				state: null
			} : {
				effect: "none",
				state
			};
			if (event.type === "join") {
				const next = state?.meetingId === event.meetingId ? {
					...state,
					mode: "auto"
				} : {
					initialized: true,
					inputPhase: "plain",
					meetingId: event.meetingId,
					mode: "auto",
					present: false
				};
				return {
					effect: next.present ? "none" : "insert",
					state: next
				};
			}
			if (event.type === "observe") return state === null ? {
				effect: "none",
				state
			} : observe(state, event);
			return {
				effect: "none",
				state
			};
		}
		//#endregion
		//#region src/client/meeting-reference-source.ts
		const UUID_PATTERN$3 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
		const URI_PREFIX = "](dsh-meeting:";
		const ESCAPED_LABEL_CHARACTERS = new Set([
			"\\",
			"[",
			"]",
			"(",
			")"
		]);
		const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f]/u;
		function invalidReference() {
			throw new Error("INVALID_MEETING_REFERENCE");
		}
		function validateIdentity(identity) {
			if (!UUID_PATTERN$3.test(identity.meetingId) || identity.label.length < 1 || identity.label.length > 255 || CONTROL_CHARACTER.test(identity.label)) invalidReference();
		}
		function escapeLabel(label) {
			let escaped = "";
			for (const character of label) escaped += ESCAPED_LABEL_CHARACTERS.has(character) ? `\\${character}` : character;
			return escaped;
		}
		function unescapeLabel(value) {
			let label = "";
			for (let index = 0; index < value.length; index += 1) {
				const character = value[index];
				if (CONTROL_CHARACTER.test(character)) invalidReference();
				if (character !== "\\") {
					if (ESCAPED_LABEL_CHARACTERS.has(character)) invalidReference();
					label += character;
					continue;
				}
				const escaped = value[index + 1];
				if (escaped === void 0 || !ESCAPED_LABEL_CHARACTERS.has(escaped)) invalidReference();
				label += escaped;
				index += 1;
			}
			return label;
		}
		function formatMeetingReference(identity) {
			validateIdentity(identity);
			return `@[${escapeLabel(identity.label)}](dsh-meeting:${identity.meetingId})`;
		}
		function parseMeetingReference(mention) {
			const marker = mention.lastIndexOf(URI_PREFIX);
			if (!mention.startsWith("@[") || marker < 2 || !mention.endsWith(")")) invalidReference();
			const identity = {
				meetingId: mention.slice(marker + 14, -1),
				label: unescapeLabel(mention.slice(2, marker))
			};
			validateIdentity(identity);
			if (formatMeetingReference(identity) !== mention) invalidReference();
			return identity;
		}
		function parseCandidateValue(value) {
			if (value === void 0) return null;
			try {
				const parsed = JSON.parse(value);
				if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
				const record = parsed;
				if (Object.keys(record).length !== 2 || typeof record.meetingId !== "string" || typeof record.label !== "string") return null;
				const identity = {
					meetingId: record.meetingId,
					label: record.label
				};
				formatMeetingReference(identity);
				return identity;
			} catch {
				return null;
			}
		}
		function durationClock(milliseconds) {
			const totalSeconds = Math.floor(milliseconds / 1e3);
			const seconds = String(totalSeconds % 60).padStart(2, "0");
			const totalMinutes = Math.floor(totalSeconds / 60);
			if (totalMinutes < 60) return `${totalMinutes}:${seconds}`;
			return `${Math.floor(totalMinutes / 60)}:${String(totalMinutes % 60).padStart(2, "0")}:${seconds}`;
		}
		function candidateDescription(candidate, locale, translate) {
			const timestamp = candidate.started_at ?? candidate.created_at;
			const time = new Intl.DateTimeFormat(locale, {
				dateStyle: "short",
				timeStyle: "short"
			}).format(new Date(timestamp));
			const elapsed = candidate.recording_elapsed_ms === null ? null : translate("time.elapsed", { value: durationClock(candidate.recording_elapsed_ms) });
			const duration = candidate.duration_ms === null ? null : translate("time.duration", { value: durationClock(candidate.duration_ms) });
			return [
				translate(`phase.${candidate.phase}`),
				time,
				elapsed ?? duration
			].filter((part) => part !== null).join(" · ");
		}
		function sourceCandidate(candidate, locale, translate) {
			return {
				name: candidate.label,
				description: candidateDescription(candidate, locale, translate),
				section: translate("section.meetings"),
				value: JSON.stringify({
					meetingId: candidate.meeting_id,
					label: candidate.label
				})
			};
		}
		function pickReference(options, candidate, sessionId) {
			const identity = parseCandidateValue(candidate.value);
			if (identity === null) return void 0;
			if (options.hasReference(sessionId, identity.meetingId)) return { text: "" };
			const mention = formatMeetingReference(identity);
			return { insert: {
				source: "meeting-reference",
				ref: mention,
				label: identity.label,
				clipboardText: mention
			} };
		}
		function referenceCodec(options) {
			return {
				clipboardText(ref) {
					parseMeetingReference(ref);
					return ref;
				},
				async serialize(ref, signal) {
					const identity = parseMeetingReference(ref);
					if ((await options.client.resolveMeetingReference({
						locale: options.locale(),
						meeting_id: identity.meetingId
					}, signal)).meeting_id !== identity.meetingId) invalidReference();
					return ref;
				}
			};
		}
		function createMeetingReferenceSource(options) {
			return {
				trigger: "@",
				name: "meeting-reference",
				order: 1,
				showGroupTitle: false,
				async candidates(session, request) {
					const locale = options.locale();
					const candidates = await options.client.referenceCandidates({
						session_id: session.sessionId,
						locale,
						...request.query.trim() === "" ? {} : { query: request.query }
					}, request.signal);
					if (request.signal.aborted) return [];
					return candidates.map((candidate) => sourceCandidate(candidate, locale, options.translate));
				},
				onPick({ candidate, session }) {
					return pickReference(options, candidate, session.sessionId);
				},
				codec: referenceCodec(options)
			};
		}
		//#endregion
		//#region src/client/meeting-reference-coordinator.ts
		const STORAGE_PREFIX = "dsh-asr:meeting-reference:";
		const UUID_PATTERN$2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
		function normalizeInputPhase(phase) {
			return phase === "sending" ? "submitting" : phase;
		}
		var MemorySessionStorage = class {
			values = /* @__PURE__ */ new Map();
			get length() {
				return this.values.size;
			}
			clear() {
				this.values.clear();
			}
			getItem(key) {
				return this.values.get(key) ?? null;
			}
			key(index) {
				return [...this.values.keys()][index] ?? null;
			}
			removeItem(key) {
				this.values.delete(key);
			}
			setItem(key, value) {
				this.values.set(key, value);
			}
		};
		function defaultStorage() {
			try {
				return globalThis.sessionStorage ?? new MemorySessionStorage();
			} catch {
				return new MemorySessionStorage();
			}
		}
		function active(view) {
			return view !== null && [
				"starting",
				"recording",
				"finalizing"
			].includes(view.phase);
		}
		function keyFor(sessionId) {
			return `${STORAGE_PREFIX}${sessionId}`;
		}
		function parsePersisted(value) {
			if (value === null) return null;
			try {
				const parsed = JSON.parse(value);
				if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || Object.keys(parsed).length !== 2 || typeof parsed.meeting_id !== "string" || !UUID_PATTERN$2.test(parsed.meeting_id) || parsed.mode !== "auto" && parsed.mode !== "suppressed") return null;
				return {
					meetingId: parsed.meeting_id,
					mode: parsed.mode
				};
			} catch {
				return null;
			}
		}
		function hasReference(input, meetingId) {
			return input.state.getSnapshot().occurrences.some((occurrence) => {
				if (occurrence.source !== "meeting-reference") return false;
				try {
					return parseMeetingReference(occurrence.ref).meetingId === meetingId;
				} catch {
					return false;
				}
			});
		}
		var MeetingReferenceCoordinator = class {
			lifetime = new AbortController();
			currentRecording = null;
			insertions = /* @__PURE__ */ new Map();
			storage;
			trackers = /* @__PURE__ */ new Map();
			unsubscribeSessions;
			constructor(options) {
				this.options = options;
				this.storage = options.storage ?? defaultStorage();
				this.unsubscribeSessions = options.ctx.sessions.list.subscribe(() => this.reconcileSessions());
				this.reconcileSessions();
			}
			async recordingStarted(view, sessionId) {
				this.observeRecording(view);
				if (!active(view) || sessionId === void 0 || !this.sessionExists(sessionId)) return;
				await this.activateSession(sessionId, view.meetingId);
			}
			observeRecording(view) {
				if (!active(view)) {
					this.currentRecording = null;
					this.retireOtherMeetings();
					return;
				}
				this.retireOtherMeetings(view.meetingId);
				this.currentRecording = view;
				this.restoreMeeting(view.meetingId);
			}
			async join(view) {
				this.observeRecording(view);
				const sessionId = await this.addressSession();
				if (view === null) {
					const scope = this.options.ctx.sessions.scope(sessionId);
					const input = this.inputFor(sessionId);
					if (scope === void 0 || input === null) throw new Error("NO_SESSION_AVAILABLE");
					const { draft, draftRev } = input.state.getSnapshot();
					input.focus();
					this.options.ctx.inputTriggers.sessionOf(scope).toggleSource("meeting-reference", {
						trigger: "@",
						query: "",
						quoted: false,
						position: "inline",
						span: {
							start: draft.length,
							end: draft.length,
							draftRev
						}
					});
					return;
				}
				if (active(view)) await this.activateSession(sessionId, view.meetingId);
				else await this.insertOnce(sessionId, view.meetingId);
			}
			dispose() {
				this.lifetime.abort();
				this.unsubscribeSessions();
				for (const tracker of this.trackers.values()) tracker.unsubscribe();
				this.trackers.clear();
			}
			async addressSession() {
				const current = currentSessionId(this.options.ctx);
				if (current !== void 0) {
					this.options.ctx.uiWorkspace.openSession(current);
					return current;
				}
				this.options.ctx.uiWorkspace.startSession();
				return this.waitForSession();
			}
			waitForSession() {
				const list = this.options.ctx.sessions.list;
				const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(1e4)]);
				return new Promise((resolve, reject) => {
					let unsubscribe = () => {};
					const cleanup = () => {
						unsubscribe();
						signal.removeEventListener("abort", abort);
					};
					const abort = () => {
						cleanup();
						reject(/* @__PURE__ */ new Error("NO_SESSION_AVAILABLE"));
					};
					const changed = () => {
						const current = currentSessionId(this.options.ctx);
						if (current !== void 0) {
							cleanup();
							resolve(current);
						}
					};
					unsubscribe = list.subscribe(changed);
					signal.addEventListener("abort", abort, { once: true });
					if (signal.aborted) abort();
					else changed();
				});
			}
			async activateSession(sessionId, meetingId) {
				const tracker = this.trackers.get(sessionId) ?? this.attach(sessionId, {
					meetingId,
					mode: "auto"
				});
				if (tracker === null) return;
				const reduction = reduceAutoReference(tracker.state, {
					type: "join",
					meetingId
				});
				this.adopt(sessionId, reduction);
				if (reduction.effect === "insert") await this.ensureReference(sessionId);
			}
			attach(sessionId, persisted) {
				const input = this.inputFor(sessionId);
				if (input === null) return null;
				const reduction = reduceAutoReference(null, {
					type: "restore",
					inputPhase: normalizeInputPhase(input.state.getSnapshot().phase),
					meetingId: persisted.meetingId,
					mode: persisted.mode,
					present: hasReference(input, persisted.meetingId)
				});
				if (reduction.state === null) return null;
				const tracker = {
					input,
					selfMutation: false,
					state: reduction.state,
					unsubscribe: input.state.subscribe(() => this.observeInput(sessionId))
				};
				this.trackers.set(sessionId, tracker);
				this.writeState(sessionId, tracker.state);
				if (reduction.effect === "insert") this.ensureReference(sessionId);
				return tracker;
			}
			observeInput(sessionId) {
				const tracker = this.trackers.get(sessionId);
				if (tracker === void 0) return;
				const snapshot = tracker.input.state.getSnapshot();
				const reduction = reduceAutoReference(tracker.state, {
					type: "observe",
					inputPhase: normalizeInputPhase(snapshot.phase),
					present: hasReference(tracker.input, tracker.state.meetingId),
					selfMutation: tracker.selfMutation
				});
				this.adopt(sessionId, reduction);
				if (reduction.effect === "insert") this.ensureReference(sessionId);
			}
			adopt(sessionId, reduction) {
				const tracker = this.trackers.get(sessionId);
				if (tracker === void 0) return;
				if (reduction.state === null) {
					this.removeSession(sessionId);
					return;
				}
				tracker.state = reduction.state;
				this.writeState(sessionId, reduction.state);
			}
			ensureReference(sessionId) {
				const pending = this.insertions.get(sessionId);
				if (pending !== void 0) return pending;
				const operation = this.doEnsureReference(sessionId).finally(() => {
					if (this.insertions.get(sessionId) === operation) this.insertions.delete(sessionId);
				});
				this.insertions.set(sessionId, operation);
				return operation;
			}
			async doEnsureReference(sessionId) {
				const tracker = this.trackers.get(sessionId);
				const recording = this.currentRecording;
				if (tracker === void 0 || tracker.state.mode !== "auto" || !active(recording) || recording.meetingId !== tracker.state.meetingId) return;
				const identity = await this.resolveIdentity(recording.meetingId);
				const current = this.trackers.get(sessionId);
				if (current !== tracker || current.state.mode !== "auto" || hasReference(current.input, identity.meetingId)) return;
				current.selfMutation = true;
				try {
					this.insert(current.input, identity);
				} finally {
					current.selfMutation = false;
				}
			}
			async insertOnce(sessionId, meetingId) {
				const input = this.inputFor(sessionId);
				if (input === null || hasReference(input, meetingId)) return;
				this.insert(input, await this.resolveIdentity(meetingId));
			}
			insert(input, identity) {
				const snapshot = input.state.getSnapshot();
				const mention = formatMeetingReference(identity);
				input.insertReference({
					source: "meeting-reference",
					ref: mention,
					label: identity.label,
					clipboardText: mention
				}, {
					start: snapshot.draft.length,
					end: snapshot.draft.length,
					draftRev: snapshot.draftRev
				});
			}
			async resolveIdentity(meetingId) {
				try {
					const candidate = await this.options.client.resolveMeetingReference({
						locale: this.options.ctx.locale.getLocale().active,
						meeting_id: meetingId
					});
					const identity = {
						meetingId: candidate.meeting_id,
						label: candidate.label
					};
					formatMeetingReference(identity);
					if (identity.meetingId === meetingId) return identity;
				} catch {}
				return {
					meetingId,
					label: this.options.translate("auto.current")
				};
			}
			restoreMeeting(meetingId) {
				for (const [sessionId, persisted] of this.persistedEntries()) if (persisted.meetingId === meetingId && this.sessionExists(sessionId) && !this.trackers.has(sessionId)) this.attach(sessionId, persisted);
			}
			retireOtherMeetings(keepMeetingId) {
				for (const [sessionId, persisted] of this.persistedEntries()) if (persisted.meetingId !== keepMeetingId) this.removeSession(sessionId);
			}
			reconcileSessions() {
				const list = this.options.ctx.sessions.list.getSnapshot();
				if (list.phase !== "ready") return;
				for (const [sessionId] of this.persistedEntries()) if (list.byId[sessionId] === void 0) this.removeSession(sessionId);
			}
			persistedEntries() {
				const entries = [];
				const keys = Array.from({ length: this.storage.length }, (_, index) => this.storage.key(index));
				for (const key of keys) {
					if (key === null || !key.startsWith(STORAGE_PREFIX)) continue;
					const sessionId = key.slice(26);
					const persisted = parsePersisted(this.storage.getItem(key));
					if (sessionId === "" || persisted === null) this.storage.removeItem(key);
					else entries.push([sessionId, persisted]);
				}
				return entries;
			}
			inputFor(sessionId) {
				const scope = this.options.ctx.sessions.scope(sessionId);
				return scope === void 0 ? null : this.options.ctx.conversation.input.for(scope);
			}
			sessionExists(sessionId) {
				return this.options.ctx.sessions.list.getSnapshot().byId[sessionId] !== void 0;
			}
			writeState(sessionId, state) {
				this.storage.setItem(keyFor(sessionId), JSON.stringify({
					meeting_id: state.meetingId,
					mode: state.mode
				}));
			}
			removeSession(sessionId) {
				this.trackers.get(sessionId)?.unsubscribe();
				this.trackers.delete(sessionId);
				this.storage.removeItem(keyFor(sessionId));
			}
		};
		//#endregion
		//#region src/client/meeting-reference-locales.ts
		const MEETING_REFERENCE_LOCALE_NAMESPACE = "dsh-asr.meeting-reference";
		const zh = {
			"auto.current": "当前录制会议",
			"section.meetings": "会议",
			"phase.starting": "正在启动",
			"phase.recording": "录音中",
			"phase.paused": "已暂停",
			"phase.finalizing": "正在整理转写",
			"phase.processing": "处理中",
			"phase.completed": "已完成",
			"phase.empty": "无语音",
			"phase.partial": "部分完成",
			"phase.failed": "失败",
			"phase.cancelled": "已取消",
			"time.elapsed": "已录 {value}",
			"time.duration": "时长 {value}",
			"panel.stopping": "正在停止录音",
			"panel.aria": "录音助手",
			"panel.toggle": "显示或隐藏录音面板",
			"panel.pause": "暂停录音",
			"panel.resume": "继续录音",
			"panel.audioOpen": "在访达中显示音频",
			"panel.untitled": "无标题会议",
			"panel.refreshMeetings": "刷新会议",
			"panel.meetingsLiveHint": "运行中的录音和转写会自动出现在这里。",
			"panel.storedVersion": "v{version} · 只读",
			"panel.indicatorRecording": "正在录音",
			"panel.indicatorPaused": "录音已暂停",
			"panel.indicatorProcessing": "正在转写或整理",
			"panel.storedTitle": "已保存的转写",
			"panel.storedEmptyTranscript": "该会议没有已提交的转写。",
			"panel.deleteMeeting": "删除会议",
			"panel.deleteMeetingConfirm": "永久删除此会议及其音频？知识库不会被修改。",
			"panel.deleteMeetingFailed": "无法删除该会议。",
			"panel.ingest": "摄取到知识库",
			"panel.ingestUnavailable": "没有可摄取的已提交转写。",
			"panel.ingestNotConfigured": "请先在设置里选择知识库文件夹。",
			"panel.ingestNoTranscript": "该会议还没有已提交的转写。",
			"panel.ingestBusy": "知识库正忙，请稍后重试。",
			"panel.ingestNoModel": "请先在 DSH 设置中选择模型。",
			"panel.ingestFailed": "无法将该会议加入知识库。",
			"panel.transcriptFailed": "无法读取该转写。",
			"panel.audioMissing": "音频已删除",
			"panel.audioDelete": "永久删除音频",
			"panel.audioDeleteConfirm": "再次点击以永久删除音频",
			"panel.audioDeleted": "音频已删除，释放 {megabytes} MB",
			"panel.audioDeleteFailed": "无法删除音频",
			"panel.audioRevealFailed": "无法打开音频文件",
			"panel.pausing": "正在暂停…",
			"panel.resuming": "正在继续…",
			"panel.section.meetings": "会议",
			"panel.section.preview": "转写预览",
			"panel.state.recording": "录音中",
			"panel.state.transcribing": "转写中",
			"panel.state.ingested": "已入库",
			"panel.state.failed": "失败",
			"panel.state.idle": "未处理",
			"panel.runningFor": "已运行 {seconds} 秒",
			"panel.meetingsEmpty": "还没有会议。",
			"panel.meetingsLoading": "正在加载会议…",
			"panel.meetingsFailed": "无法加载会议列表。",
			"panel.title": "录音助手",
			"panel.phase.none": "未录音",
			"panel.start": "开始录音",
			"panel.stop": "停止录音",
			"panel.startNew": "开始新录音",
			"panel.readyHint": "开始录音后，这里会显示本次录音的完整草稿。",
			"panel.mic": "麦克风",
			"panel.system": "系统音频",
			"panel.micOn": "麦克风 开",
			"panel.micOff": "麦克风 关",
			"panel.systemOn": "系统音频 开",
			"panel.systemOff": "系统音频 关",
			"panel.join": "@加入",
			"panel.draftWaiting": "等待首段草稿",
			"panel.draftFresh": "草稿更新于 {seconds} 秒前",
			"panel.draftStale": "草稿暂时落后，录音仍在继续",
			"panel.finalization": "停止后 {seconds} 秒完成提交",
			"panel.previewAria": "录音草稿",
			"panel.previewSpeaker": "草稿",
			"panel.expand": "展开录音助手",
			"panel.collapse": "收起录音助手",
			"panel.move": "移动录音助手",
			"panel.resize": "调整草稿面积",
			"panel.reset": "恢复窗口内位置",
			"panel.recognizer": "识别引擎",
			"panel.recognizerHint": "下一次录音使用的识别引擎。Paraformer 识别中文；Parakeet 是一个多语言模型，覆盖英语及其他 24 种欧洲语言；Apple Speech 使用 Apple 设置中选择的本机语言（macOS 26 及以上）。",
			"panel.recognizerParaformer": "Paraformer · 中文",
			"panel.recognizerParakeet": "Parakeet · 25 种欧洲语言",
			"panel.recognizerAppleEnglish": "Apple Speech · 英语（美国）",
			"panel.recognizerAppleChinese": "Apple Speech · 中文（简体，中国）",
			"panel.recognizerAppleLocale": "Apple Speech · {locale}",
			"panel.recognizerAppleUnset": "Apple Speech · 请在设置中选择语言",
			"panel.micDevice": "选择麦克风设备",
			"panel.systemDevice": "选择录音输出设备",
			"panel.deviceDefault": "跟随系统默认",
			"panel.devicesUnavailable": "未能读取可用设备",
			"panel.previewHint": "本次录音草稿 · 正式原稿请通过 @ 引用会议",
			"panel.activity": "录音状态指示（不是声音音量）",
			"panel.track.on": "采集中",
			"panel.track.off": "已关闭",
			"panel.track.failed": "采集失败",
			"panel.track.noSignal": "尚未收到声音",
			"panel.waitingForSound": "等待声音",
			"panel.systemNoSignal": "系统音频无声：先播放声音。仍无声时，在系统设置 → 隐私与安全性 → 录屏与系统录音（或仅系统录音）中开启 DSHASRRecordingHelper，再关闭并重新开启系统音频。",
			"panel.micDenied": "麦克风未授权。请在插件设置中检查录音权限，或到系统设置允许 DSHASRRecordingHelper 后重试。",
			"panel.systemDenied": "系统录音未授权。请在系统设置中允许 DSHASRRecordingHelper 后重试。",
			"panel.error.systemCheck": "系统音频检测未通过。请在插件设置中检查录音权限和声音输出，再重试。",
			"panel.error.unsupported": "系统音频录制需要 macOS 14.2 或更高版本。",
			"panel.error.models": "模型尚未准备好。请到插件设置下载或修复模型。",
			"panel.error.component": "录音组件不完整或不兼容。请重新安装适用于本机的插件。",
			"panel.error.worker": "转写组件运行异常。请重试；若再次失败，请更新插件。",
			"panel.error.helper": "录音组件未正常响应。请停止后重试。",
			"panel.error.permissionCheck": "无法完成录音权限检查。请检查系统设置后重试。",
			"panel.error.storage": "无法读取或保存录音。请检查磁盘空间和数据目录权限。",
			"panel.error.busy": "已有任务正在运行，或另一实例正在使用录音数据。请结束后重试。",
			"panel.error.resources": "可用内存不足。请关闭占用内存的应用后重试。",
			"panel.error.cancelled": "已取消。",
			"panel.error.state": "录音状态已变化。请刷新页面后重试。",
			"panel.error.generic": "操作未完成。请重试；若再次失败，请查看技术详情。",
			"panel.error.details": "技术详情",
			"panel.export": "导出转写",
			"panel.exportHint": "保存转写 Markdown",
			"panel.exporting": "正在导出转写",
			"panel.exportSaved": "已保存到 {path}",
			"panel.error.export": "无法导出转写。请检查保存位置、文件夹权限后重试。",
			"panel.error.exportDirectory": "尚未设置转写保存位置。请在插件设置中选择文件夹，或按住 ⌥ 导出以选择位置。",
			"panel.noSession": "请先创建或选择一个工作区",
			"panel.import": "导入音频",
			"panel.importBusy": "正在导入音频",
			"panel.importing": "开始一次导入，选择要转写的音频文件",
			"panel.importDisabled.busy": "先等待当前录音操作完成，再导入音频。",
			"panel.importDisabled.recording": "先停止当前录音，再导入音频。",
			"panel.importDisabled.processing": "当前录音还在整理转写，完成后才能导入音频。",
			"panel.error.import": "无法导入该音频文件。请确认它是受支持的格式，并在本地读取后再试。",
			"panel.error.importUnavailable": "此电脑无法打开文件选择器，暂时不能导入音频。",
			"panel.attribution": "说话人名称",
			"panel.attributionHint": "这些名称只写入导出文件，已保存的转写仍保留原来的说话人标签。",
			"panel.attributionDuplicate": "同一个名称分配给了多位说话人：{names}。请为每位说话人使用不同的名称。",
			"panel.attributionSaving": "正在保存名称…",
			"panel.attributionSaveFailed": "说话人名称未能保存。请检查名称后重试；导出仍会使用当前输入的名称。",
			"panel.attributionLoadFailed": "未能读取已保存的说话人名称。",
			"panel.error.exportSpeaker": "转写已保存，但说话人名称没有写入。请检查名称后重新导出。",
			"panel.error.exportSpeakerDuplicate": "有两位说话人使用了同一个名称，转写未导出。请改用不同的名称后重试。"
		};
		const en = {
			"auto.current": "Current recording",
			"section.meetings": "Meetings",
			"phase.starting": "Starting",
			"phase.recording": "Recording",
			"phase.paused": "Paused",
			"phase.finalizing": "Preparing transcript",
			"panel.stopping": "Stopping recording",
			"phase.processing": "Processing",
			"phase.completed": "Completed",
			"phase.empty": "No speech",
			"phase.partial": "Partially completed",
			"phase.failed": "Failed",
			"phase.cancelled": "Cancelled",
			"time.elapsed": "{value} elapsed",
			"time.duration": "Duration {value}",
			"panel.aria": "Recording assistant",
			"panel.toggle": "Show or hide the recording panel",
			"panel.pause": "Pause recording",
			"panel.resume": "Resume recording",
			"panel.audioOpen": "Show the audio file in Finder",
			"panel.untitled": "Untitled meeting",
			"panel.refreshMeetings": "Refresh meetings",
			"panel.meetingsLiveHint": "Recordings and transcriptions in progress appear here on their own.",
			"panel.storedVersion": "v{version} · read-only",
			"panel.indicatorRecording": "Recording",
			"panel.indicatorPaused": "Recording paused",
			"panel.indicatorProcessing": "Transcribing or ingesting",
			"panel.storedTitle": "Saved transcript",
			"panel.storedEmptyTranscript": "This meeting has no committed transcript.",
			"panel.deleteMeeting": "Delete meeting",
			"panel.deleteMeetingConfirm": "Delete this meeting and its audio for good? The knowledge base is left untouched.",
			"panel.deleteMeetingFailed": "The meeting could not be deleted.",
			"panel.ingest": "Ingest into the knowledge base",
			"panel.ingestUnavailable": "No committed transcript to ingest yet.",
			"panel.ingestNotConfigured": "Choose a knowledge base folder in settings first.",
			"panel.ingestNoTranscript": "This meeting has no committed transcript yet.",
			"panel.ingestBusy": "The knowledge base is busy; try again shortly.",
			"panel.ingestNoModel": "Choose a model in DSH settings first.",
			"panel.ingestFailed": "The meeting could not be added to the knowledge base.",
			"panel.transcriptFailed": "The transcript could not be read.",
			"panel.audioMissing": "Audio deleted",
			"panel.audioDelete": "Delete the audio permanently",
			"panel.audioDeleteConfirm": "Click again to delete the audio permanently",
			"panel.audioDeleted": "Audio deleted, {megabytes} MB freed",
			"panel.audioDeleteFailed": "The audio could not be deleted",
			"panel.audioRevealFailed": "The audio file could not be opened",
			"panel.pausing": "Pausing…",
			"panel.resuming": "Resuming…",
			"panel.section.meetings": "Meetings",
			"panel.section.preview": "Transcript preview",
			"panel.state.recording": "Recording",
			"panel.state.transcribing": "Transcribing",
			"panel.state.ingested": "Ingested",
			"panel.state.failed": "Failed",
			"panel.state.idle": "Not processed",
			"panel.runningFor": "{seconds}s elapsed",
			"panel.meetingsEmpty": "No meetings yet.",
			"panel.meetingsLoading": "Loading meetings…",
			"panel.meetingsFailed": "The meeting list could not be loaded.",
			"panel.title": "Recording assistant",
			"panel.phase.none": "Not recording",
			"panel.start": "Start recording",
			"panel.stop": "Stop recording",
			"panel.startNew": "Start a new recording",
			"panel.readyHint": "Start recording to see the complete draft for this recording.",
			"panel.mic": "Microphone",
			"panel.system": "System audio",
			"panel.micOn": "Microphone on",
			"panel.micOff": "Microphone off",
			"panel.systemOn": "System audio on",
			"panel.systemOff": "System audio off",
			"panel.join": "@ Add",
			"panel.draftWaiting": "Waiting for the first draft segment",
			"panel.draftFresh": "Draft updated {seconds}s ago",
			"panel.draftStale": "The draft is behind; recording is still running",
			"panel.finalization": "Committed {seconds}s after stop",
			"panel.previewAria": "Recording draft",
			"panel.previewSpeaker": "Draft",
			"panel.expand": "Expand recording assistant",
			"panel.collapse": "Collapse recording assistant",
			"panel.move": "Move recording assistant",
			"panel.resize": "Resize draft area",
			"panel.reset": "Reset position within window",
			"panel.recognizer": "Engine",
			"panel.recognizerHint": "Engine for the next recording. Paraformer recognizes Chinese; Parakeet is one multilingual model covering English and 24 other European languages; Apple Speech uses the on-device locale chosen in Apple settings (macOS 26 or later).",
			"panel.recognizerParaformer": "Paraformer · Chinese",
			"panel.recognizerParakeet": "Parakeet · 25 European languages",
			"panel.recognizerAppleEnglish": "Apple Speech · English (United States)",
			"panel.recognizerAppleChinese": "Apple Speech · Chinese (Simplified, China)",
			"panel.recognizerAppleLocale": "Apple Speech · {locale}",
			"panel.recognizerAppleUnset": "Apple Speech · choose language in settings",
			"panel.micDevice": "Microphone device",
			"panel.systemDevice": "System audio device",
			"panel.deviceDefault": "Follow system default",
			"panel.devicesUnavailable": "Devices are unavailable",
			"panel.previewHint": "Current recording draft · use @ for the committed transcript",
			"panel.activity": "Recording status indicator (not audio level)",
			"panel.track.on": "Capturing",
			"panel.track.off": "Off",
			"panel.track.failed": "Capture failed",
			"panel.track.noSignal": "No sound yet",
			"panel.waitingForSound": "Waiting for sound",
			"panel.systemNoSignal": "No system sound: start audio playback. If still silent, enable DSHASRRecordingHelper in System Settings → Privacy & Security → Screen & System Audio Recording (or System Audio Recording Only), then switch system audio off and on.",
			"panel.micDenied": "Microphone access is off. Enable DSHASRRecordingHelper in System Settings → Privacy & Security → Microphone, then switch the microphone off and on.",
			"panel.systemDenied": "System audio access is off. Enable DSHASRRecordingHelper in System Settings → Privacy & Security → Screen & System Audio Recording (or System Audio Recording Only), then switch system audio off and on.",
			"panel.error.systemCheck": "System audio verification failed. Check recording permissions and audio output in plugin settings, then retry.",
			"panel.error.unsupported": "System audio recording requires macOS 14.2 or later.",
			"panel.error.models": "Models are not ready. Download or repair them in plugin settings.",
			"panel.error.component": "A recording component is missing or incompatible. Reinstall a plugin compatible with this computer.",
			"panel.error.worker": "The transcription component failed. Retry; if it fails again, update the plugin.",
			"panel.error.helper": "The recording component did not respond correctly. Stop and retry.",
			"panel.error.permissionCheck": "The permission check could not finish. Check System Settings and retry.",
			"panel.error.storage": "Cannot read or save the recording. Check disk space and data directory permissions.",
			"panel.error.busy": "A task or another instance is using the recording data. Finish it and retry.",
			"panel.error.resources": "Not enough available memory. Close memory-intensive apps and retry.",
			"panel.error.cancelled": "Cancelled.",
			"panel.error.state": "The recording state changed. Refresh the page and retry.",
			"panel.error.generic": "The operation did not finish. Retry; if it fails again, check the technical details.",
			"panel.error.details": "Technical details",
			"panel.noSession": "Create or select a workspace first",
			"panel.import": "Import audio",
			"panel.importBusy": "Importing audio…",
			"panel.importing": "Start an import and choose the audio file to transcribe",
			"panel.importDisabled.busy": "Wait for the current recording action to finish, then import audio.",
			"panel.importDisabled.recording": "Stop the current recording before importing audio.",
			"panel.importDisabled.processing": "The recording is still being transcribed. Import audio once it finishes.",
			"panel.error.import": "The audio file could not be imported. Check that it is a supported format you can read locally, then retry.",
			"panel.error.importUnavailable": "This computer cannot open a file picker, so audio cannot be imported here.",
			"panel.export": "Export transcript",
			"panel.exportHint": "Save transcript markdown",
			"panel.exporting": "Exporting transcript",
			"panel.exportSaved": "Saved to {path}",
			"panel.error.export": "The transcript could not be exported. Check the folder and its permissions, then retry.",
			"panel.error.exportDirectory": "No transcript folder is configured yet. Choose one in the plugin settings, or hold ⌥ while exporting to pick a location.",
			"panel.attribution": "Speaker names",
			"panel.attributionHint": "These names only change the speaker labels in the exported file; the saved transcript keeps its own labels.",
			"panel.attributionDuplicate": "One name is assigned to more than one speaker: {names}. Use a different name for each speaker.",
			"panel.attributionSaving": "Saving names…",
			"panel.attributionSaveFailed": "The speaker names were not saved. Check them and retry; an export still uses the names you entered.",
			"panel.attributionLoadFailed": "The saved speaker names could not be read.",
			"panel.error.exportSpeaker": "The transcript was saved without the speaker names. Check the names and export again.",
			"panel.error.exportSpeakerDuplicate": "Two speakers share one name, so the transcript was not exported. Use a different name for each and retry."
		};
		//#endregion
		//#region src/client/panel-tab.ts
		/** The plugin's tab-type identity. A `kind` is shared, an `id` names one implementation. */
		const RECORDING_TAB_ID = "@huliux/dsh-asr-plugin/recording";
		/** The page kind this plugin opens and owns. */
		const RECORDING_TAB_KIND = "dsh-asr.recording";
		/**
		* Read the sidebar's faces without requiring them. The sidebar ships in every
		* profile, but a host that withholds it must leave this plugin working through
		* its fallback rather than failing to apply, so the lookup is non-strict.
		* @param ctx - client root context.
		* @returns whichever faces the profile provides.
		*/
		/**
		* Read one optional service.
		*
		* Cordis resolves a service per calling fiber and throws from the property
		* getter when the fiber did not inject it, so a plugin that wants a service it
		* cannot require must read it through `get(name, true)` inside a guard. Reading
		* `ctx.shortcuts` as a property would abort `apply` and take the whole plugin
		* down with it.
		* @param ctx - client root context.
		* @param name - service key.
		* @returns the service, or undefined when this host does not provide it.
		*/
		function readOptionalService(ctx, name) {
			try {
				return ctx.get(name, true);
			} catch {
				return;
			}
		}
		function readSidebarFaces(ctx) {
			const read = (name) => {
				try {
					return ctx.get(name, true);
				} catch {
					return;
				}
			};
			return {
				tabs: read("sidebarRightTabs"),
				controller: read("sidebarRight")
			};
		}
		/**
		* Whether the profile offers the tab surface this plugin seats into.
		* @param faces - the faces read from the context.
		* @returns whether to use the tab seat rather than the column fallback.
		*/
		function hasTabSurface(faces) {
			return faces.tabs !== void 0 && faces.controller !== void 0;
		}
		/** The definition this plugin registers, before its copy is attached. */
		const RECORDING_TAB_BASE = {
			id: RECORDING_TAB_ID,
			kind: RECORDING_TAB_KIND,
			priority: "extension"
		};
		/**
		* The definition to register, with this plugin's copy and its guide box.
		* @param copy - the tab and guide text.
		* @returns the definition.
		*/
		function recordingTabDefinition(copy) {
			return {
				...RECORDING_TAB_BASE,
				title: () => copy.title(),
				guide: [{
					id: RECORDING_TAB_KIND,
					order: 100,
					title: () => copy.guideTitle(),
					description: () => copy.guideDescription()
				}]
			};
		}
		/**
		* Register the two seat stages: the type, then its body and title.
		* @param ctx - client root context; needs `slots`.
		* @param faces - the sidebar faces, already known to be present.
		* @param copy - the tab and guide text.
		* @param body - the tab body component, which receives `useTabInfo` injected.
		* @returns a disposer for all three registrations, in reverse order.
		*/
		function registerRecordingTab(ctx, faces, copy, body) {
			const definition = recordingTabDefinition(copy);
			const slots = ctx.slots;
			const disposeType = faces.tabs.register(definition);
			const inject = (name, component) => slots.inject(name, () => slots.register({
				name,
				key: definition.id
			}, component));
			const disposeBody = inject("sidebar.right.pane.tab", body);
			const disposeTitle = inject("sidebar.right.pane.tab.title", () => copy.title());
			return () => {
				for (const handle of [
					disposeTitle,
					disposeBody,
					disposeType
				]) if (typeof handle === "function") handle();
				else if (handle !== void 0 && typeof handle.dispose === "function") handle.dispose();
			};
		}
		const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/gu;
		const WHITESPACE = /\s+/gu;
		/**
		* Canonical form of a typed name: control characters and line breaks become
		* spaces, whitespace runs collapse, the result is trimmed and capped. Applying
		* this twice changes nothing, which is what lets the host reject any value that
		* is not already canonical.
		*/
		function normalizeSpeakerName(raw) {
			const collapsed = raw.replace(CONTROL_CHARACTERS, " ").replace(WHITESPACE, " ").trim();
			return Array.from(collapsed).slice(0, 60).join("").trim();
		}
		/** The name to print for a label: the assigned name, or the label itself. */
		function speakerNameFor(label, names) {
			const name = normalizeSpeakerName(names[label] ?? "");
			return name === "" ? label : name;
		}
		/** Only the assignments that actually rename something. */
		function assignedSpeakerNames(labels, names) {
			const assigned = {};
			for (const label of labels) {
				const name = speakerNameFor(label, names);
				if (name !== label) assigned[label] = name;
			}
			return assigned;
		}
		/** Names that more than one label resolves to, in first-seen order. */
		function duplicateSpeakerNames(labels, names) {
			const counts = /* @__PURE__ */ new Map();
			for (const label of labels) {
				const name = speakerNameFor(label, names);
				counts.set(name, (counts.get(name) ?? 0) + 1);
			}
			return [...counts].filter(([, count]) => count > 1).map(([name]) => name);
		}
		//#endregion
		//#region src/client/recording-error-copy.ts
		const groups = [
			["panel.systemNoSignal", ["SYSTEM_AUDIO_NO_SIGNAL"]],
			["panel.error.systemCheck", ["SYSTEM_AUDIO_PERMISSION_REQUIRED"]],
			["panel.error.unsupported", ["SYSTEM_AUDIO_UNSUPPORTED", "SYSTEM_AUDIO_NOT_AVAILABLE"]],
			["panel.micDenied", ["MICROPHONE_PERMISSION_DENIED", "MICROPHONE_PERMISSION_REQUIRED"]],
			["panel.systemDenied", ["SYSTEM_AUDIO_PERMISSION_DENIED"]],
			["panel.error.models", [
				"MODEL_NOT_READY",
				"MODEL_PACK_INCOMPATIBLE",
				"MODEL_PACK_INVALID",
				"ASSET_MISMATCH",
				"MODEL_LOAD_FAILED"
			]],
			["panel.error.component", [
				"NATIVE_LOAD_FAILED",
				"NATIVE_FAILURE",
				"HELPER_ADHOC_ONLY",
				"HELPER_ASSET_INVALID",
				"HELPER_ASSET_MISSING",
				"HELPER_HASH_MISMATCH",
				"HELPER_MANIFEST_INVALID",
				"HELPER_RUNTIME_MISMATCH",
				"HELPER_SIGNATURE_IDENTITY_MISMATCH",
				"HELPER_SIGNATURE_INSPECTION_FAILED",
				"HELPER_SIGNATURE_INVALID",
				"HELPER_TREE_MISMATCH"
			]],
			["panel.error.worker", [
				"WORKER_PROTOCOL_ERROR",
				"WORKER_PROCESS_ERROR",
				"WORKER_TIMEOUT",
				"MODEL_INFERENCE_FAILED"
			]],
			["panel.error.helper", [
				"HELPER_PROCESS_ERROR",
				"HELPER_PROTOCOL_ERROR",
				"HELPER_READY_TIMEOUT",
				"HELPER_COMMAND_TIMEOUT",
				"HELPER_TERMINATION_TIMEOUT",
				"COMMAND_APPLY_FAILED",
				"MIC_CAPTURE_FAILED",
				"SYSTEM_CAPTURE_FAILED",
				"CAPTURE_PROCESS_ERROR",
				"CAPTURE_EXITED",
				"CAPTURE_LAUNCH_FAILED",
				"CAPTURE_REGISTRY_FAILED",
				"CAPTURE_START_TIMEOUT",
				"HELPER_START_FAILED",
				"ALL_REQUESTED_TRACKS_FAILED",
				"COMMAND_SCHEMA_INVALID",
				"COMMAND_SEQUENCE_INVALID"
			]],
			["panel.error.permissionCheck", [
				"PERMISSION_CHECK_FAILED",
				"PERMISSION_CHECK_TIMEOUT",
				"MICROPHONE_PERMISSION_TIMEOUT"
			]],
			["panel.error.storage", [
				"STORAGE_FAILURE",
				"HELPER_IO_FAILED",
				"AUDIO_READ_FAILED",
				"AUDIO_CHUNK_INVALID",
				"DISK_SPACE_INSUFFICIENT",
				"DATABASE_INTEGRITY_FAILED"
			]],
			["panel.error.busy", ["ENGINE_BUSY", "DATA_ROOT_IN_USE"]],
			["panel.error.resources", ["RESOURCE_LIMIT"]],
			["panel.error.cancelled", [
				"CANCELLED_BY_USER",
				"WORKER_CANCELLED",
				"STAGE_ABORTED"
			]],
			["panel.error.state", [
				"INVALID_INPUT",
				"INVALID_REQUEST",
				"INVALID_MEETING_STATE",
				"MEETING_NOT_FOUND",
				"TRANSCRIPT_VERSION_CONFLICT",
				"RUN_STATE_CONFLICT"
			]],
			["panel.error.exportDirectory", ["EXPORT_DIRECTORY_REQUIRED", "EXPORT_DIRECTORY_INVALID"]],
			["panel.error.export", [
				"EXPORT_PATH_INVALID",
				"EXPORT_TARGET_EXISTS",
				"EXPORT_PERMISSION_DENIED",
				"EXPORT_WRITE_FAILED",
				"EXPORT_PICKER_FAILED",
				"TRANSCRIPT_NOT_COMMITTED",
				"TRANSCRIPT_EMPTY"
			]],
			["panel.error.exportSpeaker", ["EXPORT_SPEAKER_UNKNOWN", "EXPORT_SPEAKER_INVALID"]],
			["panel.error.exportSpeakerDuplicate", ["EXPORT_SPEAKER_DUPLICATE"]],
			["panel.error.importUnavailable", ["IMPORT_PICKER_UNAVAILABLE"]],
			["panel.error.import", [
				"IMPORT_PICKER_FAILED",
				"IMPORT_PATH_INVALID",
				"IMPORT_FILE_MISSING",
				"IMPORT_FILE_UNREADABLE",
				"IMPORT_FORMAT_UNSUPPORTED",
				"UNSUPPORTED_MEDIA",
				"UNSUPPORTED_CONTAINER"
			]]
		];
		function recordingErrorCopy(code, translate) {
			return translate(groups.find(([, codes]) => codes.includes(code))?.[0] ?? "panel.error.generic");
		}
		/**
		* Read the failure family out of a host code. The code may arrive wrapped in
		* an RPC error message, so the check is containment, not equality.
		*/
		function ingestionFailure(cause) {
			const code = cause instanceof Error ? cause.message : String(cause ?? "");
			if (code.includes("OKF_NOT_CONFIGURED")) return "notConfigured";
			if (code.includes("OKF_NO_TRANSCRIPT")) return "noTranscript";
			if (code.includes("OKF_BUSY")) return "busy";
			if (code.includes("OKF_NO_MODEL")) return "noModel";
			return "unavailable";
		}
		function failedState(state) {
			return state === "failed";
		}
		function megabytes(bytes) {
			return (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
		}
		/**
		* One ingestion's lifecycle as the panel needs it: started by the user, kept
		* alive by the host, reported by events, with the status endpoint as the
		* recovery path after a missed event or a reload.
		*/
		function useMeetingIngestion(options) {
			const { client, meetingId, mounted, onSettled } = options;
			const [outcome, setOutcome] = (0, react.useState)(null);
			const [failure, setFailure] = (0, react.useState)(null);
			const [detail, setDetail] = (0, react.useState)(null);
			const request = (0, react.useRef)(0);
			const settled = (0, react.useRef)(onSettled);
			(0, react.useEffect)(() => {
				settled.current = onSettled;
			}, [onSettled]);
			(0, react.useEffect)(() => {
				request.current += 1;
				setFailure(null);
				setDetail(null);
				if (meetingId === null) {
					setOutcome(null);
					return;
				}
				const controller = new AbortController();
				client.ingestionStatus(meetingId, controller.signal).then((status) => {
					if (mounted.current) setOutcome(status);
				}).catch(() => void 0);
				return () => controller.abort();
			}, [
				client,
				meetingId,
				mounted
			]);
			const apply = (0, react.useCallback)((next) => {
				setOutcome(next);
				if (next.state === "running") {
					setFailure(null);
					setDetail(null);
				}
				if (failedState(next.state)) {
					setFailure("unavailable");
					setDetail(next.message ?? next.error_code);
				}
				if (next.state === "succeeded") {
					setFailure(null);
					setDetail(null);
				}
			}, []);
			const start = (0, react.useCallback)(async () => {
				if (meetingId === null) return;
				const mine = ++request.current;
				setFailure(null);
				setDetail(null);
				try {
					const started = await client.ingestMeeting({ meeting_id: meetingId });
					if (mounted.current && request.current === mine) apply(started);
				} catch (cause) {
					if (!mounted.current || request.current !== mine) return;
					setFailure(ingestionFailure(cause));
					setDetail(cause instanceof Error ? cause.message : null);
				}
			}, [
				apply,
				client,
				meetingId,
				mounted
			]);
			const running = outcome?.state === "running";
			(0, react.useEffect)(() => {
				if (!running || meetingId === null) return void 0;
				const controller = new AbortController();
				const timer = setInterval(() => {
					client.ingestionStatus(meetingId, controller.signal).then((status) => {
						if (!mounted.current) return;
						apply(status);
						if (status.state !== "running") settled.current();
					}).catch(() => void 0);
				}, 2e3);
				return () => {
					controller.abort();
					clearInterval(timer);
				};
			}, [
				apply,
				client,
				meetingId,
				mounted,
				running
			]);
			return {
				running,
				outcome,
				failure,
				detail,
				start
			};
		}
		/**
		* The meeting list and the selected transcript.
		*
		* Invalidation events decide when to re-read; the list never guesses. The
		* fallback poll only runs while the event channel is reconnecting, and a
		* recording that ends triggers one more read so a new meeting appears.
		*/
		function useStoredMeetings(options) {
			const { client, mounted, active, recordingPhase, translate } = options;
			const [entries, setEntries] = (0, react.useState)([]);
			const [loading, setLoading] = (0, react.useState)(true);
			const [error, setError] = (0, react.useState)(false);
			const [selectedId, setSelectedId] = (0, react.useState)(null);
			const [transcript, setTranscript] = (0, react.useState)(null);
			const [transcriptError, setTranscriptError] = (0, react.useState)(null);
			const [transcriptLoading, setTranscriptLoading] = (0, react.useState)(false);
			const [audioFailure, setAudioFailure] = (0, react.useState)(null);
			const [freedBytes, setFreedBytes] = (0, react.useState)(null);
			const tick = (0, react.useRef)(0);
			const wasCapturing = (0, react.useRef)(false);
			const reload = (0, react.useCallback)(() => {
				const mine = ++tick.current;
				client.listMeetings({ limit: 50 }).then((value) => {
					if (!mounted.current || tick.current !== mine) return;
					setEntries(value.items);
					setError(false);
					setLoading(false);
				}).catch(() => {
					if (!mounted.current || tick.current !== mine) return;
					setError(true);
					setLoading(false);
				});
			}, [client, mounted]);
			(0, react.useEffect)(() => {
				if (!active) return void 0;
				const subscription = client.subscribeEvents((_event) => {
					reload();
				}, () => reload());
				return () => subscription.unsubscribe();
			}, [
				active,
				client,
				reload
			]);
			(0, react.useEffect)(() => {
				if (!active) return;
				reload();
			}, [active, reload]);
			(0, react.useEffect)(() => {
				const capturing = recordingPhase === "recording" || recordingPhase === "paused" || recordingPhase === "finalizing" || recordingPhase === "starting";
				if (wasCapturing.current && !capturing) reload();
				wasCapturing.current = capturing;
			}, [recordingPhase, reload]);
			const selected = (0, react.useMemo)(() => entries.find((entry) => entry.meeting_id === selectedId) ?? null, [entries, selectedId]);
			(0, react.useEffect)(() => {
				if (selectedId === null) {
					setTranscript(null);
					setTranscriptError(null);
					return;
				}
				const controller = new AbortController();
				setTranscriptLoading(true);
				setTranscriptError(null);
				client.meetingTranscript({ meeting_id: selectedId }, controller.signal).then((value) => {
					if (!mounted.current) return;
					setTranscript(value);
					setTranscriptLoading(false);
				}).catch((cause) => {
					if (!mounted.current) return;
					setTranscript(null);
					setTranscriptError(cause instanceof Error ? cause.message : "TRANSCRIPT_UNAVAILABLE");
					setTranscriptLoading(false);
				});
				return () => controller.abort();
			}, [
				client,
				mounted,
				selectedId
			]);
			(0, react.useEffect)(() => {
				if (selectedId !== null && !loading && !error && !entries.some((entry) => entry.meeting_id === selectedId)) setSelectedId(null);
			}, [
				entries,
				error,
				loading,
				selectedId
			]);
			const select = (0, react.useCallback)((meetingId) => {
				setAudioFailure(null);
				setFreedBytes(null);
				setSelectedId(meetingId);
			}, []);
			const clear = (0, react.useCallback)(() => {
				setSelectedId(null);
				setAudioFailure(null);
				setFreedBytes(null);
			}, []);
			const audioMeetingId = transcript?.meeting_id ?? selected?.meeting_id ?? null;
			const openAudio = (0, react.useCallback)(async () => {
				if (audioMeetingId === null) return;
				setAudioFailure(null);
				try {
					await client.revealMeetingAudio({ meeting_id: audioMeetingId });
				} catch {
					if (mounted.current) setAudioFailure("reveal");
				}
			}, [
				audioMeetingId,
				client,
				mounted
			]);
			const deleteAudio = (0, react.useCallback)(async () => {
				if (audioMeetingId === null) return;
				setAudioFailure(null);
				try {
					const result = await client.deleteMeetingAudio({
						meeting_id: audioMeetingId,
						confirm: true
					});
					if (!mounted.current) return;
					setFreedBytes(result.freed_bytes);
					setTranscript((current) => current === null ? current : {
						...current,
						audio: {
							present: false,
							size_bytes: 0,
							removable: false
						}
					});
					reload();
				} catch {
					if (mounted.current) setAudioFailure("delete");
				}
			}, [
				audioMeetingId,
				client,
				mounted,
				reload
			]);
			const [meetingFailure, setMeetingFailure] = (0, react.useState)(null);
			const deleteMeeting = (0, react.useCallback)(async (meetingId) => {
				setMeetingFailure(null);
				try {
					await client.deleteMeeting({ meeting_id: meetingId });
					if (!mounted.current) return;
					setTranscript((current) => current?.meeting_id === meetingId ? null : current);
					setFreedBytes(null);
					reload();
				} catch {
					if (mounted.current) setMeetingFailure(translate("panel.deleteMeetingFailed"));
				}
			}, [
				client,
				mounted,
				reload,
				translate
			]);
			const clearedFailure = (0, react.useCallback)(() => setMeetingFailure(null), []);
			const ingestion = useMeetingIngestion({
				client,
				meetingId: audioMeetingId,
				mounted,
				onSettled: reload
			});
			const failureText = audioFailure === null ? null : audioFailure === "delete" ? translate("panel.audioDeleteFailed") : translate("panel.audioRevealFailed");
			return {
				entries,
				loading,
				error,
				selected,
				transcript,
				transcriptLoading,
				transcriptError: transcriptError === null ? null : failureText === null ? transcriptError : transcriptError,
				audioFailure,
				freedBytes,
				select,
				clear,
				reload,
				openAudio,
				deleteAudio,
				deleteMeeting,
				meetingFailure,
				clearedFailure,
				ingestion
			};
		}
		/** Format freed bytes for the confirmation line. */
		function freedLabel(bytes, translate) {
			return translate("panel.audioDeleted", { megabytes: megabytes(bytes) });
		}
		//#endregion
		//#region src/client/recording-icon-assets.ts
		const recordingIcons = {
			"grip": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjUuNCIgaGVpZ2h0PSI4LjQiIHZpZXdCb3g9IjAgMCA1LjQgOC40IiBmaWxsPSJub25lIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPgo8ZyBpZD0iR3JvdXAiPgo8cGF0aCBpZD0iVmVjdG9yIiBkPSJNMC43IDEuNEMxLjA4NjYgMS40IDEuNCAxLjA4NjYgMS40IDAuN0MxLjQgMC4zMTM0MDEgMS4wODY2IDAgMC43IDBDMC4zMTM0MDEgMCAwIDAuMzEzNDAxIDAgMC43QzAgMS4wODY2IDAuMzEzNDAxIDEuNCAwLjcgMS40WiIgZmlsbD0iIzgxODU4QyIvPgo8cGF0aCBpZD0iVmVjdG9yXzIiIGQ9Ik00LjcgMS40QzUuMDg2NiAxLjQgNS40IDEuMDg2NiA1LjQgMC43QzUuNCAwLjMxMzQwMSA1LjA4NjYgMCA0LjcgMEM0LjMxMzQgMCA0IDAuMzEzNDAxIDQgMC43QzQgMS4wODY2IDQuMzEzNCAxLjQgNC43IDEuNFoiIGZpbGw9IiM4MTg1OEMiLz4KPHBhdGggaWQ9IlZlY3Rvcl8zIiBkPSJNMC43IDQuOUMxLjA4NjYgNC45IDEuNCA0LjU4NjYgMS40IDQuMkMxLjQgMy44MTM0IDEuMDg2NiAzLjUgMC43IDMuNUMwLjMxMzQwMSAzLjUgMCAzLjgxMzQgMCA0LjJDMCA0LjU4NjYgMC4zMTM0MDEgNC45IDAuNyA0LjlaIiBmaWxsPSIjODE4NThDIi8+CjxwYXRoIGlkPSJWZWN0b3JfNCIgZD0iTTQuNyA0LjlDNS4wODY2IDQuOSA1LjQgNC41ODY2IDUuNCA0LjJDNS40IDMuODEzNCA1LjA4NjYgMy41IDQuNyAzLjVDNC4zMTM0IDMuNSA0IDMuODEzNCA0IDQuMkM0IDQuNTg2NiA0LjMxMzQgNC45IDQuNyA0LjlaIiBmaWxsPSIjODE4NThDIi8+CjxwYXRoIGlkPSJWZWN0b3JfNSIgZD0iTTAuNyA4LjRDMS4wODY2IDguNCAxLjQgOC4wODY2IDEuNCA3LjdDMS40IDcuMzEzNCAxLjA4NjYgNyAwLjcgN0MwLjMxMzQwMSA3IDAgNy4zMTM0IDAgNy43QzAgOC4wODY2IDAuMzEzNDAxIDguNCAwLjcgOC40WiIgZmlsbD0iIzgxODU4QyIvPgo8cGF0aCBpZD0iVmVjdG9yXzYiIGQ9Ik00LjcgOC40QzUuMDg2NiA4LjQgNS40IDguMDg2NiA1LjQgNy43QzUuNCA3LjMxMzQgNS4wODY2IDcgNC43IDdDNC4zMTM0IDcgNCA3LjMxMzQgNCA3LjdDNCA4LjA4NjYgNC4zMTM0IDguNCA0LjcgOC40WiIgZmlsbD0iIzgxODU4QyIvPgo8L2c+Cjwvc3ZnPgo=",
			"play": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJwbGF5LWNpcmNsZS1maWxsZWQiPgo8cGF0aCBpZD0idmVjdG9yIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTEyIDJDNi40NzcxNSAyIDIgNi40NzcxNSAyIDEyQzIgMTcuNTIyOCA2LjQ3NzE1IDIyIDEyIDIyQzE3LjUyMjggMjIgMjIgMTcuNTIyOCAyMiAxMkMyMiA2LjQ3NzE1IDE3LjUyMjggMiAxMiAyWk05IDguOTYzMjhWMTUuMDM2OEM5IDE1LjkzNzIgOS45OTYwOSAxNi40ODEgMTAuNzUzNSAxNS45OTQxTDE1LjQ3NzMgMTIuOTU3NEMxNi4xNzQyIDEyLjUwOTQgMTYuMTc0MiAxMS40OTA3IDE1LjQ3NzMgMTEuMDQyN0wxMC43NTM1IDguMDA1OTZDOS45OTYxIDcuNTE5MDYgOSA4LjA2Mjg4IDkgOC45NjMyOFoiIGZpbGw9IiMwRjExMTUiLz4KPC9nPgo8L3N2Zz4K",
			"expand": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiB2aWV3Qm94PSIwIDAgMTggMTgiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJFeHBhbmQiPgo8cGF0aCBpZD0iVmVjdG9yIiBkPSJNNC41IDcuNUw5IDEyTDEzLjUgNy41IiBzdHJva2U9IiM2MTY2NkIiIHN0cm9rZS13aWR0aD0iMS4zNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CjwvZz4KPC9zdmc+Cg==",
			"stop": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJTdG9wIHJlY29yZGluZyI+CjxwYXRoIGlkPSJWZWN0b3IiIGQ9Ik0xMiAyMkMxNy41MjI4IDIyIDIyIDE3LjUyMjggMjIgMTJDMjIgNi40NzcxNSAxNy41MjI4IDIgMTIgMkM2LjQ3NzE1IDIgMiA2LjQ3NzE1IDIgMTJDMiAxNy41MjI4IDYuNDc3MTUgMjIgMTIgMjJaIiBmaWxsPSIjRUY0NDQ0Ii8+CjxwYXRoIGlkPSJWZWN0b3JfMiIgZD0iTTE0LjcgOEg5LjNDOC41ODIwMyA4IDggOC41ODIwMyA4IDkuM1YxNC43QzggMTUuNDE4IDguNTgyMDMgMTYgOS4zIDE2SDE0LjdDMTUuNDE4IDE2IDE2IDE1LjQxOCAxNiAxNC43VjkuM0MxNiA4LjU4MjAzIDE1LjQxOCA4IDE0LjcgOFoiIGZpbGw9IndoaXRlIi8+CjwvZz4KPC9zdmc+Cg==",
			"mic": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjIwIiBoZWlnaHQ9IjIwIiB2aWV3Qm94PSIwIDAgMjAgMjAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJpY29uIC8gbWljIj4KPGcgaWQ9InZlY3RvciI+CjxwYXRoIGQ9Ik0xNS44Mjk0IDkuNjE3OTZDMTYuMjcwNSA5Ljc0OTI0IDE2LjUyMTcgMTAuMjEzMyAxNi4zOTA0IDEwLjY1NDRDMTUuNjQ3NiAxMy4xNTA0IDEzLjQ4MjUgMTUuMDM0OCAxMC44MzMzIDE1LjM2NTFWMTYuMjVIMTIuMDgzM0MxMi41NDM2IDE2LjI1IDEyLjkxNjcgMTYuNjIzMSAxMi45MTY3IDE3LjA4MzNDMTIuOTE2NyAxNy41NDM2IDEyLjU0MzYgMTcuOTE2NyAxMi4wODMzIDE3LjkxNjdINy45MTY2OEM3LjQ1NjQ0IDE3LjkxNjcgNy4wODMzNSAxNy41NDM2IDcuMDgzMzUgMTcuMDgzM0M3LjA4MzM1IDE2LjYyMzEgNy40NTY0NCAxNi4yNSA3LjkxNjY4IDE2LjI1SDkuMTY2NjhWMTUuMzY1MUM2LjUxNzQ0IDE1LjAzNDggNC4zNTIzMiAxMy4xNTA0IDMuNjA5NDcgMTAuNjU0NEMzLjQ3ODE4IDEwLjIxMzMgMy43MjkzNSA5Ljc0OTI0IDQuMTcwNDcgOS42MTc5NkM0LjYxMTU5IDkuNDg2NjcgNS4wNzU2MSA5LjczNzg0IDUuMjA2ODkgMTAuMTc5QzUuODIxNzQgMTIuMjQ0OSA3LjczNjE2IDEzLjc1IDkuOTk5OTUgMTMuNzVDMTIuMjYzNyAxMy43NSAxNC4xNzgxIDEyLjI0NDkgMTQuNzkzIDEwLjE3OUMxNC45MjQzIDkuNzM3ODQgMTUuMzg4MyA5LjQ4NjY3IDE1LjgyOTQgOS42MTc5NloiIGZpbGw9IiMwRjExMTUiLz4KPHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik0xMi4wODMzIDguNzVWNS44MzMzM0MxMi4wODMzIDQuNjgyNzQgMTEuMTUwNiAzLjc1IDEwIDMuNzVDOC44NDk0MSAzLjc1IDcuOTE2NjcgNC42ODI3NCA3LjkxNjY3IDUuODMzMzNWOC43NUM3LjkxNjY3IDkuOTAwNTkgOC44NDk0MSAxMC44MzMzIDEwIDEwLjgzMzNDMTEuMTUwNiAxMC44MzMzIDEyLjA4MzMgOS45MDA1OSAxMi4wODMzIDguNzVaTTEwIDIuMDgzMzNDNy45Mjg5MyAyLjA4MzMzIDYuMjUgMy43NjIyNyA2LjI1IDUuODMzMzNWOC43NUM2LjI1IDEwLjgyMTEgNy45Mjg5MyAxMi41IDEwIDEyLjVDMTIuMDcxMSAxMi41IDEzLjc1IDEwLjgyMTEgMTMuNzUgOC43NVY1LjgzMzMzQzEzLjc1IDMuNzYyMjcgMTIuMDcxMSAyLjA4MzMzIDEwIDIuMDgzMzNaIiBmaWxsPSIjMEYxMTE1Ii8+CjwvZz4KPC9nPgo8L3N2Zz4K",
			"system": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjIwIiBoZWlnaHQ9IjIwIiB2aWV3Qm94PSIwIDAgMjAgMjAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJpY29uIC8gc291bmQtb24sIHJlYWQtb3V0LWxvdWQsIHNwZWFrZXIiPgo8cGF0aCBpZD0idmVjdG9yIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTkuNTgzMzMgNC4wOTE1OEM5LjU4MzMzIDMuNzI5MDQgOS4xNTIzNiAzLjUzOTQ1IDguODg1MTEgMy43ODQ0NEw2LjY2NzkgNS44MTY4OEM2LjA3MTYgNi4zNjM0OCA1LjI5MjA4IDYuNjY2NyA0LjQ4MzE3IDYuNjY2NzFDMy42MTgwMSA2LjY2NjcxIDIuOTE2NjcgNy4zNjgwNSAyLjkxNjY3IDguMjMzMjFWMTEuNzY2OUMyLjkxNjY3IDEyLjYzMiAzLjYxODAxIDEzLjMzMzQgNC40ODMxNyAxMy4zMzM0QzUuMjkyMDggMTMuMzMzNCA2LjA3MTYgMTMuNjM2NiA2LjY2NzkgMTQuMTgzMkw4Ljg4NTExIDE2LjIxNTZDOS4xNTIzNiAxNi40NjA2IDkuNTgzMzMgMTYuMjcxIDkuNTgzMzMgMTUuOTA4NVY0LjA5MTU4Wk03Ljc1ODkgMi41NTU4NUM5LjA5NTE1IDEuMzMwOTUgMTEuMjUgMi4yNzg4NiAxMS4yNSA0LjA5MTU4VjE1LjkwODVDMTEuMjUgMTcuNzIxMiA5LjA5NTE2IDE4LjY2OTEgNy43NTg5IDE3LjQ0NDJMNS41NDE2OSAxNS40MTE4QzUuMjUyNzggMTUuMTQ3IDQuODc1MDkgMTUgNC40ODMxNyAxNUMyLjY5NzU0IDE1IDEuMjUgMTMuNTUyNSAxLjI1IDExLjc2NjlWOC4yMzMyMUMxLjI1IDYuNDQ3NTggMi42OTc1NCA1LjAwMDA0IDQuNDgzMTcgNS4wMDAwNEM0Ljg3NTA5IDUuMDAwMDQgNS4yNTI3OCA0Ljg1MzEyIDUuNTQxNjkgNC41ODgyOUw3Ljc1ODkgMi41NTU4NVpNMTYuNTEwNyA1LjI5NzE3QzE2LjkxNTIgNS4wNzc1NyAxNy40MjExIDUuMjI3NDQgMTcuNjQwNyA1LjYzMTlDMTguMzQ2MiA2LjkzMTMgMTguNzQ2NiA4LjQyMDE1IDE4Ljc0NjYgMTBDMTguNzQ2NiAxMS41NDIyIDE4LjM2NSAxMi45OTc4IDE3LjY5MDUgMTQuMjc1MUMxNy40NzU2IDE0LjY4MjEgMTYuOTcxNSAxNC44Mzc4IDE2LjU2NDUgMTQuNjIyOEMxNi4xNTc1IDE0LjQwNzkgMTYuMDAxOCAxMy45MDM4IDE2LjIxNjcgMTMuNDk2OEMxNi43Njc2IDEyLjQ1MzYgMTcuMDc5OSAxMS4yNjQ1IDE3LjA3OTkgMTBDMTcuMDc5OSA4LjcwNDc3IDE2Ljc1MjIgNy40ODg1MiAxNi4xNzYgNi40MjcxNUMxNS45NTY0IDYuMDIyNjggMTYuMTA2MiA1LjUxNjc3IDE2LjUxMDcgNS4yOTcxN1pNMTMuMTY2NSA2LjU4MzdDMTMuNTM0NSA2LjMwNzI5IDE0LjA1NjkgNi4zODE1MyAxNC4zMzMzIDYuNzQ5NTJDMTUuMDEzNCA3LjY1NDkgMTUuNDE2NyA4Ljc4MTU2IDE1LjQxNjcgMTBDMTUuNDE2NyAxMS4wOTM5IDE1LjA5MTUgMTIuMTE0MyAxNC41MzI1IDEyLjk2N0MxNC4yODAxIDEzLjM1MTggMTMuNzYzNSAxMy40NTkyIDEzLjM3ODYgMTMuMjA2OUMxMi45OTM4IDEyLjk1NDUgMTIuODg2MyAxMi40Mzc5IDEzLjEzODcgMTIuMDUzQzEzLjUyNTIgMTEuNDYzNiAxMy43NSAxMC43NTk0IDEzLjc1IDEwQzEzLjc1IDkuMTU0ODUgMTMuNDcxNCA4LjM3NzE1IDEzLjAwMDcgNy43NTA0OEMxMi43MjQzIDcuMzgyNDkgMTIuNzk4NSA2Ljg2MDExIDEzLjE2NjUgNi41ODM3WiIgZmlsbD0iIzBGMTExNSIvPgo8L2c+Cjwvc3ZnPgo=",
			"mention": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjIwIiBoZWlnaHQ9IjIwIiB2aWV3Qm94PSIwIDAgMjAgMjAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJFZGl0IC8gTWVudGlvbiI+CjxwYXRoIGlkPSJWZWN0b3IiIGQ9Ik0xMi41IDEwLjAwMlYxMC44MzMzQzEyLjUgMTEuNzUzOCAxMy4yNDYyIDEyLjUgMTQuMTY2NyAxMi41QzE1LjA4NzEgMTIuNSAxNS44MzMzIDExLjc1MzggMTUuODMzMyAxMC44MzMzVjkuOTk5OTlDMTUuODMzMyA4Ljc1MTc5IDE1LjQzMzEgNy41MzY1NyAxNC42OTEyIDYuNTMyNzlDMTMuOTQ5MiA1LjUyOTAxIDEyLjkwNDcgNC43ODk2NCAxMS43MTE0IDQuNDIzNDFDMTAuNTE4MiA0LjA1NzE5IDkuMjM4OCA0LjA4MzM0IDguMDYxNTIgNC40OTgwOUM2Ljg4NDI0IDQuOTEyODUgNS44NzExMiA1LjY5NDY2IDUuMTcwOSA2LjcyNzk2QzQuNDcwNjggNy43NjEyNiA0LjEyMDQ3IDguOTkxNTYgNC4xNzE1NiAxMC4yMzg3QzQuMjIyNjQgMTEuNDg1OSA0LjY3MjQgMTIuNjgzOSA1LjQ1NDc4IDEzLjY1NjVDNi4yMzcxNSAxNC42MjkxIDcuMzExMTMgMTUuMzI0OSA4LjUxODM5IDE1LjY0MkM5LjcyNTY0IDE1Ljk1OTEgMTEuMDAyMyAxNS44ODA1IDEyLjE2MTYgMTUuNDE3OU0xMi41IDEwLjAwMkMxMi40OTg5IDExLjM4MTggMTEuMzggMTIuNSAxMCAxMi41QzguNjE5MjkgMTIuNSA3LjUgMTEuMzgwNyA3LjUgOS45OTk5OUM3LjUgOC42MTkyOCA4LjYxOTI5IDcuNDk5OTkgMTAgNy40OTk5OUMxMS4zOCA3LjQ5OTk5IDEyLjQ5ODkgOC42MTgxOSAxMi41IDkuOTk3OThNMTIuNSAxMC4wMDJWOS45OTc5OE0xMi41IDkuOTk3OThWNy40OTk5OSIgc3Ryb2tlPSIjMEYxMTE1IiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L2c+Cjwvc3ZnPgo=",
			"collapse": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiB2aWV3Qm94PSIwIDAgMTggMTgiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJDb2xsYXBzZSI+CjxwYXRoIGlkPSJWZWN0b3IiIGQ9Ik00LjUgMTAuNUw5IDZMMTMuNSAxMC41IiBzdHJva2U9IiM2MTY2NkIiIHN0cm9rZS13aWR0aD0iMS4zNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CjwvZz4KPC9zdmc+Cg==",
			"check": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE2IiBoZWlnaHQ9IjE2IiB2aWV3Qm94PSIwIDAgMTYgMTYiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJjaGVjayI+CjxwYXRoIGlkPSJWZWN0b3IiIGQ9Ik0zLjMzMzMzIDhMNiAxMC42NjY3TDEyLjY2NjcgNCIgc3Ryb2tlPSIjMjM4MDQ3IiBzdHJva2Utd2lkdGg9IjEuMzMzMzMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L2c+Cjwvc3ZnPgo=",
			"export": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiB2aWV3Qm94PSIwIDAgMTggMTgiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJFeHBvcnQiPgo8cGF0aCBpZD0iVmVjdG9yIiBkPSJNOSAyLjI1VjEwLjEyNU05IDEwLjEyNUw1LjYyNSA2Ljc1TTkgMTAuMTI1TDEyLjM3NSA2Ljc1IiBzdHJva2U9IiM2MTY2NkIiIHN0cm9rZS13aWR0aD0iMS4zNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CjxwYXRoIGlkPSJWZWN0b3JfMiIgZD0iTTIuNjI1IDExLjYyNVYxNC4yNUMyLjYyNSAxNC42NjQyIDIuOTYwNzkgMTUgMy4zNzUgMTVIMTQuNjI1QzE1LjAzOTIgMTUgMTUuMzc1IDE0LjY2NDIgMTUuMzc1IDE0LjI1VjExLjYyNSIgc3Ryb2tlPSIjNjE2NjZCIiBzdHJva2Utd2lkdGg9IjEuMzUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgo8L2c+Cjwvc3ZnPgo=",
			"pause": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJwYXVzZSI+CjxyZWN0IHg9IjgiIHk9IjciIHdpZHRoPSIzIiBoZWlnaHQ9IjEwIiByeD0iMSIgZmlsbD0iIzBGMTExNSIvPgo8cmVjdCB4PSIxMyIgeT0iNyIgd2lkdGg9IjMiIGhlaWdodD0iMTAiIHJ4PSIxIiBmaWxsPSIjMEYxMTE1Ii8+CjwvZz4KPC9zdmc+Cg==",
			"resume": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJyZXN1bWUiPgo8cGF0aCBkPSJNOC42IDcuMkwxNiAxMkw4LjYgMTYuOFY3LjJaIiBmaWxsPSIjMEYxMTE1Ii8+CjwvZz4KPC9zdmc+Cg==",
			"audioOff": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJhdWRpby1vZmYiPgo8cGF0aCBkPSJNNCAxM1YxMU03LjUgMTUuNVY4LjVNMTEgMThWNk0xNC41IDE1LjVWOC41TTE4IDEzVjExIiBzdHJva2U9IiMwRjExMTUiIHN0cm9rZS13aWR0aD0iMS42IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KPC9nPgo8L3N2Zz4K",
			"trash": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJ0cmFzaCI+CjxwYXRoIGQ9Ik02IDhIMThNMTAgOFY2LjVIMTRWOE04IDhMOC44IDE4SDE1LjJMMTYgOE0xMC41IDExVjE1TTEzLjUgMTFWMTUiIHN0cm9rZT0iIzBGMTExNSIgc3Ryb2tlLXdpZHRoPSIxLjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L2c+Cjwvc3ZnPgo=",
			"ingest": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxOCIgaGVpZ2h0PSIxOCIgdmlld0JveD0iMCAwIDE4IDE4IiBmaWxsPSJub25lIj48cGF0aCBkPSJNMi42MjUgMTEuNjI1VjE0LjI1QzIuNjI1IDE0LjY2NDIgMi45NjA3OSAxNSAzLjM3NSAxNUgxNC42MjVDMTUuMDM5MiAxNSAxNS4zNzUgMTQuNjY0MiAxNS4zNzUgMTQuMjVWMTEuNjI1TTkgMi4yNVYxMC4xMjVNOSAxMC4xMjVMNS42MjUgNi43NU05IDEwLjEyNUwxMi4zNzUgNi43NSIgc3Ryb2tlPSIjNjE2NjZCIiBzdHJva2Utd2lkdGg9IjEuMzUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjwvc3ZnPg==",
			"resize": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiB2aWV3Qm94PSIwIDAgMTggMTgiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJyZXNpemUiPgo8cGF0aCBpZD0iVmVjdG9yIiBkPSJNOS43NSAxNUwxNSA5Ljc1TTEyLjc1IDE1TDE1IDEyLjc1IiBzdHJva2U9IiM4MTg1OEMiIHN0cm9rZS13aWR0aD0iMS4xMjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgo8L2c+Cjwvc3ZnPgo=",
			"micOff": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjIwIiBoZWlnaHQ9IjIwIiB2aWV3Qm94PSIwIDAgMjAgMjAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJpY29uIC8gbWljLW9mZiI+CjxwYXRoIGlkPSJ2ZWN0b3IiIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNMTAgMy43NUM5LjI5Mjc1IDMuNzUgOC42Njc1IDQuMTAxNjUgOC4yODk2MSA0LjY0MzQxQzguMDI2MzEgNS4wMjA4OSA3LjUwNjg1IDUuMTEzNDYgNy4xMjkzNyA0Ljg1MDE1QzYuNzUxODkgNC41ODY4NSA2LjY1OTMzIDQuMDY3NCA2LjkyMjY0IDMuNjg5OTJDNy41OTg4NiAyLjcyMDQ1IDguNzI0OTcgMi4wODMzMyAxMCAyLjA4MzMzQzEyLjA3MTEgMi4wODMzMyAxMy43NSAzLjc2MjI3IDEzLjc1IDUuODMzMzNWOC43NUMxMy43NSA4LjkzMTA3IDEzLjczNzEgOS4xMDk2MiAxMy43MTIxIDkuMjg0NjZDMTMuNjQ2OSA5Ljc0MDI2IDEzLjIyNDcgMTAuMDU2OCAxMi43NjkxIDkuOTkxNkMxMi4zMTM1IDkuOTI2NDMgMTEuOTk3IDkuNTA0MjcgMTIuMDYyMiA5LjA0ODY3QzEyLjA3NjEgOC45NTE1NSAxMi4wODMzIDguODUxODYgMTIuMDgzMyA4Ljc1VjUuODMzMzNDMTIuMDgzMyA0LjY4Mjc0IDExLjE1MDYgMy43NSAxMCAzLjc1Wk0yLjcyNTM5IDMuNTk2NzJDMy4wNDAxNiAzLjI2MDk2IDMuNTY3NTMgMy4yNDM5NCAzLjkwMzI5IDMuNTU4NzJMMTMuODQ5MiAxMi44ODMxQzEzLjg4NTggMTIuOTExOSAxMy45MjAzIDEyLjk0NDEgMTMuOTUyMyAxMi45Nzk3TDE3LjIzNjYgMTYuMDU4N0MxNy41NzI0IDE2LjM3MzUgMTcuNTg5NCAxNi45MDA5IDE3LjI3NDYgMTcuMjM2NkMxNi45NTk4IDE3LjU3MjQgMTYuNDMyNSAxNy41ODk0IDE2LjA5NjcgMTcuMjc0NkwxMy4yMjc0IDE0LjU4NDZDMTIuNTAxNCAxNC45ODY5IDExLjY5MjQgMTUuMjU3OCAxMC44MzMzIDE1LjM2NVYxNi4yNUgxMi4wODMzQzEyLjU0MzYgMTYuMjUgMTIuOTE2NyAxNi42MjMxIDEyLjkxNjcgMTcuMDgzM0MxMi45MTY3IDE3LjU0MzYgMTIuNTQzNiAxNy45MTY3IDEyLjA4MzMgMTcuOTE2N0g3LjkxNjY3QzcuNDU2NDMgMTcuOTE2NyA3LjA4MzM0IDE3LjU0MzYgNy4wODMzNCAxNy4wODMzQzcuMDgzMzQgMTYuNjIzMSA3LjQ1NjQzIDE2LjI1IDcuOTE2NjcgMTYuMjVIOS4xNjY2N1YxNS4zNjUxQzYuNTE3NDYgMTUuMDM0OCA0LjM1MjM3IDEzLjE1MDQgMy42MDk1MiAxMC42NTQ0QzMuNDc4MjQgMTAuMjEzMyAzLjcyOTQxIDkuNzQ5MjQgNC4xNzA1MyA5LjYxNzk2QzQuNjExNjQgOS40ODY2NyA1LjA3NTY2IDkuNzM3ODQgNS4yMDY5NSAxMC4xNzlDNS44MjE4IDEyLjI0NDkgNy43MzYyMiAxMy43NSAxMCAxMy43NUMxMC42ODM2IDEzLjc1IDExLjMzNDMgMTMuNjEzMiAxMS45MjY5IDEzLjM2NTRMMi43NjMzOSA0Ljc3NDYxQzIuNDI3NjIgNC40NTk4NCAyLjQxMDYxIDMuOTMyNDggMi43MjUzOSAzLjU5NjcyWk0xNS44Mjk1IDkuNjE3OTZDMTYuMjcwNiA5Ljc0OTI0IDE2LjUyMTggMTAuMjEzMyAxNi4zOTA1IDEwLjY1NDRDMTYuMjc3NyAxMS4wMzM0IDE2LjEzMjEgMTEuMzk4MiAxNS45NTcyIDExLjc0NTVDMTUuNzUwMSAxMi4xNTY2IDE1LjI0OTEgMTIuMzIxOSAxNC44MzgxIDEyLjExNDlDMTQuNDI3IDExLjkwNzkgMTQuMjYxNiAxMS40MDY4IDE0LjQ2ODcgMTAuOTk1OEMxNC41OTk3IDEwLjczNTYgMTQuNzA4NyAxMC40NjI1IDE0Ljc5MzEgMTAuMTc5QzE0LjkyNDMgOS43Mzc4NCAxNS4zODg0IDkuNDg2NjcgMTUuODI5NSA5LjYxNzk2WiIgZmlsbD0iIzgxODU4QyIvPgo8L2c+Cjwvc3ZnPgo=",
			"systemOff": "data:image/svg+xml;base64,PHN2ZyBwcmVzZXJ2ZUFzcGVjdFJhdGlvPSJub25lIiBvdmVyZmxvdz0idmlzaWJsZSIgc3R5bGU9ImRpc3BsYXk6IGJsb2NrOyIgd2lkdGg9IjIwIiBoZWlnaHQ9IjIwIiB2aWV3Qm94PSIwIDAgMjAgMjAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxnIGlkPSJpY29uIC8gc291bmQtb2ZmLCBzcGVha2VyIj4KPHBhdGggaWQ9InZlY3RvciIgZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik05LjU4MzMzIDQuMDkxNTdDOS41ODMzMyAzLjcyOTAyIDkuMTUyMzYgMy41Mzk0NCA4Ljg4NTExIDMuNzg0NDJMNy41MTU3MyA1LjAzOTY4QzcuMTc2NDcgNS4zNTA2OCA2LjY0OTMzIDUuMzI3NzYgNi4zMzgzMyA0Ljk4ODQ5QzYuMDI3MzQgNC42NDkyMiA2LjA1MDI2IDQuMTIyMDkgNi4zODk1MiAzLjgxMTA5TDcuNzU4OSAyLjU1NTgzQzkuMDk1MTUgMS4zMzA5MyAxMS4yNSAyLjI3ODg0IDExLjI1IDQuMDkxNTdMMTEuMjUgNy42NjY2N0MxMS4yNSA4LjEyNjkgMTAuODc2OSA4LjUgMTAuNDE2NyA4LjVDOS45NTY0MyA4LjUgOS41ODMzMyA4LjEyNjkgOS41ODMzMyA3LjY2NjY3TDkuNTgzMzMgNC4wOTE1N1pNMS4wNjA4MiAyLjc2MTE1QzEuMzc2ODMgMi40MjY1NSAxLjkwNDI1IDIuNDExNDggMi4yMzg4NSAyLjcyNzQ5TDE3LjIzODkgMTYuODk0MkMxNy41NzM1IDE3LjIxMDIgMTcuNTg4NSAxNy43Mzc2IDE3LjI3MjUgMTguMDcyMkMxNi45NTY1IDE4LjQwNjggMTYuNDI5MSAxOC40MjE5IDE2LjA5NDUgMTguMTA1OEwxMS4yNSAxMy41MzA1TDExLjI1IDE1LjkwODVDMTEuMjUgMTcuNzIxMiA5LjA5NTE2IDE4LjY2OTEgNy43NTg5IDE3LjQ0NDJMNS41NDE2OSAxNS40MTE4QzUuMjUyNzggMTUuMTQ2OSA0Ljg3NTA5IDE1IDQuNDgzMTcgMTVDMi42OTc1NCAxNSAxLjI1IDEzLjU1MjUgMS4yNSAxMS43NjY5VjguMjMzMTlDMS4yNSA3LjA4NDc3IDEuODQ4MzkgNi4wNzY3NiAyLjc1MDUgNS41MDMxOUwxLjA5NDQ4IDMuOTM5MThDMC43NTk4ODIgMy42MjMxNyAwLjc0NDgxMyAzLjA5NTc1IDEuMDYwODIgMi43NjExNVpNNC4wNDcyOCA2LjcyNzkzQzMuMzk0NDMgNi45MTY1MSAyLjkxNjY3IDcuNTE5NiAyLjkxNjY3IDguMjMzMTlWMTEuNzY2OUMyLjkxNjY3IDEyLjYzMiAzLjYxODAxIDEzLjMzMzQgNC40ODMxNyAxMy4zMzM0QzUuMjkyMDggMTMuMzMzNCA2LjA3MTYgMTMuNjM2NiA2LjY2NzkgMTQuMTgzMkw4Ljg4NTExIDE2LjIxNTZDOS4xNTIzNiAxNi40NjA2IDkuNTgzMzMgMTYuMjcxIDkuNTgzMzMgMTUuOTA4NUw5LjU4MzMzIDExLjk1NjRMNC4wNDcyOCA2LjcyNzkzWk0xNi41MTA3IDUuMjk3MTZDMTYuOTE1MiA1LjA3NzU2IDE3LjQyMTEgNS4yMjc0MiAxNy42NDA3IDUuNjMxODlDMTguMzQ2MiA2LjkzMTI4IDE4Ljc0NjYgOC40MjAxMyAxOC43NDY2IDEwQzE4Ljc0NjYgMTEuNTE2IDE4LjM3NzkgMTIuOTQ4MyAxNy43MjQ2IDE0LjIwOTlDMTcuNTEzIDE0LjYxODYgMTcuMDEwMSAxNC43NzgzIDE2LjYwMTQgMTQuNTY2N0MxNi4xOTI3IDE0LjM1NSAxNi4wMzMgMTMuODUyMiAxNi4yNDQ2IDEzLjQ0MzVDMTYuNzc4MSAxMi40MTMyIDE3LjA3OTkgMTEuMjQzMSAxNy4wNzk5IDEwQzE3LjA3OTkgOC43MDQ3NSAxNi43NTIyIDcuNDg4NTEgMTYuMTc2IDYuNDI3MTNDMTUuOTU2NCA2LjAyMjY3IDE2LjEwNjIgNS41MTY3NiAxNi41MTA3IDUuMjk3MTZaTTEzLjE2NjUgNi41ODM2NkMxMy41MzQ1IDYuMzA3MjUgMTQuMDU2OSA2LjM4MTQ5IDE0LjMzMzMgNi43NDk0OEMxNS4wMTM0IDcuNjU0ODYgMTUuNDE2NyA4Ljc4MTUyIDE1LjQxNjcgOS45OTk5N0MxNS40MTY3IDEwLjU0MzEgMTUuMzM2NSAxMS4wNjkgMTUuMTg2NyAxMS41NjU3QzE1LjA1MzggMTIuMDA2NCAxNC41ODg5IDEyLjI1NTkgMTQuMTQ4MyAxMi4xMjNDMTMuNzA3NiAxMS45OTAxIDEzLjQ1ODEgMTEuNTI1MiAxMy41OTEgMTEuMDg0NkMxMy42OTQyIDEwLjc0MjIgMTMuNzUgMTAuMzc4NCAxMy43NSA5Ljk5OTk3QzEzLjc1IDkuMTU0OCAxMy40NzE0IDguMzc3MTEgMTMuMDAwNyA3Ljc1MDQ0QzEyLjcyNDMgNy4zODI0NSAxMi43OTg1IDYuODYwMDcgMTMuMTY2NSA2LjU4MzY2WiIgZmlsbD0iIzgxODU4QyIvPgo8L2c+Cjwvc3ZnPgo="
		};
		const panelToggleIconPath = "M4.5 4.5h11a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm9 1.75v8.5h2a.25.25 0 0 0 .25-.25v-8a.25.25 0 0 0-.25-.25h-2Z";
		const recordingWavePaths = [
			"M7.245 3C7.65921 3 7.995 3.33579 7.995 3.75V14.25C7.995 14.6642 7.65921 15 7.245 15C6.83079 15 6.495 14.6642 6.495 14.25V3.75C6.495 3.33579 6.83079 3 7.245 3Z",
			"M10.7475 5.25C11.1617 5.25 11.4975 5.58579 11.4975 6V12C11.4975 12.4142 11.1617 12.75 10.7475 12.75C10.3333 12.75 9.9975 12.4142 9.9975 12V6C9.9975 5.58579 10.3333 5.25 10.7475 5.25Z",
			"M3.75 6.75C4.16421 6.75 4.5 7.08579 4.5 7.5V10.5C4.5 10.9142 4.16421 11.25 3.75 11.25C3.33579 11.25 3 10.9142 3 10.5V7.5C3 7.08579 3.33579 6.75 3.75 6.75Z",
			"M14.25 6.75C14.6642 6.75 15 7.08579 15 7.5V10.5C15 10.9142 14.6642 11.25 14.25 11.25C13.8358 11.25 13.5 10.9142 13.5 10.5V7.5C13.5 7.08579 13.8358 6.75 14.25 6.75Z"
		];
		//#endregion
		//#region src/client/RecordingPanel.module.css
		var RecordingPanel_module_default = {
			"actionIcon": "gky7Rq_actionIcon",
			"attribution": "gky7Rq_attribution",
			"attributionError": "gky7Rq_attributionError",
			"attributionField": "gky7Rq_attributionField",
			"attributionFields": "gky7Rq_attributionFields",
			"attributionInput": "gky7Rq_attributionInput",
			"attributionLabel": "gky7Rq_attributionLabel",
			"attributionSummary": "gky7Rq_attributionSummary",
			"audioActions": "gky7Rq_audioActions",
			"body": "gky7Rq_body",
			"caret": "gky7Rq_caret",
			"caretIcon": "gky7Rq_caretIcon",
			"caretOpen": "gky7Rq_caretOpen",
			"check": "gky7Rq_check",
			"chip": "gky7Rq_chip",
			"collapse": "gky7Rq_collapse",
			"collapsedBody": "gky7Rq_collapsedBody",
			"control": "gky7Rq_control",
			"error": "gky7Rq_error",
			"errorControl": "gky7Rq_errorControl",
			"expand": "gky7Rq_expand",
			"footer": "gky7Rq_footer",
			"grip": "gky7Rq_grip",
			"header": "gky7Rq_header",
			"hint": "gky7Rq_hint",
			"icon": "gky7Rq_icon",
			"ingestControl": "gky7Rq_ingestControl",
			"mainControl": "gky7Rq_mainControl",
			"meetingDelete": "gky7Rq_meetingDelete",
			"meetingFacts": "gky7Rq_meetingFacts",
			"meetingList": "gky7Rq_meetingList",
			"meetingRow": "gky7Rq_meetingRow",
			"meetingSelect": "gky7Rq_meetingSelect",
			"meetingState": "gky7Rq_meetingState",
			"meetingTitle": "gky7Rq_meetingTitle",
			"menu": "gky7Rq_menu",
			"menuCheck": "gky7Rq_menuCheck",
			"menuEmpty": "gky7Rq_menuEmpty",
			"menuItem": "gky7Rq_menuItem",
			"move": "gky7Rq_move",
			"noSignal": "gky7Rq_noSignal",
			"off": "gky7Rq_off",
			"panel": "gky7Rq_panel",
			"phase": "gky7Rq_phase",
			"play": "gky7Rq_play",
			"preview": "gky7Rq_preview",
			"previewHeading": "gky7Rq_previewHeading",
			"previewTitle": "gky7Rq_previewTitle",
			"recognizer": "gky7Rq_recognizer",
			"recognizerLabel": "gky7Rq_recognizerLabel",
			"recognizerSelect": "gky7Rq_recognizerSelect",
			"recordingSpin": "gky7Rq_recordingSpin",
			"recordingWave": "gky7Rq_recordingWave",
			"resize": "gky7Rq_resize",
			"section": "gky7Rq_section",
			"sectionHeading": "gky7Rq_sectionHeading",
			"segment": "gky7Rq_segment",
			"segmentMeta": "gky7Rq_segmentMeta",
			"segments": "gky7Rq_segments",
			"spacer": "gky7Rq_spacer",
			"spinner": "gky7Rq_spinner",
			"split": "gky7Rq_split",
			"splitMain": "gky7Rq_splitMain",
			"status": "gky7Rq_status",
			"text": "gky7Rq_text",
			"toggle": "gky7Rq_toggle",
			"tracks": "gky7Rq_tracks",
			"utility": "gky7Rq_utility",
			"warning": "gky7Rq_warning",
			"wave": "gky7Rq_wave"
		};
		//#endregion
		//#region src/client/RecordingPanelControls.tsx
		function RecordingIcon({ name }) {
			const asset = recordingIcons[name];
			return name === "stop" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
				className: RecordingPanel_module_default.actionIcon,
				src: asset,
				alt: ""
			}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				"aria-hidden": "true",
				className: `${RecordingPanel_module_default.icon} ${RecordingPanel_module_default[name] ?? ""}`,
				style: { maskImage: `url("${asset}")` }
			});
		}
		function Wave({ view, translate }) {
			const moving = view?.phase === "recording" && [view.mic, view.system].some((track) => track.state === "on" && track.errorCode === null);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				className: RecordingPanel_module_default.wave,
				"data-recording-wave": moving ? "moving" : "still",
				viewBox: "0 0 18 18",
				width: "18",
				height: "18",
				role: "img",
				"aria-label": translate("panel.activity"),
				children: recordingWavePaths.map((path, index) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: path,
					fill: "currentColor"
				}, index))
			});
		}
		/** True while a live meeting is being captured, paused or not. */
		function isCapturing(view) {
			return view?.phase === "recording" || view?.phase === "paused";
		}
		function MainControl({ pending, pendingAction, run, translate, view }) {
			const capturing = isCapturing(view);
			const busyPhase = pendingAction === "start" || pendingAction === "stop" ? pendingAction === "start" ? "starting" : "finalizing" : view?.phase === "starting" || view?.phase === "finalizing" ? view.phase : null;
			const busy = busyPhase !== null;
			const label = translate(busyPhase === "finalizing" && view?.recordingEndedAtMs == null ? "panel.stopping" : busyPhase !== null ? `phase.${busyPhase}` : capturing ? "panel.stop" : view ? "panel.startNew" : "panel.start");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
				label,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					className: RecordingPanel_module_default.mainControl,
					"aria-label": label,
					disabled: pending || busy,
					onClick: () => void run(capturing && view ? {
						action: "stop",
						meeting_id: view.meetingId
					} : { action: "start" }),
					children: [busy ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: RecordingPanel_module_default.spinner,
						"aria-hidden": "true"
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: capturing ? "stop" : "play" }), view?.phase === "recording" && !busy && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Wave, {
						view,
						translate
					})]
				})
			});
		}
		/**
		* Why importing is unavailable right now, or null when it is allowed. A
		* disabled button is skipped by the mouse and the keyboard, so the reason has
		* to travel in the tooltip, and the click handler repeats the same test rather
		* than relying on the attribute alone.
		*/
		function importBlockedReason(view, pending) {
			if (pending) return "panel.importDisabled.busy";
			if (view?.phase === "recording" || view?.phase === "paused") return "panel.importDisabled.recording";
			if (view?.phase === "starting" || view?.phase === "finalizing") return "panel.importDisabled.processing";
			return null;
		}
		function ImportControl({ importAudio, importPending, pending, translate, view }) {
			const running = importPending === true;
			const [pressed, setPressed] = (0, react.useState)(false);
			const inFlight = (0, react.useRef)(false);
			const blocked = running || pressed ? "panel.importDisabled.busy" : importBlockedReason(view, pending);
			const press = () => {
				if (blocked !== null || inFlight.current) return;
				inFlight.current = true;
				setPressed(true);
				Promise.resolve(importAudio?.()).finally(() => {
					inFlight.current = false;
					setPressed(false);
				});
			};
			const label = translate(running ? "panel.importBusy" : "panel.import");
			const hint = translate(blocked ?? "panel.importing");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
				label: blocked === null ? hint : `${label} · ${hint}`,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					className: `${RecordingPanel_module_default.control} ${blocked !== null ? RecordingPanel_module_default.off : ""}`,
					"aria-label": label,
					"aria-busy": running,
					"aria-disabled": blocked !== null,
					disabled: blocked !== null,
					onClick: press,
					children: running ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: RecordingPanel_module_default.spinner,
						"aria-hidden": "true"
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "ingest" })
				})
			});
		}
		/**
		* Pausing is not stopping: the meeting, its clock and its draft all survive, so
		* the control only exists while one is being captured and turns into its
		* reverse when the meeting is paused.
		*/
		function PauseControl({ pending, pendingAction, run, translate, view }) {
			const paused = view?.phase === "paused";
			const label = paused ? translate("panel.resume") : translate("panel.pause");
			const busyLabel = pendingAction === "pause" ? translate("panel.pausing") : translate("panel.resuming");
			const busy = pendingAction === "pause" || pendingAction === "resume";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
				label: busy ? busyLabel : label,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					className: RecordingPanel_module_default.control,
					"aria-label": label,
					"aria-pressed": paused,
					disabled: pending || busy || !isCapturing(view) || view === null,
					onClick: () => void run({
						action: paused ? "resume" : "pause",
						meeting_id: view?.meetingId ?? ""
					}),
					children: busy ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: RecordingPanel_module_default.spinner,
						"aria-hidden": "true"
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: paused ? "resume" : "pause" })
				})
			});
		}
		function Chevron() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				"aria-hidden": "true",
				viewBox: "0 0 12 12",
				width: "12",
				height: "12",
				className: RecordingPanel_module_default.caretIcon,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M3 4.5 6 7.5 9 4.5",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "1.5",
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			});
		}
		/** The menu needs roughly this much room above the header before it flips below the control. */
		const MENU_CLEARANCE = 260;
		function opensBelow(anchorTop, clearance = MENU_CLEARANCE) {
			return anchorTop < clearance;
		}
		function DeviceMenu({ anchor, devices, menuRef, onChoose, onClose, selectedUID, track, translate }) {
			const options = devices?.filter((device) => track === "mic" ? device.input_channels > 0 : device.output_channels > 0);
			const [below, setBelow] = (0, react.useState)(false);
			(0, react.useLayoutEffect)(() => {
				if (anchor === null) return;
				setBelow(opensBelow(anchor.getBoundingClientRect().top));
			}, [anchor]);
			const item = (uid, name) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				type: "button",
				role: "menuitemradio",
				"aria-checked": selectedUID === uid,
				className: RecordingPanel_module_default.menuItem,
				onClick: () => {
					onChoose(uid);
					onClose();
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: RecordingPanel_module_default.menuCheck,
					children: selectedUID === uid ? "✓" : ""
				}), name]
			}, uid);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				ref: menuRef,
				className: RecordingPanel_module_default.menu,
				"data-below": below ? "true" : void 0,
				role: "menu",
				"aria-label": translate(track === "mic" ? "panel.micDevice" : "panel.systemDevice"),
				children: [item("", translate("panel.deviceDefault")), options === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: RecordingPanel_module_default.menuEmpty,
					role: "menuitem",
					"aria-disabled": "true",
					children: translate("panel.devicesUnavailable")
				}) : options.map((device) => item(device.uid, device.name))]
			});
		}
		function TrackButton({ devices, pending, pendingAction, refreshDevices, run, selectDevice, selectedDevices, track, translate, view }) {
			const state = view?.[track];
			const available = view?.phase === "recording" && pendingAction !== "stop";
			const requested = available && (state?.requested ?? false);
			const action = track === "mic" ? requested ? "mic_off" : "mic_on" : requested ? "system_off" : "system_on";
			const label = translate(track === "mic" ? requested ? "panel.micOn" : "panel.micOff" : requested ? "panel.systemOn" : "panel.systemOff");
			const icon = track === "mic" ? requested ? "mic" : "micOff" : requested ? "system" : "systemOff";
			const selectedUID = track === "mic" ? selectedDevices.mic : selectedDevices.system;
			const [open, setOpen] = (0, react.useState)(false);
			const group = (0, react.useRef)(null);
			const menu = (0, react.useRef)(null);
			const toggleMenu = (0, react.useCallback)(() => {
				setOpen((current) => !current);
				refreshDevices();
			}, [refreshDevices]);
			(0, react.useEffect)(() => {
				if (!open) return void 0;
				const dismiss = (event) => {
					if (event instanceof KeyboardEvent && event.key !== "Escape") return;
					const target = event.target;
					if (event instanceof MouseEvent && (group.current?.contains(target) === true || menu.current?.contains(target) === true)) return;
					setOpen(false);
				};
				document.addEventListener("pointerdown", dismiss);
				document.addEventListener("keydown", dismiss);
				return () => {
					document.removeEventListener("pointerdown", dismiss);
					document.removeEventListener("keydown", dismiss);
				};
			}, [open]);
			const chooseDevice = (uid) => {
				selectDevice(track, uid);
			};
			const selectedName = devices?.devices.find((device) => device.uid === selectedUID)?.name;
			const caretLabel = translate(track === "mic" ? "panel.micDevice" : "panel.systemDevice");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: RecordingPanel_module_default.split,
				ref: group,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
						label: selectedName === void 0 ? label : `${label} · ${selectedName}`,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "ghost",
							className: `${RecordingPanel_module_default.control} ${RecordingPanel_module_default.splitMain} ${!requested ? RecordingPanel_module_default.off : ""} ${available && state?.errorCode != null ? RecordingPanel_module_default.warning : ""}`,
							"aria-label": label,
							"aria-pressed": requested,
							disabled: pending || !available,
							onClick: () => view && void run({
								action,
								meeting_id: view.meetingId
							}),
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: icon })
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "ghost",
						className: `${RecordingPanel_module_default.caret} ${open ? RecordingPanel_module_default.caretOpen : ""}`,
						"aria-label": caretLabel,
						"aria-haspopup": "menu",
						"aria-expanded": open,
						onClick: toggleMenu,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, {})
					}),
					open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(DeviceMenu, {
						anchor: group.current,
						devices: devices?.devices ?? null,
						menuRef: menu,
						selectedUID,
						track,
						translate,
						onChoose: chooseDevice,
						onClose: () => setOpen(false)
					})
				]
			});
		}
		/**
		* The transport row: import, start or stop, pause or resume, the two tracks,
		* and the reference.
		*/
		function RecordingControls(props) {
			const canReference = props.hasRecordingHistory || props.view?.recordingStartedAtMs != null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ImportControl, { ...props }),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(MainControl, { ...props }),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PauseControl, { ...props }),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(TrackButton, {
					...props,
					track: "mic"
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(TrackButton, {
					...props,
					track: "system"
				}),
				/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
					label: props.translate("panel.join"),
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "ghost",
						className: `${RecordingPanel_module_default.control} ${!canReference ? RecordingPanel_module_default.off : ""}`,
						"aria-label": props.translate("panel.join"),
						disabled: props.pending || !canReference,
						onClick: () => void props.join(),
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "mention" })
					})
				})
			] });
		}
		//#endregion
		//#region src/client/RecognizerSelect.tsx
		function normalizeEngine(value) {
			return value === "apple" ? "apple" : value === "parakeet" ? "parakeet" : "paraformer";
		}
		function engineOf(value) {
			return normalizeEngine(value?.asr_engine);
		}
		/**
		* Apple Speech option label. The engine uses the on-device locale chosen in
		* Apple settings, so the option names that locale instead of implying the
		* engine has its own built-in language.
		*/
		function appleLabel(value, translate) {
			const locale = typeof value?.apple_speech_locale === "string" ? value.apple_speech_locale : "";
			if (locale === "en_US") return translate("panel.recognizerAppleEnglish");
			if (locale === "zh_CN") return translate("panel.recognizerAppleChinese");
			if (locale !== "") return translate("panel.recognizerAppleLocale", { locale });
			return translate("panel.recognizerAppleUnset");
		}
		/**
		* Recognition engine switch for the next recording. Each option names the
		* engine together with its actual coverage or selected locale, since the
		* engines are multilingual models rather than free-standing languages. The
		* choice is the profile `asr_engine` setting, so it stays in step with the
		* plugin settings page, and it is read on every render instead of subscribed so
		* this panel stays a pure view of the recording state.
		*/
		function RecognizerSelect(props) {
			const { revision, settings, translate } = props;
			const snapshot = settings?.getSnapshot();
			const value = snapshot?.value;
			const engine = engineOf(value);
			const selectable = settings !== void 0 && snapshot?.writable === true && snapshot.status === "ready";
			const label = translate("panel.recognizer");
			const change = (value) => {
				const next = normalizeEngine(value);
				const fence = revision ?? snapshot?.revision;
				if (settings === void 0 || !selectable || next === engine || fence === void 0) return;
				settings.mutate([{
					op: "set",
					path: ["asr_engine"],
					value: next
				}], fence).catch(() => void 0);
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
				className: RecordingPanel_module_default.recognizer,
				title: translate("panel.recognizerHint"),
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: RecordingPanel_module_default.recognizerLabel,
					children: label
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
					className: RecordingPanel_module_default.recognizerSelect,
					defaultValue: engine,
					disabled: !selectable,
					"aria-label": label,
					onChange: (event) => change(event.target.value),
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
							value: "paraformer",
							children: translate("panel.recognizerParaformer")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
							value: "parakeet",
							children: translate("panel.recognizerParakeet")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
							value: "apple",
							children: appleLabel(value, translate)
						})
					]
				})]
			});
		}
		//#endregion
		//#region src/client/hosted-panel-layout.ts
		/**
		* The panel's local collapse within a column it does not size.
		* @returns the layout the view renders.
		*/
		function useHostedPanelLayout() {
			const [expanded, setExpanded] = (0, react.useState)(true);
			return {
				expanded,
				style: void 0,
				toggle: () => setExpanded((previous) => !previous),
				reset: () => setExpanded(true)
			};
		}
		//#endregion
		//#region src/client/RecordingPanelView.tsx
		function isActive(view) {
			return view?.phase === "starting" || view?.phase === "recording" || view?.phase === "finalizing";
		}
		function phaseState(view) {
			if (waitingForSound(view)) return "warning";
			if (isActive(view)) return "ongoing";
			if (view?.phase === "failed") return "error";
			if (view?.phase === "partial") return "warning";
			return view?.phase === "completed" ? "done" : "idle";
		}
		function waitingForSound(view) {
			return view?.phase === "recording" && (view.mic.requested || view.system.requested) && ![view.mic, view.system].some((track) => track.state === "on" && track.errorCode === null);
		}
		function freshness(view, translate) {
			if (view?.latestDraftAtMs === null || view?.latestDraftAtMs === void 0) return translate("panel.draftWaiting");
			return translate("panel.draftFresh", { seconds: String(Math.max(0, Math.round((Date.now() - view.latestDraftAtMs) / 1e3))) });
		}
		function RecordingStatus({ pendingAction, translate, view }) {
			const time = view?.durationMs ?? view?.recordingElapsedMs;
			const phase = pendingAction === "start" ? "starting" : pendingAction === "stop" ? "finalizing" : view?.phase;
			const stopping = phase === "finalizing" && view?.recordingEndedAtMs == null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: RecordingPanel_module_default.status,
				"aria-live": "polite",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: RecordingPanel_module_default.phase,
					children: [view?.phase === "completed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "check" }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, {
						size: 6,
						state: phaseState(view)
					}), phase === void 0 ? translate("panel.phase.none") : stopping ? translate("panel.stopping") : phase === "recording" && waitingForSound(view) ? translate("panel.waitingForSound") : translate(`phase.${phase}`)]
				}), time !== null && time !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: RecordingPanel_module_default.hint,
					children: durationClock(time)
				})]
			}), view !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: RecordingPanel_module_default.tracks,
				children: ["mic", "system"].map((track) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: `${RecordingPanel_module_default.chip} ${view[track].errorCode !== null ? RecordingPanel_module_default.warning : ""}`,
					children: [
						translate(track === "mic" ? "panel.mic" : "panel.system"),
						" ",
						translate(view[track].errorCode === "SYSTEM_AUDIO_NO_SIGNAL" ? "panel.track.noSignal" : `panel.track.${view[track].state}`)
					]
				}, track))
			})] });
		}
		/**
		* The transcript under the meeting list: the stored one when a meeting is
		* selected, otherwise the live draft of the recording in progress.
		*
		* A stored transcript is read-only, so it never borrows the attribution editor's
		* in-progress names; it already carries the names the host resolved when it
		* assembled the page.
		* @param props - the panel props this section reads.
		* @returns the preview block.
		*/
		function Preview(props) {
			const { attribution, translate, view } = props;
			const stored = props.stored?.transcript ?? null;
			const segments = stored === null ? props.preview.map((segment) => ({
				key: String(segment.seq),
				atMs: segment.startMs,
				speaker: segment.speakerLabel === null ? null : speakerNameFor(segment.speakerLabel, attribution?.names ?? {}),
				text: segment.text
			})) : stored.segments.map((segment) => ({
				key: String(segment.seq),
				atMs: segment.startMs,
				speaker: segment.speakerLabel,
				text: segment.text
			}));
			const empty = segments.length > 0 ? null : stored === null ? view === null ? "panel.readyHint" : "panel.draftWaiting" : "panel.storedEmptyTranscript";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: RecordingPanel_module_default.preview,
				"aria-label": stored === null ? translate("panel.previewAria") : translate("panel.storedTitle"),
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: RecordingPanel_module_default.previewHeading,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: RecordingPanel_module_default.previewTitle,
						children: stored === null ? translate("panel.previewAria") : translate("panel.storedTitle")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: RecordingPanel_module_default.chip,
						children: translate("panel.previewSpeaker")
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: RecordingPanel_module_default.segments,
					children: [empty !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: RecordingPanel_module_default.hint,
						children: translate(empty)
					}), segments.map((segment) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: RecordingPanel_module_default.segment,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: RecordingPanel_module_default.segmentMeta,
							children: [durationClock(segment.atMs), segment.speaker !== null && segment.speaker !== "" && ` · ${segment.speaker}`]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: RecordingPanel_module_default.text,
							children: segment.text
						})]
					}, segment.key))]
				})]
			});
		}
		/**
		* Optional renaming of the detected speaker labels for the exported file. The
		* stored transcript keeps its labels; only the export applies the names.
		*/
		function SpeakerAttributionSection({ attribution, translate }) {
			if (attribution === void 0 || attribution.labels.length === 0) return null;
			const { failure, labels, names, saving, update } = attribution;
			const duplicates = duplicateSpeakerNames(labels, names);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
				className: RecordingPanel_module_default.attribution,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", {
						className: RecordingPanel_module_default.attributionSummary,
						children: translate("panel.attribution")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: RecordingPanel_module_default.hint,
						children: translate("panel.attributionHint")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: RecordingPanel_module_default.attributionFields,
						children: labels.map((label) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							className: RecordingPanel_module_default.attributionField,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: RecordingPanel_module_default.attributionLabel,
								children: label
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								className: RecordingPanel_module_default.attributionInput,
								type: "text",
								value: names[label] ?? "",
								"aria-label": label,
								placeholder: label,
								maxLength: 60,
								spellCheck: false,
								onChange: (event) => update(label, event.target.value)
							})]
						}, label))
					}),
					duplicates.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: `${RecordingPanel_module_default.hint} ${RecordingPanel_module_default.warning}`,
						role: "status",
						children: translate("panel.attributionDuplicate", { names: duplicates.join(" · ") })
					}),
					saving && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: RecordingPanel_module_default.hint,
						role: "status",
						children: translate("panel.attributionSaving")
					})
				]
			}), failure !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
				className: RecordingPanel_module_default.attributionError,
				role: "alert",
				children: translate(failure.action === "load" ? "panel.attributionLoadFailed" : "panel.attributionSaveFailed")
			})] });
		}
		/**
		* The state a stored meeting is in right now, as the list chip shows it. The
		* live facts win over the stored ones: a meeting that is being recorded or
		* transcribed is not "not processed".
		*/
		function meetingState(entry) {
			if (entry.recording) return {
				key: "panel.state.recording",
				tone: "ongoing"
			};
			if (entry.transcribing) return {
				key: "panel.state.transcribing",
				tone: "ongoing"
			};
			if (entry.ingestion.state === "running") return {
				key: "panel.state.transcribing",
				tone: "ongoing"
			};
			const ingested = entry.ingested_transcript_version !== null && entry.ingested_transcript_version >= entry.transcript_version;
			if (entry.ingestion.state === "failed") return {
				key: "panel.state.failed",
				tone: "error"
			};
			if (ingested) return {
				key: "panel.state.ingested",
				tone: "done"
			};
			return {
				key: "panel.state.idle",
				tone: "idle"
			};
		}
		/**
		* The three actions of a stored transcript: reveal the audio if it still
		* exists, delete it irreversibly once the user says so twice, and ingest the
		* committed transcript into the knowledge base.
		*/
		/**
		* Whether the save button has a transcript to read: the stored meeting on
		* screen, or a live one whose transcript is already committed.
		* @param props - the panel props.
		* @returns whether saving can do anything.
		*/
		function hasTranscript(props) {
			if (props.stored?.transcript != null) return true;
			return props.view?.transcriptVersion != null;
		}
		function StoredTranscriptHeader({ actions, stored, translate }) {
			const transcript = stored.transcript;
			if (transcript === null) return null;
			const audio = transcript.audio;
			const ingestion = stored.ingestion;
			const canIngest = !ingestion.running && transcript.transcript_version >= 1;
			const confirmingDelete = actions?.confirmingDelete ?? false;
			const deleteLabel = actions?.deleteLabel ?? confirmAudioDelete(false, translate);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: RecordingPanel_module_default.section,
				"aria-label": translate("panel.section.preview"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: RecordingPanel_module_default.sectionHeading,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: translate("panel.section.preview") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: RecordingPanel_module_default.chip,
							children: translate("panel.storedVersion", { version: String(transcript.transcript_version) })
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: RecordingPanel_module_default.audioActions,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
								label: audio.present ? translate("panel.audioOpen") : translate("panel.audioMissing"),
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									className: RecordingPanel_module_default.utility,
									"aria-label": translate("panel.audioOpen"),
									icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "audioOff" }),
									disabled: !audio.present,
									onClick: () => void stored.openAudio()
								})
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
								label: audio.present ? deleteLabel : translate("panel.audioMissing"),
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									className: RecordingPanel_module_default.utility,
									"aria-label": deleteLabel,
									icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "trash" }),
									disabled: !audio.present || !audio.removable,
									onClick: () => actions?.requestDelete()
								})
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: RecordingPanel_module_default.spacer }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
								label: translate(canIngest ? "panel.ingest" : "panel.ingestUnavailable"),
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									variant: "ghost",
									className: RecordingPanel_module_default.ingestControl,
									"aria-label": translate("panel.ingest"),
									"aria-busy": ingestion.running,
									disabled: !canIngest,
									onClick: () => void ingestion.start(),
									children: ingestion.running ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: RecordingPanel_module_default.spinner,
										"aria-hidden": "true"
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "ingest" })
								})
							})
						]
					}),
					confirmingDelete && audio.present && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: `${RecordingPanel_module_default.hint} ${RecordingPanel_module_default.warning}`,
						role: "status",
						children: deleteLabel
					}),
					stored.freedBytes !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: RecordingPanel_module_default.hint,
						role: "status",
						children: freedLabel(stored.freedBytes, translate)
					}),
					stored.audioFailure !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: RecordingPanel_module_default.attributionError,
						role: "alert",
						children: translate(stored.audioFailure === "delete" ? "panel.audioDeleteFailed" : "panel.audioRevealFailed")
					}),
					ingestion.failure !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: RecordingPanel_module_default.attributionError,
						role: "alert",
						children: [translate(ingestionFailureKey(ingestion.failure)), ingestion.detail !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: RecordingPanel_module_default.hint,
							children: [" ", ingestion.detail]
						})]
					}),
					stored.transcriptLoading && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: RecordingPanel_module_default.hint,
						children: translate("panel.meetingsLoading")
					}),
					stored.transcriptError !== null && !stored.transcriptLoading && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: RecordingPanel_module_default.attributionError,
						role: "alert",
						children: translate("panel.transcriptFailed")
					})
				]
			});
		}
		/**
		* Ask, then delete: the meeting and its audio go, the knowledge base stays.
		* @param entry - the row the trash belongs to.
		* @param stored - the list actions.
		* @param translate - panel copy.
		*/
		async function confirmMeetingDelete(entry, stored, translate) {
			const title = entry.title || translate("panel.untitled");
			if (!(typeof window === "undefined" ? true : window.confirm(`${translate("panel.deleteMeeting")}: ${title}\n\n${translate("panel.deleteMeetingConfirm")}`))) return;
			await stored.deleteMeeting(entry.meeting_id);
		}
		function elapsedSeconds(startedAtMs) {
			if (startedAtMs === null) return null;
			return String(Math.max(0, Math.round((Date.now() - startedAtMs) / 1e3)));
		}
		function MeetingRow({ entry, onDelete, onSelect, selected, translate }) {
			const state = meetingState(entry);
			const runningSince = entry.ingestion.state === "running" ? elapsedSeconds(entry.ingestion.started_at_ms) : null;
			const date = entry.started_at === null ? null : new Date(entry.started_at).toLocaleString();
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				role: "option",
				"aria-selected": selected,
				className: RecordingPanel_module_default.meetingRow,
				"data-selected": selected ? "true" : void 0,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: RecordingPanel_module_default.meetingSelect,
					onClick: onSelect,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: RecordingPanel_module_default.meetingTitle,
							children: entry.title || translate("panel.untitled")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: RecordingPanel_module_default.meetingFacts,
							children: [date !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: date }), entry.duration_ms !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: durationClock(entry.duration_ms) })]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: RecordingPanel_module_default.meetingState,
							"data-tone": state.tone,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.StateDot, {
									size: 6,
									state: state.tone
								}),
								translate(state.key),
								runningSince !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: RecordingPanel_module_default.hint,
									children: [" · ", translate("panel.runningFor", { seconds: runningSince })]
								})
							]
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					size: "sm",
					className: RecordingPanel_module_default.meetingDelete,
					variant: "ghost",
					"aria-label": `${translate("panel.deleteMeeting")}: ${entry.title || translate("panel.untitled")}`,
					title: translate("panel.deleteMeetingConfirm"),
					icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "trash" }),
					onClick: () => onDelete(entry)
				})]
			});
		}
		/**
		* The stored meetings, newest first. The list is pushed to: an invalidation
		* event re-reads it, so a meeting that ends or is ingested appears without the
		* user doing anything.
		*/
		function StoredMeetingsSection({ stored, translate, view }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: RecordingPanel_module_default.section,
				"aria-label": translate("panel.section.meetings"),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: RecordingPanel_module_default.sectionHeading,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: translate("panel.section.meetings") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							size: "sm",
							className: RecordingPanel_module_default.utility,
							"aria-label": translate("panel.refreshMeetings"),
							icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconRefreshOutlineRegular, {}),
							onClick: stored.reload
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: RecordingPanel_module_default.meetingList,
						role: "listbox",
						"aria-label": translate("panel.section.meetings"),
						children: [
							stored.loading && stored.entries.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: RecordingPanel_module_default.hint,
								children: translate("panel.meetingsLoading")
							}),
							stored.error && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: `${RecordingPanel_module_default.hint} ${RecordingPanel_module_default.warning}`,
								role: "alert",
								children: translate("panel.meetingsFailed")
							}),
							!stored.loading && !stored.error && stored.entries.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: RecordingPanel_module_default.hint,
								children: translate("panel.meetingsEmpty")
							}),
							stored.entries.map((entry) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MeetingRow, {
								entry,
								translate,
								selected: entry.meeting_id === stored.transcript?.meeting_id,
								onDelete: (request) => void confirmMeetingDelete(request, stored, translate),
								onSelect: () => stored.select(entry.meeting_id)
							}, entry.meeting_id))
						]
					}),
					stored.meetingFailure !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: `${RecordingPanel_module_default.hint} ${RecordingPanel_module_default.warning}`,
						role: "alert",
						children: stored.meetingFailure
					}),
					view !== null && isActive(view) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: RecordingPanel_module_default.hint,
						children: translate("panel.meetingsLiveHint")
					})
				]
			});
		}
		function confirmAudioDelete(confirming, translate) {
			return confirming ? translate("panel.audioDeleteConfirm") : translate("panel.audioDelete");
		}
		function ingestionFailureKey(failure) {
			if (failure === "notConfigured") return "panel.ingestNotConfigured";
			if (failure === "noTranscript") return "panel.ingestNoTranscript";
			if (failure === "busy") return "panel.ingestBusy";
			if (failure === "noModel") return "panel.ingestNoModel";
			return "panel.ingestFailed";
		}
		function FooterStatus({ translate, view }) {
			const text = isActive(view) ? view?.draftStale ? translate("panel.draftStale") : freshness(view, translate) : view?.finalizationMs === null || view?.finalizationMs === void 0 ? translate("panel.previewHint") : translate("panel.finalization", { seconds: String(Math.round(view.finalizationMs / 100) / 10) });
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: `${RecordingPanel_module_default.hint} ${view?.draftStale ? RecordingPanel_module_default.warning : ""}`,
				children: text
			});
		}
		function RecordingPanelView(props) {
			const { translate } = props;
			const codes = [...new Set([
				props.failure,
				props.view?.mic.errorCode,
				props.view?.system.errorCode
			].filter((code) => code != null))];
			const noSignal = codes.length === 1 && codes[0] === "SYSTEM_AUDIO_NO_SIGNAL";
			const failure = codes.length === 0 ? null : [...new Set(codes.map((code) => recordingErrorCopy(code, translate)))].join("\n");
			const layout = useHostedPanelLayout();
			(0, react.useEffect)(() => {
				if (!layout.expanded || props.prepare === void 0) return;
				const controller = new AbortController();
				props.prepare(controller.signal).catch(() => void 0);
				return () => controller.abort();
			}, [layout.expanded, props.prepare]);
			const toggleLabel = translate(layout.expanded ? "panel.collapse" : "panel.expand");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: RecordingPanel_module_default.panel,
				"data-expanded": layout.expanded,
				style: uiAppearanceStyle(props.appearance ?? {
					family: "",
					scale: 1
				}),
				"aria-label": translate("panel.aria"),
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
					className: RecordingPanel_module_default.header,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingControls, { ...props }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: RecordingPanel_module_default.spacer }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecognizerSelect, {
							revision: props.settingsRevision,
							settings: props.settings,
							translate
						}),
						failure !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
							label: failure,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
								size: "sm",
								className: `${RecordingPanel_module_default.errorControl} ${noSignal ? RecordingPanel_module_default.noSignal : ""}`,
								"aria-label": failure,
								icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconWarningOutlineRegular, {}),
								onClick: () => !layout.expanded && layout.toggle()
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							className: RecordingPanel_module_default.toggle,
							"aria-label": toggleLabel,
							"aria-expanded": layout.expanded,
							onClick: layout.toggle,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: layout.expanded ? "collapse" : "expand" })
						})
					]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: RecordingPanel_module_default.collapsedBody,
					hidden: !layout.expanded,
					"aria-hidden": layout.expanded ? void 0 : true,
					"data-collapsed": !layout.expanded,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: RecordingPanel_module_default.body,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingStatus, { ...props }),
							failure !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: `${RecordingPanel_module_default.error} ${noSignal ? RecordingPanel_module_default.noSignal : ""}`,
								role: "alert",
								children: failure
							}),
							codes.some((code) => /^[A-Z][A-Z0-9_]{0,99}$/.test(code)) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", { children: translate("panel.error.details") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: codes.filter((code) => /^[A-Z][A-Z0-9_]{0,99}$/.test(code)).join(" · ") })] }),
							props.stored !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(StoredMeetingsSection, {
								stored: props.stored,
								translate,
								view: props.view
							}),
							props.stored?.transcript != null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(StoredTranscriptHeader, {
								actions: props.audioActions,
								stored: props.stored,
								translate
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Preview, { ...props }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(SpeakerAttributionSection, {
								attribution: props.attribution,
								translate
							})
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("footer", {
						className: RecordingPanel_module_default.footer,
						children: [
							props.exportNotice != null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: RecordingPanel_module_default.hint,
								children: props.exportNotice
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(FooterStatus, { ...props }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
								label: translate("panel.exportHint"),
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									className: RecordingPanel_module_default.utility,
									"aria-label": props.pendingAction === "export" ? translate("panel.exporting") : translate("panel.export"),
									icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingIcon, { name: "export" }),
									"aria-busy": props.pendingAction === "export",
									disabled: props.exportTranscript === void 0 || props.pending || !hasTranscript(props),
									onClick: () => void props.exportTranscript?.()
								})
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
								label: translate("panel.reset"),
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									size: "sm",
									className: RecordingPanel_module_default.utility,
									"aria-label": translate("panel.reset"),
									icon: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconRefreshOutlineRegular, {}),
									onClick: layout.reset
								})
							})
						]
					})]
				})]
			});
		}
		//#endregion
		//#region src/client/recording-events.ts
		/**
		* Invalidation events, validated the same way every other host value is: a
		* malformed event throws instead of reaching the UI as a half-truth.
		*/
		const CHANGE_REASONS = [
			"created",
			"transcribed",
			"deleted",
			"audio-deleted",
			"ingested"
		];
		const UUID_PATTERN$1 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
		function record$1(value) {
			if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("INVALID_RESPONSE");
			return value;
		}
		function exact$1(value, keys) {
			if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) throw new Error("INVALID_RESPONSE");
		}
		function meetingId(value) {
			if (typeof value !== "string" || !UUID_PATTERN$1.test(value)) throw new Error("INVALID_RESPONSE");
			return value;
		}
		function parseRecordingEvent(value) {
			const item = record$1(value);
			if (item.kind === "resync") {
				exact$1(item, ["kind"]);
				return { kind: "resync" };
			}
			if (item.kind === "meetings/changed") {
				exact$1(item, [
					"kind",
					"reason",
					"meeting_id"
				]);
				const reason = item.reason;
				if (typeof reason !== "string" || !CHANGE_REASONS.includes(reason)) throw new Error("INVALID_RESPONSE");
				return {
					kind: "meetings/changed",
					reason,
					meeting_id: meetingId(item.meeting_id)
				};
			}
			if (item.kind === "recording/changed") {
				exact$1(item, ["kind", "meeting_id"]);
				return {
					kind: "recording/changed",
					meeting_id: item.meeting_id === null ? null : meetingId(item.meeting_id)
				};
			}
			throw new Error("INVALID_RESPONSE");
		}
		/**
		* Parses an `id:` / `data:` frame. Field names and comment lines are ignored,
		* and only the last `data:` line of a frame is read, as SSE specifies.
		*/
		function parseEventFrame(frame) {
			let id = null;
			const data = [];
			for (const line of frame.split("\n")) {
				if (line === "" || line.startsWith(":")) continue;
				const colon = line.indexOf(":");
				const field = colon === -1 ? line : line.slice(0, colon);
				const raw = colon === -1 ? "" : line.slice(colon + 1);
				const text = raw.startsWith(" ") ? raw.slice(1) : raw;
				if (field === "id" && /^\d{1,15}$/u.test(text)) id = Number(text);
				if (field === "data") data.push(text);
			}
			if (data.length === 0) return null;
			return {
				id,
				event: parseRecordingEvent(JSON.parse(data.join("\n")))
			};
		}
		/** How long the client waits for the channel before deciding it is unavailable. */
		const EVENT_CHANNEL_OPEN_MS = 5e3;
		/** Polling cadence while the channel is unavailable or reconnecting. */
		const EVENT_CHANNEL_POLL_MS = 4e3;
		/** Reconnect delay after the channel closes; the client polls meanwhile. */
		const EVENT_CHANNEL_RETRY_MS = 2e3;
		//#endregion
		//#region src/client/recording-rpc-client.ts
		function speakerNameMap(value) {
			const names = {};
			for (const [label, name] of Object.entries(record(value))) {
				if (label === "" || typeof name !== "string" || name === "") throw new Error("INVALID_RESPONSE");
				names[label] = name;
			}
			return names;
		}
		const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
		function record(value) {
			if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("INVALID_RESPONSE");
			return value;
		}
		function exact(value, keys) {
			if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) throw new Error("INVALID_RESPONSE");
		}
		function nullableString(value) {
			if (value === null || typeof value === "string") return value;
			throw new Error("INVALID_RESPONSE");
		}
		function nonnegativeInteger(value) {
			if (Number.isSafeInteger(value) && Number(value) >= 0) return Number(value);
			throw new Error("INVALID_RESPONSE");
		}
		function nullableNonnegativeInteger(value) {
			return value === null ? null : nonnegativeInteger(value);
		}
		function timestamp(value) {
			if (typeof value !== "string" || new Date(value).toISOString() !== value) throw new Error("INVALID_RESPONSE");
			return value;
		}
		function nullableTimestamp(value) {
			return value === null ? null : timestamp(value);
		}
		function phase(value) {
			if ([
				"starting",
				"recording",
				"paused",
				"finalizing",
				"completed",
				"empty",
				"partial",
				"failed",
				"cancelled"
			].includes(value)) return value;
			throw new Error("INVALID_RESPONSE");
		}
		function referencePhase(value) {
			return value === "processing" ? value : phase(value);
		}
		function resultStatus(value) {
			if (value === null || value === "completed" || value === "empty" || value === "partial") return value;
			throw new Error("INVALID_RESPONSE");
		}
		function track(value) {
			const item = record(value);
			exact(item, [
				"errorCode",
				"requested",
				"state"
			]);
			if (typeof item.requested !== "boolean" || item.state !== "off" && item.state !== "on" && item.state !== "failed") throw new Error("INVALID_RESPONSE");
			return {
				errorCode: nullableString(item.errorCode),
				requested: item.requested,
				state: item.state
			};
		}
		function parseRecordingRpcView(value) {
			const item = record(value);
			exact(item, [
				"meetingId",
				"jobId",
				"phase",
				"mic",
				"system",
				"draftRevision",
				"draftStale",
				"latestAudioAtMs",
				"latestDraftAtMs",
				"recordingStartedAtMs",
				"recordingEndedAtMs",
				"recordingElapsedMs",
				"pausedMs",
				"durationMs",
				"transcriptVersion",
				"resultStatus",
				"finalizationMs",
				"errorCode"
			]);
			if (typeof item.meetingId !== "string" || !UUID_PATTERN.test(item.meetingId) || typeof item.jobId !== "string" || typeof item.draftStale !== "boolean") throw new Error("INVALID_RESPONSE");
			const recordingStartedAtMs = nullableNonnegativeInteger(item.recordingStartedAtMs);
			const recordingEndedAtMs = nullableNonnegativeInteger(item.recordingEndedAtMs);
			const recordingElapsedMs = nullableNonnegativeInteger(item.recordingElapsedMs);
			if (recordingStartedAtMs === null && recordingElapsedMs !== null || recordingEndedAtMs !== null && (recordingStartedAtMs === null || recordingEndedAtMs < recordingStartedAtMs || recordingElapsedMs !== recordingEndedAtMs - recordingStartedAtMs)) throw new Error("INVALID_RESPONSE");
			return {
				meetingId: item.meetingId,
				jobId: item.jobId,
				phase: phase(item.phase),
				mic: track(item.mic),
				system: track(item.system),
				draftRevision: nonnegativeInteger(item.draftRevision),
				draftStale: item.draftStale,
				latestAudioAtMs: nullableNonnegativeInteger(item.latestAudioAtMs),
				latestDraftAtMs: nullableNonnegativeInteger(item.latestDraftAtMs),
				recordingStartedAtMs,
				recordingEndedAtMs,
				recordingElapsedMs,
				pausedMs: nonnegativeInteger(item.pausedMs),
				durationMs: nullableNonnegativeInteger(item.durationMs),
				transcriptVersion: nullableNonnegativeInteger(item.transcriptVersion),
				resultStatus: resultStatus(item.resultStatus),
				finalizationMs: nullableNonnegativeInteger(item.finalizationMs),
				errorCode: nullableString(item.errorCode)
			};
		}
		function segment(value) {
			const item = record(value);
			exact(item, [
				"seq",
				"startMs",
				"endMs",
				"speakerLabel",
				"text"
			]);
			if (typeof item.text !== "string") throw new Error("INVALID_RESPONSE");
			const seq = nonnegativeInteger(item.seq);
			const startMs = nonnegativeInteger(item.startMs);
			const endMs = nonnegativeInteger(item.endMs);
			if (endMs < startMs) throw new Error("INVALID_RESPONSE");
			return {
				seq,
				startMs,
				endMs,
				speakerLabel: nullableString(item.speakerLabel),
				text: item.text
			};
		}
		function parseState(value) {
			const item = record(value);
			exact(item, [
				"recording",
				"preview",
				"hasRecordingHistory"
			]);
			if (typeof item.hasRecordingHistory !== "boolean") throw new Error("INVALID_RESPONSE");
			if (!Array.isArray(item.preview)) throw new Error("INVALID_RESPONSE");
			return {
				recording: item.recording === null ? null : parseRecordingRpcView(item.recording),
				hasRecordingHistory: item.hasRecordingHistory,
				preview: item.preview.map(segment)
			};
		}
		function referenceCandidate(value) {
			const item = record(value);
			exact(item, [
				"meeting_id",
				"label",
				"origin",
				"phase",
				"started_at",
				"created_at",
				"recording_elapsed_ms",
				"duration_ms"
			]);
			if (typeof item.meeting_id !== "string" || !UUID_PATTERN.test(item.meeting_id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 255 || item.origin !== "import" && item.origin !== "recording") throw new Error("INVALID_RESPONSE");
			return {
				meeting_id: item.meeting_id,
				label: item.label,
				origin: item.origin,
				phase: referencePhase(item.phase),
				started_at: nullableTimestamp(item.started_at),
				created_at: timestamp(item.created_at),
				recording_elapsed_ms: nullableNonnegativeInteger(item.recording_elapsed_ms),
				duration_ms: nullableNonnegativeInteger(item.duration_ms)
			};
		}
		function referenceCandidates(value) {
			if (!Array.isArray(value) || value.length > 20) throw new Error("INVALID_RESPONSE");
			return value.map(referenceCandidate);
		}
		function transcriptExportValue(value) {
			const item = record(value);
			exact(item, [
				"bytes",
				"format",
				"meeting_id",
				"output_path",
				"segment_count",
				"transcript_version"
			]);
			if (typeof item.meeting_id !== "string" || !UUID_PATTERN.test(item.meeting_id) || typeof item.output_path !== "string" || !item.output_path.startsWith("/") || item.format !== "md" && item.format !== "txt" && item.format !== "srt" && item.format !== "vtt") throw new Error("INVALID_RESPONSE");
			return {
				bytes: nonnegativeInteger(item.bytes),
				format: item.format,
				meeting_id: item.meeting_id,
				output_path: item.output_path,
				segment_count: nonnegativeInteger(item.segment_count),
				transcript_version: nonnegativeInteger(item.transcript_version)
			};
		}
		function audioDevice(value) {
			const item = record(value);
			exact(item, [
				"uid",
				"name",
				"input_channels",
				"output_channels",
				"default_input",
				"default_output"
			]);
			if (typeof item.uid !== "string" || item.uid.length === 0 || typeof item.name !== "string" || item.name.length === 0 || typeof item.default_input !== "boolean" || typeof item.default_output !== "boolean") throw new Error("INVALID_RESPONSE");
			return {
				uid: item.uid,
				name: item.name,
				input_channels: nonnegativeInteger(item.input_channels),
				output_channels: nonnegativeInteger(item.output_channels),
				default_input: item.default_input,
				default_output: item.default_output
			};
		}
		function audioDeviceInventory(value) {
			const item = record(value);
			exact(item, [
				"default_input_uid",
				"default_output_uid",
				"devices"
			]);
			if (!Array.isArray(item.devices)) throw new Error("INVALID_RESPONSE");
			return {
				default_input_uid: nullableString(item.default_input_uid),
				default_output_uid: nullableString(item.default_output_uid),
				devices: item.devices.map(audioDevice)
			};
		}
		function storedAudio(value) {
			const item = record(value);
			exact(item, [
				"present",
				"size_bytes",
				"removable"
			]);
			if (typeof item.present !== "boolean" || typeof item.removable !== "boolean") throw new Error("INVALID_RESPONSE");
			return {
				present: item.present,
				size_bytes: nonnegativeInteger(item.size_bytes),
				removable: item.removable && item.present
			};
		}
		const INGESTION_STATES = [
			"idle",
			"running",
			"succeeded",
			"failed"
		];
		function ingestionState(value) {
			if (typeof value !== "string" || !INGESTION_STATES.includes(value)) throw new Error("INVALID_RESPONSE");
			return value;
		}
		function storedIngestion(value) {
			const item = record(value);
			exact(item, [
				"state",
				"transcript_version",
				"error_code",
				"started_at_ms",
				"finished_at_ms"
			]);
			const startedAtMs = nullableNonnegativeInteger(item.started_at_ms);
			const finishedAtMs = nullableNonnegativeInteger(item.finished_at_ms);
			if (startedAtMs !== null && finishedAtMs !== null && finishedAtMs < startedAtMs) throw new Error("INVALID_RESPONSE");
			return {
				state: ingestionState(item.state),
				transcript_version: nullableNonnegativeInteger(item.transcript_version),
				error_code: nullableString(item.error_code),
				started_at_ms: startedAtMs,
				finished_at_ms: finishedAtMs
			};
		}
		function okfIngestValue(value) {
			const item = record(value);
			exact(item, [
				"job_id",
				"state",
				"transcript_version",
				"error_code",
				"message",
				"started_at_ms"
			]);
			if (item.job_id !== null && (typeof item.job_id !== "string" || item.job_id === "")) throw new Error("INVALID_RESPONSE");
			return {
				job_id: item.job_id,
				state: ingestionState(item.state),
				transcript_version: nullableNonnegativeInteger(item.transcript_version),
				error_code: nullableString(item.error_code),
				message: nullableString(item.message),
				started_at_ms: nullableNonnegativeInteger(item.started_at_ms)
			};
		}
		function storedMeeting(value) {
			const item = record(value);
			exact(item, [
				"meeting_id",
				"title",
				"started_at",
				"duration_ms",
				"transcript_version",
				"status",
				"ingested_transcript_version",
				"transcribing",
				"recording",
				"audio",
				"ingestion"
			]);
			if (typeof item.meeting_id !== "string" || !UUID_PATTERN.test(item.meeting_id) || typeof item.status !== "string" || item.status !== "completed" && item.status !== "partial" || typeof item.transcribing !== "boolean" || typeof item.recording !== "boolean" || typeof item.title !== "string") throw new Error("INVALID_RESPONSE");
			const audio = storedAudio(item.audio);
			const ingestion = storedIngestion(item.ingestion);
			const transcriptVersion = nonnegativeInteger(item.transcript_version);
			const ingested = nullableNonnegativeInteger(item.ingested_transcript_version);
			if (ingested !== null && ingested > transcriptVersion) throw new Error("INVALID_RESPONSE");
			if (ingestion.transcript_version !== null && ingestion.transcript_version > transcriptVersion) throw new Error("INVALID_RESPONSE");
			return {
				meeting_id: item.meeting_id,
				title: item.title,
				started_at: nullableTimestamp(item.started_at),
				duration_ms: nullableNonnegativeInteger(item.duration_ms),
				transcript_version: transcriptVersion,
				status: item.status,
				ingested_transcript_version: ingested,
				transcribing: item.transcribing,
				recording: item.recording,
				audio,
				ingestion
			};
		}
		function storedMeetings(value) {
			const item = record(value);
			exact(item, ["items"]);
			if (!Array.isArray(item.items)) throw new Error("INVALID_RESPONSE");
			return { items: item.items.map(storedMeeting) };
		}
		function storedTranscript(value, meetingId) {
			const item = record(value);
			exact(item, [
				"meeting_id",
				"title",
				"transcript_version",
				"duration_ms",
				"started_at",
				"audio",
				"ingestion",
				"segments"
			]);
			if (typeof item.meeting_id !== "string" || item.meeting_id !== meetingId || typeof item.title !== "string") throw new Error("INVALID_RESPONSE");
			if (!Array.isArray(item.segments)) throw new Error("INVALID_RESPONSE");
			const segments = item.segments.map(segment);
			if (segments.some((entry, index) => index > 0 && entry.seq <= segments[index - 1].seq)) throw new Error("INVALID_RESPONSE");
			const transcriptVersion = nonnegativeInteger(item.transcript_version);
			const ingestion = storedIngestion(item.ingestion);
			if (ingestion.transcript_version !== null && ingestion.transcript_version > transcriptVersion) throw new Error("INVALID_RESPONSE");
			return {
				meeting_id: item.meeting_id,
				title: item.title,
				transcript_version: transcriptVersion,
				duration_ms: nullableNonnegativeInteger(item.duration_ms),
				started_at: nullableTimestamp(item.started_at),
				audio: storedAudio(item.audio),
				ingestion,
				segments
			};
		}
		function syncValue(value) {
			const item = record(value);
			exact(item, ["removed", "kept"]);
			return {
				removed: nonnegativeInteger(item.removed),
				kept: nonnegativeInteger(item.kept)
			};
		}
		function deleteMeetingValue(value, meetingId) {
			const shaped = record(value);
			if (shaped === null || shaped.meeting_id !== meetingId || typeof shaped.freed_bytes !== "number" || !Number.isSafeInteger(shaped.freed_bytes) || shaped.freed_bytes < 0) throw new Error("INVALID_RESPONSE");
			return {
				freed_bytes: shaped.freed_bytes,
				meeting_id: shaped.meeting_id
			};
		}
		function audioDeletedValue(value, meetingId) {
			const item = record(value);
			exact(item, ["meeting_id", "freed_bytes"]);
			if (item.meeting_id !== meetingId) throw new Error("INVALID_RESPONSE");
			return {
				meeting_id: meetingId,
				freed_bytes: nonnegativeInteger(item.freed_bytes)
			};
		}
		function importResult(value) {
			const item = record(value);
			exact(item, [
				"outcome",
				"meetingId",
				"jobId",
				"status"
			]);
			if (item.outcome === "cancelled") {
				if (item.meetingId !== null || item.jobId !== null || item.status !== null) throw new Error("INVALID_RESPONSE");
				return {
					jobId: null,
					meetingId: null,
					outcome: "cancelled",
					status: null
				};
			}
			const meetingId = item.meetingId;
			const jobId = item.jobId;
			if (item.outcome !== "imported" || item.status !== "processing" || typeof meetingId !== "string" || !UUID_PATTERN.test(meetingId) || typeof jobId !== "string" || jobId === "") throw new Error("INVALID_RESPONSE");
			return {
				jobId,
				meetingId,
				outcome: "imported",
				status: "processing"
			};
		}
		async function call(rpc, endpoint, payload, signal) {
			const result = await callRecordingRpc(rpc, endpoint, payload, signal);
			if (!result.ok) throw new Error(result.error.message);
			return result.value;
		}
		/** The event channel lives under the recording mount, not on the RPC channel. */
		const EVENT_CHANNEL_PATH = "/dsh-asr-recording/events";
		function textOf(data) {
			if (typeof data === "string") return data;
			throw new Error("INVALID_RESPONSE");
		}
		var RecordingRpcClient = class {
			/**
			* @param rpc - the unary channel.
			* @param events - the live channel; without it every subscription polls.
			*/
			constructor(rpc, events) {
				this.rpc = rpc;
				this.events = events;
			}
			async prepareModels(signal) {
				if (await call(this.rpc, "models/prepare", {}, signal) !== null) throw new Error("INVALID_RESPONSE");
			}
			async state(signal) {
				return parseState(await call(this.rpc, "state", {}, signal));
			}
			async referenceCandidates(payload, signal) {
				return referenceCandidates(await call(this.rpc, "references/candidates", payload, signal));
			}
			async resolveMeetingReference(payload, signal) {
				return referenceCandidate(await call(this.rpc, "references/resolve", payload, signal));
			}
			async control(payload, signal) {
				return parseRecordingRpcView(await call(this.rpc, "control", payload, signal));
			}
			async exportTranscript(payload, signal) {
				return transcriptExportValue(await call(this.rpc, "transcripts/export", payload, signal));
			}
			/**
			* Opens the shell's file picker and queues the chosen audio for
			* transcription. A dismissed picker is an outcome, not a failure, so the
			* caller can stay silent about it.
			*/
			async importAudio(signal) {
				return importResult(await call(this.rpc, "meetings/import", {}, signal));
			}
			/** Speaker label to display name for one meeting; unnamed labels are absent. */
			async speakerNames(payload, signal) {
				const value = record(await call(this.rpc, "transcripts/speaker-names", payload, signal));
				exact(value, ["speaker_names"]);
				return { speaker_names: speakerNameMap(value.speaker_names) };
			}
			/** Replaces the stored attribution for one meeting; an empty map clears it. */
			async saveSpeakerNames(payload, signal) {
				const value = record(await call(this.rpc, "transcripts/save-speaker-names", payload, signal));
				exact(value, ["speaker_names"]);
				return { speaker_names: speakerNameMap(value.speaker_names) };
			}
			/** Lists CoreAudio devices through the signed helper. */
			async listDevices(signal) {
				return audioDeviceInventory(await call(this.rpc, "devices/list", {}, signal));
			}
			/** Resolves the folder the user picked, or null when the dialog was cancelled. */
			async chooseTranscriptDirectory(signal) {
				const value = await call(this.rpc, "transcripts/choose-directory", {}, signal);
				if (value === null) return null;
				if (typeof value !== "string" || !value.startsWith("/")) throw new Error("INVALID_RESPONSE");
				return value;
			}
			/** Resolves the Open knowledge base folder the user picked, or null when cancelled. */
			async chooseOkfDirectory(signal) {
				const value = await call(this.rpc, "okf/choose-directory", {}, signal);
				if (value === null) return null;
				if (typeof value !== "string" || !value.startsWith("/")) throw new Error("INVALID_RESPONSE");
				return value;
			}
			/** Stored meetings, newest first, as the panel list shows them. */
			async listMeetings(payload = {}, signal) {
				return storedMeetings(await call(this.rpc, "meetings/list", payload, signal));
			}
			/** One meeting's committed transcript with its audio and ingestion facts. */
			async meetingTranscript(payload, signal) {
				return storedTranscript(await call(this.rpc, "meetings/transcript", payload, signal), payload.meeting_id);
			}
			/**
			* Asks the shell to reveal one meeting's audio. Resolves true when it was
			* revealed; false means the panel should offer its own open action instead.
			*/
			async revealMeetingAudio(payload, signal) {
				const value = await call(this.rpc, "meetings/audio/reveal", payload, signal);
				if (value === null) return false;
				if (value !== payload.meeting_id) throw new Error("INVALID_RESPONSE");
				return true;
			}
			/** Deletes one meeting's managed audio. Irreversible, so `confirm` is required. */
			/**
			* Delete a whole meeting: rows, transcript and audio file. The knowledge base
			* bundle is a separate derivative and is never touched by this.
			*/
			async deleteMeeting(payload, signal) {
				return deleteMeetingValue(await call(this.rpc, "meetings/delete", payload, signal), payload.meeting_id);
			}
			async deleteMeetingAudio(payload, signal) {
				if (payload.confirm !== true) throw new Error("CONFIRMATION_REQUIRED");
				return audioDeletedValue(await call(this.rpc, "meetings/audio/delete", payload, signal), payload.meeting_id);
			}
			/** Counts, or with `apply` drops, meetings whose knowledge-base file vanished. */
			async syncMeetings(payload = {}, signal) {
				return syncValue(await call(this.rpc, "meetings/sync", payload, signal));
			}
			/** Starts one ingestion; the returned state is already the queued attempt. */
			async ingestMeeting(payload, signal) {
				return okfIngestValue(await call(this.rpc, "okf/ingest", payload, signal));
			}
			/**
			* The recovery path for ingestion status: the event channel reports change,
			* this reports the state after a missed event or a reload.
			*/
			async ingestionStatus(meetingId, signal) {
				return okfIngestValue(await call(this.rpc, "okf/ingest/status", { meeting_id: meetingId }, signal));
			}
			/**
			* Subscribes to invalidation events.
			*
			* Events push on the Connection's own socket; while that channel is missing,
			* closing, or reconnecting the subscription polls `onPoll` instead, so the
			* panel keeps up on every DSH series. A malformed event ends the channel
			* rather than reaching the listener. Unsubscribing is idempotent.
			*/
			subscribeEvents(listener, onPoll, events = this.events) {
				let stopped = false;
				let socket;
				let polling;
				let reconnect;
				let watchdog;
				let attempt = 0;
				const poll = () => {
					try {
						onPoll();
					} catch {}
				};
				const startPolling = () => {
					if (stopped || polling !== void 0) return;
					poll();
					polling = setInterval(poll, EVENT_CHANNEL_POLL_MS);
				};
				const stopPolling = () => {
					clearInterval(polling);
					polling = void 0;
				};
				/** Drop the current socket without unsubscribing, and fall back to polling. */
				const lose = (closeCode) => {
					if (stopped) return;
					clearTimeout(watchdog);
					watchdog = void 0;
					const lost = socket;
					socket = void 0;
					if (closeCode !== void 0 && lost !== void 0) try {
						lost.close(closeCode, "dropped");
					} catch {}
					startPolling();
					if (closeCode === void 0) scheduleReconnect();
				};
				const scheduleReconnect = () => {
					if (stopped || reconnect !== void 0) return;
					attempt += 1;
					reconnect = setTimeout(() => {
						reconnect = void 0;
						open();
					}, Math.min(EVENT_CHANNEL_RETRY_MS * attempt, EVENT_CHANNEL_POLL_MS));
				};
				const open = () => {
					if (stopped) return;
					if (events === void 0) {
						startPolling();
						return;
					}
					let candidate;
					try {
						candidate = events.openWebSocket(EVENT_CHANNEL_PATH);
					} catch {
						startPolling();
						scheduleReconnect();
						return;
					}
					socket = candidate;
					let opened = false;
					watchdog = setTimeout(() => {
						if (!opened) lose();
					}, EVENT_CHANNEL_OPEN_MS);
					candidate.addEventListener("open", () => {
						if (stopped || socket !== candidate) return;
						opened = true;
						clearTimeout(watchdog);
						watchdog = void 0;
						attempt = 0;
						stopPolling();
						poll();
					});
					candidate.addEventListener("message", (message) => {
						if (stopped || socket !== candidate) return;
						let frame;
						try {
							frame = parseEventFrame(textOf(message.data));
						} catch {
							lose(1002);
							return;
						}
						if (frame !== null) listener(frame.event);
					});
					candidate.addEventListener("error", () => {
						if (!opened) lose();
					});
					candidate.addEventListener("close", () => {
						if (socket === candidate) lose();
					});
				};
				open();
				return { unsubscribe: () => {
					if (stopped) return;
					stopped = true;
					stopPolling();
					clearTimeout(reconnect);
					clearTimeout(watchdog);
					reconnect = void 0;
					watchdog = void 0;
					const closing = socket;
					socket = void 0;
					try {
						closing?.close(1e3, "unsubscribed");
					} catch {}
				} };
			}
		};
		//#endregion
		//#region src/client/RecordingPanel.tsx
		function recordOrEmpty(value) {
			return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
		}
		const POLL_MS = 2e3;
		const SPEAKER_SAVE_DELAY_MS = 400;
		function trackError(view) {
			if (view?.mic.errorCode !== null && view?.mic.errorCode !== void 0) return view.mic.errorCode;
			if (view?.system.errorCode !== null && view?.system.errorCode !== void 0) return view.system.errorCode;
			return view?.errorCode ?? null;
		}
		function useRecordingSnapshot(client, references, onSnapshot) {
			const mounted = (0, react.useRef)(true);
			const [view, setView] = (0, react.useState)(null);
			const [hasRecordingHistory, setHasRecordingHistory] = (0, react.useState)(false);
			const [preview, setPreview] = (0, react.useState)([]);
			const [error, setError] = (0, react.useState)(null);
			const [readError, setReadError] = (0, react.useState)(null);
			const latestRefresh = (0, react.useRef)(0);
			const refresh = (0, react.useCallback)(async (signal) => {
				const request = ++latestRefresh.current;
				const state = await client.state(signal);
				if (!mounted.current || request !== latestRefresh.current) return;
				setReadError(null);
				setView(state.recording);
				setPreview(state.preview);
				setHasRecordingHistory(state.hasRecordingHistory);
				references.observeRecording(state.recording);
				onSnapshot?.(state.recording);
			}, [
				client,
				onSnapshot,
				references
			]);
			(0, react.useEffect)(() => {
				mounted.current = true;
				const controller = new AbortController();
				const tick = () => void refresh(controller.signal).catch((cause) => {
					if (mounted.current && !controller.signal.aborted) setReadError(cause instanceof Error ? cause.message : "ENGINE_FAILURE");
				});
				tick();
				const timer = setInterval(tick, POLL_MS);
				return () => {
					mounted.current = false;
					controller.abort();
					clearInterval(timer);
				};
			}, [refresh]);
			return {
				error: error ?? readError,
				hasRecordingHistory,
				mounted,
				preview,
				refresh,
				setError,
				setView,
				view
			};
		}
		/**
		* Delete-audio needs two presses. The first only changes the label; the second
		* runs. A new meeting resets it, so a confirmation never carries across rows.
		*/
		function useAudioActions(stored, confirmingDelete, setConfirmingDelete, translate) {
			return {
				confirmingDelete,
				deleteLabel: translate(confirmingDelete ? "panel.audioDeleteConfirm" : "panel.audioDelete"),
				requestDelete: () => {
					if (!confirmingDelete) {
						setConfirmingDelete(true);
						return;
					}
					setConfirmingDelete(false);
					stored.deleteAudio();
				}
			};
		}
		function useRecordingControl(options) {
			const generation = (0, react.useRef)(0);
			return (0, react.useCallback)(async (payload) => {
				const request = ++generation.current;
				let settled = false;
				const { client, currentSessionId, mounted, references, refresh } = options;
				const startSessionId = payload.action === "start" ? currentSessionId() : void 0;
				options.setPending(payload.action);
				options.setError(null);
				try {
					const next = await client.control(payload);
					if (!mounted.current) return;
					options.setView(next);
					options.setPending(null);
					settled = true;
					if (payload.action === "start") await references.recordingStarted(next, startSessionId);
					else references.observeRecording(next);
					await refresh();
				} catch (cause) {
					if (mounted.current && generation.current === request) options.setError(cause instanceof Error ? cause.message : "ENGINE_FAILURE");
				} finally {
					if (mounted.current && !settled && generation.current === request) options.setPending(null);
				}
			}, [options]);
		}
		function useJoinReference(options) {
			return (0, react.useCallback)(async () => {
				options.setPending("join");
				options.setError(null);
				try {
					await options.references.join(options.view);
				} catch (cause) {
					if (options.mounted.current) {
						const code = cause instanceof Error ? cause.message : "ENGINE_FAILURE";
						options.setError(code === "NO_SESSION_AVAILABLE" ? options.translate("panel.noSession") : code);
					}
				} finally {
					if (options.mounted.current) options.setPending(null);
				}
			}, [options]);
		}
		/**
		* Imports one audio file through the shell's picker. The list is reloaded here
		* rather than left to the `meetings/changed` event, so the new meeting is on
		* screen as soon as the call returns. A dismissed picker is not an error, so it
		* leaves the panel exactly as it was.
		*/
		function useAudioImport(options) {
			return (0, react.useCallback)(async () => {
				options.setImportPending(true);
				options.setError(null);
				try {
					const result = await options.client.importAudio();
					if (!options.mounted.current) return;
					if (result.outcome === "imported") options.reloadMeetings();
				} catch (cause) {
					if (!options.mounted.current) return;
					const code = cause instanceof Error ? cause.message : "ENGINE_FAILURE";
					options.setError(code);
				} finally {
					if (options.mounted.current) options.setImportPending(false);
				}
			}, [options]);
		}
		function errorCode(cause) {
			return cause instanceof Error ? cause.message : "ENGINE_FAILURE";
		}
		function sameSpeakerNames(left, right) {
			const keys = Object.keys(left);
			return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
		}
		/** Distinct speaker labels of the visible draft, in first-appearance order. */
		function speakerLabels(preview) {
			const seen = /* @__PURE__ */ new Set();
			const labels = [];
			for (const segment of preview) {
				const label = segment.speakerLabel;
				if (label === null || label === "" || seen.has(label)) continue;
				seen.add(label);
				labels.push(label);
			}
			return labels;
		}
		/**
		* A stored name wins over the local text unless the local text is an unsaved
		* edit, so a reload triggered by new segments cannot discard typing.
		*/
		function mergeStoredSpeakerNames(stored, local, saved, labels) {
			const merged = {};
			for (const label of labels) {
				const current = local[label] ?? "";
				const value = current !== "" && normalizeSpeakerName(current) !== (saved[label] ?? "") ? current : stored[label] ?? "";
				if (value !== "") merged[label] = value;
			}
			return merged;
		}
		/**
		* Keeps the names typed for the current draft in sync with the stored
		* attribution: loads on a new meeting or new labels and saves edits after a
		* short pause, so typing does not produce one request per keystroke.
		*/
		function useSpeakerAttribution(options) {
			const { client, labels, meetingId, mounted } = options;
			const labelsKey = labels.join("\0");
			const loadKey = meetingId === null ? null : `${meetingId}\u0000${labelsKey}`;
			const [names, setNames] = (0, react.useState)({});
			const [saving, setSaving] = (0, react.useState)(false);
			const [failure, setFailure] = (0, react.useState)(null);
			const [readyKey, setReadyKey] = (0, react.useState)(null);
			const lastSaved = (0, react.useRef)({});
			const lastMeetingId = (0, react.useRef)(null);
			(0, react.useEffect)(() => {
				if (meetingId === null || loadKey === null) {
					lastMeetingId.current = null;
					lastSaved.current = {};
					setNames({});
					setSaving(false);
					setFailure(null);
					setReadyKey(null);
					return;
				}
				const controller = new AbortController();
				if (lastMeetingId.current !== meetingId) {
					lastMeetingId.current = meetingId;
					lastSaved.current = {};
					setNames({});
				}
				setReadyKey(null);
				client.speakerNames({ meeting_id: meetingId }, controller.signal).then((result) => {
					if (!mounted.current || controller.signal.aborted) return;
					const previous = lastSaved.current;
					lastSaved.current = assignedSpeakerNames(labels, result.speaker_names);
					setNames((current) => mergeStoredSpeakerNames(result.speaker_names, current, previous, labels));
					setFailure(null);
					setReadyKey(loadKey);
				}).catch((cause) => {
					if (!mounted.current || controller.signal.aborted) return;
					setFailure({
						action: "load",
						code: errorCode(cause)
					});
					setReadyKey(loadKey);
				});
				return () => controller.abort();
			}, [
				client,
				labelsKey,
				loadKey,
				meetingId,
				mounted
			]);
			const assigned = (0, react.useMemo)(() => assignedSpeakerNames(labels, names), [labelsKey, names]);
			(0, react.useEffect)(() => {
				if (meetingId === null || loadKey === null || readyKey !== loadKey) return void 0;
				if (sameSpeakerNames(assigned, lastSaved.current)) return void 0;
				const controller = new AbortController();
				setFailure((current) => current?.action === "save" ? null : current);
				const timer = setTimeout(() => {
					if (!mounted.current || controller.signal.aborted) return;
					setSaving(true);
					client.saveSpeakerNames({
						meeting_id: meetingId,
						speaker_names: assigned
					}, controller.signal).then((result) => {
						if (!mounted.current || controller.signal.aborted) return;
						lastSaved.current = assignedSpeakerNames(labels, result.speaker_names);
						setSaving(false);
						setFailure(null);
					}).catch((cause) => {
						if (!mounted.current || controller.signal.aborted) return;
						setSaving(false);
						setFailure({
							action: "save",
							code: errorCode(cause)
						});
					});
				}, SPEAKER_SAVE_DELAY_MS);
				return () => {
					clearTimeout(timer);
					controller.abort();
					if (mounted.current) setSaving(false);
				};
			}, [
				assigned,
				client,
				loadKey,
				meetingId,
				mounted,
				readyKey
			]);
			const pendingSave = (0, react.useRef)(null);
			pendingSave.current = meetingId === null || readyKey !== loadKey ? null : {
				meetingId,
				names: assigned
			};
			(0, react.useEffect)(() => () => {
				const pending = pendingSave.current;
				if (pending === null || sameSpeakerNames(pending.names, lastSaved.current)) return;
				client.saveSpeakerNames({
					meeting_id: pending.meetingId,
					speaker_names: pending.names
				}).catch(() => void 0);
			}, [client]);
			return {
				labels,
				names,
				saving,
				failure,
				update: (0, react.useCallback)((label, name) => {
					setNames((current) => {
						const next = { ...current };
						if (name === "") delete next[label];
						else next[label] = name;
						return next;
					});
				}, [])
			};
		}
		/**
		* Exports the committed Markdown transcript. The configured folder is used by
		* default; modifier-click asks for a folder and remembers it, so the first
		* export also configures the plugin setting. Renamed speakers are sent along,
		* and an untouched map leaves the payload exactly as before.
		*/
		function useTranscriptExport(options) {
			return (0, react.useCallback)(async () => {
				const meetingId = options.meetingId;
				if (meetingId === null) return;
				const speakerNames = assignedSpeakerNames(options.labels, options.speakerNames);
				options.setPending("export");
				options.setError(null);
				options.setNotice(null);
				try {
					const result = await options.client.exportTranscript({
						destination: "choose",
						format: "md",
						include_speakers: true,
						include_timestamps: true,
						meeting_id: meetingId,
						...Object.keys(speakerNames).length === 0 ? {} : { speaker_names: speakerNames }
					});
					if (!options.mounted.current) return;
					options.setNotice(options.translate("panel.exportSaved", { path: result.output_path }));
				} catch (cause) {
					if (!options.mounted.current) return;
					const code = cause instanceof Error ? cause.message : "ENGINE_FAILURE";
					options.setError(code);
				} finally {
					if (options.mounted.current) options.setPending(null);
				}
			}, [options]);
		}
		function RecordingPanel(props) {
			const { currentSessionId, locale, onSnapshot, references, rpc, settings, translate } = props;
			(0, react.useSyncExternalStore)((listener) => locale.subscribe(listener), () => locale.getSnapshot());
			const client = (0, react.useMemo)(() => new RecordingRpcClient(rpc), [rpc]);
			const snapshot = useRecordingSnapshot(client, references, onSnapshot);
			const prepare = (0, react.useCallback)((signal) => client.prepareModels(signal), [client]);
			const [pendingAction, setPending] = (0, react.useState)(null);
			const [exportNotice, setExportNotice] = (0, react.useState)(null);
			const [importPending, setImportPending] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				if (pendingAction !== "stop") return;
				const controller = new AbortController();
				const timer = setInterval(() => void snapshot.refresh(controller.signal).catch(() => void 0), 200);
				return () => {
					controller.abort();
					clearInterval(timer);
				};
			}, [pendingAction, snapshot.refresh]);
			const run = useRecordingControl({
				client,
				currentSessionId,
				mounted: snapshot.mounted,
				references,
				refresh: snapshot.refresh,
				setError: snapshot.setError,
				setPending,
				setView: snapshot.setView
			});
			const join = useJoinReference({
				mounted: snapshot.mounted,
				references,
				setError: snapshot.setError,
				setPending,
				translate,
				view: snapshot.view?.recordingStartedAtMs === null ? null : snapshot.view
			});
			const settingsSnapshot = (0, react.useSyncExternalStore)((0, react.useCallback)((listener) => settings?.subscribe(listener) ?? (() => void 0), [settings]), (0, react.useCallback)(() => settings?.getSnapshot() ?? null, [settings]));
			const [devices, setDevices] = (0, react.useState)(null);
			const refreshDevices = (0, react.useCallback)(async () => {
				try {
					setDevices(await client.listDevices());
				} catch {
					setDevices(null);
				}
			}, [client]);
			(0, react.useEffect)(() => {
				refreshDevices();
			}, [refreshDevices]);
			const selectDevice = (0, react.useCallback)(async (track, uid) => {
				const current = settings?.getSnapshot();
				if (settings === void 0 || current === null || current === void 0) return;
				await settings.mutate([{
					op: "set",
					path: [track === "mic" ? "mic_device_uid" : "system_device_uid"],
					value: uid
				}], current.revision);
			}, [settings]);
			const configValues = recordOrEmpty(settingsSnapshot?.value);
			const selectedDevices = (0, react.useMemo)(() => ({
				mic: typeof configValues.mic_device_uid === "string" ? configValues.mic_device_uid : "",
				system: typeof configValues.system_device_uid === "string" ? configValues.system_device_uid : ""
			}), [configValues]);
			const labels = (0, react.useMemo)(() => speakerLabels(snapshot.preview), [snapshot.preview]);
			const attribution = useSpeakerAttribution({
				client,
				labels,
				meetingId: snapshot.view?.meetingId ?? null,
				mounted: snapshot.mounted
			});
			const failure = snapshot.error ?? trackError(snapshot.view);
			const stored = useStoredMeetings({
				client,
				mounted: snapshot.mounted,
				active: true,
				recordingPhase: snapshot.view?.phase ?? null,
				translate
			});
			const importAudio = useAudioImport({
				client,
				mounted: snapshot.mounted,
				reloadMeetings: stored.reload,
				setError: snapshot.setError,
				setImportPending
			});
			const exportTranscript = useTranscriptExport({
				client,
				labels,
				mounted: snapshot.mounted,
				setError: snapshot.setError,
				setNotice: setExportNotice,
				setPending,
				settings,
				speakerNames: attribution.names,
				translate,
				meetingId: stored.transcript?.meeting_id ?? snapshot.view?.meetingId ?? null
			});
			const [confirmingDelete, setConfirmingDelete] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				setConfirmingDelete(false);
			}, [stored.transcript?.meeting_id]);
			const audioActions = useAudioActions(stored, confirmingDelete, setConfirmingDelete, translate);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingPanelView, {
				appearance: (0, react.useMemo)(() => readUiAppearance(settingsSnapshot?.value), [settingsSnapshot?.value]),
				audioActions,
				stored,
				devices,
				exportNotice,
				exportTranscript,
				importAudio,
				refreshDevices,
				selectDevice,
				selectedDevices,
				failure,
				importPending,
				join,
				pending: pendingAction !== null || importPending,
				pendingAction,
				attribution,
				hasRecordingHistory: snapshot.hasRecordingHistory,
				prepare,
				preview: snapshot.preview,
				run,
				settings,
				settingsRevision: settingsSnapshot?.revision,
				translate,
				view: snapshot.view
			});
		}
		//#endregion
		//#region src/client/panel-host.module.css
		var panel_host_module_default = {
			"seat": "bs_jCG_seat",
			"statusDot": "bs_jCG_statusDot",
			"toggleButton": "bs_jCG_toggleButton",
			"toggleIcon": "bs_jCG_toggleIcon"
		};
		/**
		* Decide the composition for one frame width in the fallback column seat. A
		* track needs room beside the centre; below that, or whenever the frame cannot
		* fit its minimum column, the panel covers the frame rather than becoming a
		* squeezed sliver. The tab seat never calls this.
		* @param viewportWidth - the frame's current width in px.
		* @param canShow - whether the frame can keep its minimum column width.
		*/
		function presentationFor(viewportWidth, canShow = true) {
			const fullscreen = viewportWidth < 1024 || !canShow;
			return {
				fullscreen,
				track: !fullscreen
			};
		}
		/**
		* Report the panel's composition to the frame. Re-opening is re-reported on
		* every change so a narrowed frame becomes a fullscreen cover and a widened one
		* returns to a track; nothing here closes the panel on its own.
		* @param layout - the layout service face.
		* @param shown - whether the panel is open.
		* @param presentation - the composition decided for the current frame.
		*/
		function reportPresentation(layout, shown, presentation) {
			if (!shown) {
				layout.closeRightbar();
				return;
			}
			layout.openRightbar(presentation.track, presentation.fullscreen);
		}
		/** The phases during which a meeting is in progress; a paused one is still open. */
		const ACTIVE_PHASES = new Set([
			"starting",
			"recording",
			"paused"
		]);
		/**
		* Whether capture is in progress. The panel offers itself while this holds; once
		* it stops, the panel stays exactly as the user left it.
		* @param view - the latest panel snapshot, or null before the first read.
		* @returns whether a recording is starting, running or paused.
		*/
		function phaseIsActive(view) {
			return view !== null && ACTIVE_PHASES.has(view.phase);
		}
		/**
		* The dot's state: green while audio is being captured, amber while the meeting
		* is being transcribed or ingested, nothing otherwise.
		* @param view - the panel's latest snapshot.
		* @returns which dot to paint.
		*/
		function panelIndicator(view) {
			if (view === null) return "off";
			if (view.phase === "recording") return "recording";
			if (view.phase === "paused") return "paused";
			return view.phase === "finalizing" || view.phase === "starting" ? "processing" : "off";
		}
		/**
		* Create the shown state one panel host owns.
		* @param open - how this seat makes the panel visible. The tab seat passes the
		* dock's `openTab`, because a tab is shown by the dock, not by a plugin flag;
		* without it a toggle would flip a boolean nothing on screen reads.
		*/
		function createPanelVisibility(open) {
			let shown = false;
			let recording = false;
			let status = "off";
			const listeners = /* @__PURE__ */ new Set();
			const publishStatus = (view) => {
				const next = panelIndicator(view);
				if (next === status) return;
				status = next;
				for (const listener of listeners) listener();
			};
			const publish = (next) => {
				if (shown === next) return;
				shown = next;
				for (const listener of listeners) listener();
			};
			const reveal = () => {
				if (open !== void 0) {
					open();
					return;
				}
				publish(true);
			};
			return {
				set: publish,
				toggle: () => shown ? publish(false) : reveal(),
				observe: (view) => {
					const active = phaseIsActive(view);
					const opened = active && !recording;
					recording = active;
					if (opened) reveal();
					publishStatus(view);
				},
				getSnapshot: () => shown,
				status: () => status,
				subscribe: (listener) => {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				}
			};
		}
		/**
		* Subscribe to the panel's shown state.
		* @param visibility - the host's shown state.
		* @returns whether the panel is open.
		*/
		function usePanelVisibility(visibility) {
			return (0, react.useSyncExternalStore)(visibility.subscribe, visibility.getSnapshot, visibility.getSnapshot);
		}
		/**
		* The chords the toggle binds by default. `primary+alt+R` does not collide with
		* DSH's `mod+B` sidebar toggle, and the alt clears the browser's reload keys.
		*/
		const TOGGLE_SHORTCUT_DEFAULTS = {
			"desktop:macos": {
				code: "KeyR",
				modifiers: ["primary", "alt"]
			},
			"desktop:windows": {
				code: "KeyR",
				modifiers: ["primary", "alt"]
			},
			"desktop:linux": {
				code: "KeyR",
				modifiers: ["primary", "alt"]
			},
			"web:macos": {
				code: "KeyR",
				modifiers: [
					"primary",
					"alt",
					"shift"
				]
			},
			"web:windows": {
				code: "KeyR",
				modifiers: [
					"primary",
					"alt",
					"shift"
				]
			}
		};
		/** The command id the toggle registers under. */
		const TOGGLE_SHORTCUT_ID = "dsh-asr.recording.toggle";
		/**
		* Build the toggle's command. The chord performs the same transition as the
		* header button, and it stays out of modal surfaces.
		* @param toggle - the transition the chord performs.
		* @param label - the command's visible label.
		*/
		function toggleShortcut(toggle, label) {
			return {
				id: TOGGLE_SHORTCUT_ID,
				label,
				aliases: ["recording", "toggle recording panel"],
				defaults: TOGGLE_SHORTCUT_DEFAULTS,
				regions: ["page"],
				resolve: ({ modal }) => modal === null ? {
					status: "handled",
					run: toggle
				} : { status: "pass" }
			};
		}
		/**
		* Report the panel's composition while the seat is mounted, and withdraw the
		* column when the seat goes away so the frame keeps no track for a panel that
		* no longer exists.
		* @param layout - the layout service face.
		* @param shown - whether the panel is open.
		* @param frame - the frame's current geometry report.
		*/
		function useReportedPresentation(layout, shown, frame) {
			const { fullscreen, track } = presentationFor(frame.viewportWidth, frame.canShow);
			(0, react.useEffect)(() => {
				reportPresentation(layout, shown, {
					fullscreen,
					track
				});
			});
			(0, react.useEffect)(() => () => layout.closeRightbar(), [layout]);
		}
		/**
		* Build the root occupant of DSH's `rightbar` slot. It always renders the panel,
		* so a collapsed column hides the panel instead of destroying it.
		* @param props - the host state, the frame report and the panel to render.
		*/
		function RecordingPanelSeat(props) {
			const shown = usePanelVisibility(props.visibility);
			useReportedPresentation(props.layout, shown, props.frame);
			const observe = (0, react.useCallback)((view) => props.visibility.observe(view), [props.visibility]);
			const { fullscreen } = presentationFor(props.frame.viewportWidth, props.frame.canShow);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: panel_host_module_default.seat,
				hidden: !shown,
				"data-recording-panel": shown ? "open" : "closed",
				"data-recording-panel-presentation": fullscreen ? "fullscreen" : "track",
				children: props.panel(observe)
			});
		}
		/** The icon-only way in and out of the panel. */
		function RecordingPanelToggle(props) {
			const shown = usePanelVisibility(props.visibility);
			const label = props.translate(shown ? "panel.collapse" : "panel.expand");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
				label,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					size: "sm",
					"aria-label": label,
					"aria-pressed": shown,
					"data-recording-toggle": shown ? "open" : "closed",
					onClick: () => props.visibility.toggle(),
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
						"aria-hidden": "true",
						className: panel_host_module_default.toggleIcon,
						viewBox: "0 0 20 20",
						fill: "none",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
							d: panelToggleIconPath,
							fill: "currentColor",
							fillRule: "evenodd",
							clipRule: "evenodd"
						})
					})
				})
			});
		}
		/** Copy for the header dot, keyed by what it is saying. */
		const INDICATOR_COPY = {
			recording: "panel.indicatorRecording",
			paused: "panel.indicatorPaused",
			processing: "panel.indicatorProcessing"
		};
		/**
		* The status dot beside the panel toggle in the conversation header.
		*
		* Green while audio is being captured, amber while the meeting is being
		* transcribed or ingested, and nothing at all when the plugin is idle, so a
		* quiet header stays quiet.
		* @param props - the shared shown state and the plugin's copy binding.
		*/
		function RecordingStatusDot(props) {
			const status = (0, react.useSyncExternalStore)(props.visibility.subscribe, () => props.visibility.status(), () => props.visibility.status());
			if (status === "off") return null;
			const label = props.translate(INDICATOR_COPY[status]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: panel_host_module_default.statusDot,
				"data-status": status,
				role: "status",
				"aria-label": label,
				title: label,
				"data-recording-status": status
			});
		}
		/**
		* The panel as a right-sidebar tab body.
		*
		* The tab's own record decides what is shown, so the plugin tracks no geometry:
		* the dock owns the track, the resize handle and the narrow/fullscreen rule. The
		* tab outlives a collapse (`tab.signal` aborts only when the record disappears),
		* and a recording never closes it — only the user or the dock does.
		* @param props - the injected tab hook, the shared shown state and the panel.
		*/
		function RecordingPanelTab({ panel, useTabInfo, visibility }) {
			const info = useTabInfo();
			const observe = (0, react.useCallback)((view) => visibility.observe(view), [visibility]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className: panel_host_module_default.seat,
				"data-recording-panel": "tab",
				"data-recording-panel-visible": info.tab.visible ? "true" : "false",
				"data-recording-panel-presentation": info.sidebar.fullscreen ? "fullscreen" : "track",
				hidden: !info.tab.visible,
				children: panel(observe)
			});
		}
		/**
		* Build the panel body for the column: the recording panel with the host's
		* snapshot sink added, so a start opens the panel while every visible item
		* stays the panel's own.
		* @param options - the host state and the panel's props.
		*/
		function recordingPanelBody(options) {
			return (onSnapshot) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingPanel, {
				...options.panelProps,
				onSnapshot
			});
		}
		//#endregion
		//#region src/client/panel-seat.tsx
		/** The fallback column slot, used only when the tab surface is unavailable. */
		const PANEL_SLOT = "rightbar";
		/**
		* Where the header toggle and its status dot live.
		*
		* `utilities` renders immediately left of `corner`, which holds DSH's own "show
		* session panel" control — so the plugin's control sits beside the one a user
		* reaches for when they want a panel. It is a list slot, never
		* `conversation.session.header.corner`: DSH declares that one `kind: "single"`
		* and seats its own control there at priority 0, so a second registration at
		* the same priority throws and aborts `apply`.
		*
		* The panel stays reachable from the right-sidebar dock and the keyboard
		* command, so nothing depends on this slot existing.
		*/
		const TOGGLE_SLOT = "conversation.session.header.utilities";
		const TOGGLE_SLOT_ID = "dsh-asr-recording-toggle";
		/**
		* Put the recording panel in DSH's right column and give it two ways in: an
		* icon-only conversation-header toggle and one keyboard command.
		*
		* The panel is a tab type of DSH's right sidebar, so the dock owns placement,
		* the resize handle and the narrow/fullscreen rule, and the plugin reports no
		* geometry at all. A host that withholds the sidebar service falls back to the
		* `rightbar` slot, where the plugin does report composition through
		* `ctx.layout` — the only code path that touches layout.
		* @param ctx - client root context.
		* @param options - what the panel renders with, and the shortcut service.
		* @returns which seat was used.
		*/
		function seatRecordingPanel(ctx, options) {
			const translate = (key) => options.translate(key);
			const faces = readSidebarFaces(ctx);
			const visibility = createPanelVisibility(hasTabSurface(faces) ? () => faces.controller?.openTab(RECORDING_TAB_KIND) : void 0);
			const panel = recordingPanelBody({ panelProps: {
				currentSessionId: () => currentSessionId(ctx),
				locale: ctx.locale,
				references: options.references,
				rpc: options.connection.rpc,
				...options.settings === void 0 ? {} : { settings: options.settings },
				translate
			} });
			const seatKind = hasTabSurface(faces) ? "tab" : "column";
			if (hasTabSurface(faces)) ctx.effect(() => registerRecordingTab(ctx, faces, {
				title: () => translate("panel.aria"),
				guideTitle: () => translate("panel.aria"),
				guideDescription: () => translate("panel.expand")
			}, (injected) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingPanelTab, {
				...injected,
				panel,
				visibility
			})), "dsh-asr: recording tab type");
			else seatFallbackColumn(ctx, faces, panel, visibility);
			ctx.slots.inject(TOGGLE_SLOT, () => ctx.slots.register({
				name: TOGGLE_SLOT,
				id: TOGGLE_SLOT_ID
			}, () => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingStatusDot, {
				translate,
				visibility
			}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingPanelToggle, {
				translate,
				visibility
			})] })));
			const shortcuts = options.shortcuts;
			if (shortcuts !== void 0) ctx.effect(() => shortcuts.register(toggleShortcut(() => visibility.toggle(), () => options.translate("panel.toggle"))), "dsh-asr: recording panel toggle shortcut");
			return seatKind;
		}
		/**
		* The documented fallback: claim the `rightbar` slot directly and report
		* composition to the frame. Reached only when the profile provides no
		* `sidebarRight`/`sidebarRightTabs`, which no shipped profile does.
		* @param ctx - client root context.
		* @param faces - the faces that were read, for the diagnostic.
		* @param panel - the panel body.
		* @param visibility - the shared shown state.
		*/
		function seatFallbackColumn(ctx, faces, panel, visibility) {
			const layout = ctx.layout;
			console.warn("dsh-asr: right sidebar unavailable, seating the recording panel in the right column", {
				tabs: faces.tabs !== void 0,
				controller: faces.controller !== void 0,
				kind: RECORDING_TAB_KIND
			});
			ctx.slots.inject(PANEL_SLOT, () => ctx.slots.register({ name: PANEL_SLOT }, (frame) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RecordingPanelSeat, {
				frame,
				layout,
				panel,
				visibility
			})));
			ctx.effect(() => () => layout.closeRightbar(), "dsh-asr: recording panel release");
		}
		//#endregion
		//#region src/client/index.tsx
		const inject = [
			"slots",
			"connection",
			"inputTriggers",
			"locale",
			"sessions",
			"uiWorkspace",
			"conversation",
			"configForms",
			"layout",
			"remote",
			"remote.settings"
		];
		function hasMeetingReference(ctx, sessionId, meetingId) {
			const session = ctx.sessions.scope(sessionId);
			if (session === void 0) return false;
			return ctx.conversation.input.for(session).state.getSnapshot().occurrences.some((occurrence) => {
				if (occurrence.source !== "meeting-reference") return false;
				try {
					return parseMeetingReference(occurrence.ref).meetingId === meetingId;
				} catch {
					return false;
				}
			});
		}
		function apply(ctx) {
			const connection = ctx.get("connection");
			const client = new RecordingRpcClient(connection.rpc);
			ctx.effect(() => ctx.locale.register(MEETING_REFERENCE_LOCALE_NAMESPACE, {
				zh,
				en
			}), "dsh-asr: meeting reference dictionaries");
			const translate = ctx.locale.bind(MEETING_REFERENCE_LOCALE_NAMESPACE);
			const references = new MeetingReferenceCoordinator({
				client,
				ctx,
				translate
			});
			ctx.effect(() => () => references.dispose(), "dsh-asr: meeting reference coordinator");
			const source = createMeetingReferenceSource({
				client,
				hasReference: (sessionId, meetingId) => hasMeetingReference(ctx, sessionId, meetingId),
				locale: () => ctx.locale.getLocale().active,
				translate
			});
			ctx.effect(() => ctx.inputTriggers.registerSource(source), "dsh-asr: meeting reference source");
			ctx.effect(() => ctx.locale.register(MODEL_SETTINGS_NAMESPACE, {
				zh: modelZh,
				en: modelEn
			}), "dsh-asr: model settings dictionaries");
			const settings = ctx.configForms.get("dsh-asr");
			ctx.slots.inject("plugins.bundle.config", () => {
				return ctx.slots.register({
					name: "plugins.bundle.config",
					key: "@huliux/dsh-asr-plugin",
					locale: MODEL_SETTINGS_NAMESPACE
				}, ({ t, view }) => view === "summary" ? t("summary") : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModelSettingsBundle, {
					source: settings,
					rpc: connection.rpc,
					t,
					remote: readOptionalService(ctx, "remote.settings")
				}));
			});
			seatRecordingPanel(ctx, {
				connection,
				references,
				...settings === void 0 ? {} : { settings },
				...(() => {
					const shortcuts = readOptionalService(ctx, "shortcuts");
					return shortcuts === void 0 ? {} : { shortcuts };
				})(),
				translate
			});
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	},
	meta: () => ({ stylesheets: { "dist/style.css": { text: () => ".ntoeCq_page{width:100%;min-width:0;max-width:640px;color:var(--dsw-alias-label-primary);font-family:var(--dsh-asr-font-family,var(--dsw-font-family));font-size:var(--dsh-asr-settings-font-size,13px);gap:12px;line-height:20px;display:grid}.ntoeCq_card{border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);min-width:0;padding:20px}.ntoeCq_heading,.ntoeCq_modelRow,.ntoeCq_modelTitle,.ntoeCq_runtimeRow,.ntoeCq_progressHeading,.ntoeCq_saveRow{align-items:center;gap:12px;display:flex}.ntoeCq_heading,.ntoeCq_modelRow,.ntoeCq_runtimeRow,.ntoeCq_progressHeading{justify-content:space-between}.ntoeCq_heading{align-items:flex-start;padding:4px 0 8px}.ntoeCq_heading>div,.ntoeCq_modelCopy{min-width:0}.ntoeCq_heading>button,.ntoeCq_modelRow>button{flex-shrink:0}.ntoeCq_title{margin:0 0 4px;font-size:1.16667em;font-weight:600;line-height:1.57143em}.ntoeCq_label{font-weight:500}.ntoeCq_description{color:var(--dsw-alias-label-secondary);margin:0;font-size:1em;line-height:1.5em}.ntoeCq_description[data-appearance-preview]{font-size:calc(14 * var(--dsh-asr-settings-font-size,13px) / 13);color:var(--dsw-alias-label-primary);line-height:1.5}.ntoeCq_modelBlock{padding:2px 0 18px}.ntoeCq_modelBlock+.ntoeCq_modelBlock{border-top:.5px solid var(--dsw-alias-border-l1);padding-top:18px}.ntoeCq_modelTitle{flex-wrap:wrap;gap:8px;margin-bottom:4px}.ntoeCq_runtimeRow{border-top:.5px solid var(--dsw-alias-border-l1);padding-top:12px}.ntoeCq_loading,.ntoeCq_notice,.ntoeCq_error{color:var(--dsw-alias-label-secondary);align-items:baseline;gap:8px;margin:12px 0 0;font-size:1em;line-height:1.5em;display:flex}.ntoeCq_loading>*,.ntoeCq_notice>*,.ntoeCq_error>*{flex-shrink:0;align-self:center}.ntoeCq_error{color:var(--dsw-alias-label-error)}.ntoeCq_instructions{gap:12px;min-width:0;padding-top:16px;display:grid}.ntoeCq_command{gap:6px;min-width:0;display:grid}.ntoeCq_diagnostics{overflow-wrap:anywhere;color:var(--dsw-alias-label-tertiary);margin:0;padding-left:18px;font-size:1em;line-height:1.5em}.ntoeCq_diagnostics:empty{display:none}.ntoeCq_diagnosticGroups{gap:14px;margin:16px 0;display:grid}.ntoeCq_diagnosticGroup+.ntoeCq_diagnosticGroup{border-top:.5px solid var(--dsw-alias-border-l1);padding-top:14px}.ntoeCq_helpHeading{width:fit-content;max-width:100%}.ntoeCq_connectionSummary{color:var(--dsw-alias-label-secondary);margin-left:12px;font-size:1em}.ntoeCq_downloadRouting{gap:8px;min-width:0;margin-top:16px;display:grid}.ntoeCq_downloadRouting label{margin-top:4px}.ntoeCq_downloadActions{flex-wrap:wrap;gap:8px;display:flex}.ntoeCq_saveRow{flex-wrap:wrap;margin-top:12px}.ntoeCq_downloadProgress{gap:8px;min-width:0;margin-top:12px;display:grid}.ntoeCq_progressHeading>span{align-items:center;gap:8px;display:flex}.ntoeCq_progressBytes{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:1em}.ntoeCq_downloadProgress progress{width:100%;height:4px;accent-color:var(--dsw-alias-label-primary)}@media (width<=600px){.ntoeCq_card{padding:16px}.ntoeCq_heading,.ntoeCq_modelRow{gap:8px}.ntoeCq_modelTitle{gap:4px}}@media (width<=980px){.ntoeCq_page{padding-bottom:180px}}.ntoeCq_proxyOptions{gap:8px;margin-top:4px;display:grid}.ntoeCq_proxyOptions a{width:fit-content}.ntoeCq_preparationSteps{color:var(--dsw-alias-label-secondary);gap:8px;margin:4px 0 0;padding:0;font-size:1em;list-style:none;display:grid}.ntoeCq_preparationSteps li{align-items:center;gap:8px;display:flex}.gky7Rq_panel{box-sizing:border-box;pointer-events:auto;border:0;border-left:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);width:100%;height:100%;min-height:0;color:var(--dsw-alias-label-primary);font-family:var(--dsh-asr-font-family,var(--dsw-font-family));font-size:var(--dsh-asr-font-size,12px);border-radius:0;flex-direction:column;line-height:1.5;display:flex}[data-recording-panel-presentation=fullscreen] .gky7Rq_panel,[data-recording-panel-presentation=fullscreen]>div{background:var(--dsw-alias-bg-base)}.gky7Rq_collapsedBody{flex-direction:column;flex:1;min-height:0;display:flex}.gky7Rq_collapsedBody[hidden]{display:none}.gky7Rq_header{box-sizing:border-box;flex-shrink:0;align-items:center;gap:4px;height:46px;padding:5px;display:flex}.gky7Rq_header>*{flex-shrink:0}.gky7Rq_header>.gky7Rq_spacer{flex:auto;min-width:0}.gky7Rq_panel button{border-radius:8px;padding:0}.gky7Rq_panel button:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-2px}.gky7Rq_control{flex-shrink:0;width:36px;min-width:24px;height:36px}.gky7Rq_split{flex-shrink:0;align-items:center;display:inline-flex;position:relative}.gky7Rq_splitMain{border-top-right-radius:0;border-bottom-right-radius:0;width:32px;min-width:22px}.gky7Rq_caret{width:16px;min-width:12px;height:36px;color:var(--dsw-alias-label-tertiary);border-top-left-radius:0;border-bottom-left-radius:0}.gky7Rq_caret:hover,.gky7Rq_caretOpen{color:var(--dsw-alias-label-primary)}.gky7Rq_caretIcon{display:block}.gky7Rq_menu{z-index:10;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-settings-card-fill);border-radius:10px;flex-direction:column;width:max-content;min-width:180px;max-width:320px;max-height:240px;padding:4px;display:flex;position:absolute;bottom:calc(100% + 6px);left:0;overflow:auto;box-shadow:0 6px 20px -4px #0000001f}.gky7Rq_menuItem{width:100%;color:var(--dsw-alias-label-primary);text-align:left;overflow-wrap:anywhere;background:0 0;border-radius:6px;align-items:center;gap:6px;padding:6px 8px;font-size:1em;line-height:1.5;display:flex}.gky7Rq_menuItem:hover{background:var(--dsw-alias-interactive-bg-hover)}.gky7Rq_menu[data-below=true]{top:calc(100% + 6px);bottom:auto}.gky7Rq_menuEmpty{color:var(--dsw-alias-label-tertiary);padding:6px 8px;font-size:1em;line-height:1.5;display:block}.gky7Rq_menuCheck{width:10px;color:var(--dsw-alias-label-primary);display:inline-block}.gky7Rq_mainControl{flex-shrink:0;gap:6px;width:60px;min-width:48px;height:36px}.gky7Rq_move{cursor:grab;touch-action:none;width:16px;min-width:12px;height:36px;color:var(--dsw-alias-label-tertiary);display:none}.gky7Rq_move:active{cursor:grabbing}.gky7Rq_toggle{width:28px;min-width:24px;height:36px;color:var(--dsw-alias-label-secondary)}.gky7Rq_spacer{flex:1;min-width:0}.gky7Rq_icon{background:currentColor;flex-shrink:0;width:20px;height:20px;display:block;mask-position:50%;mask-size:contain;mask-repeat:no-repeat}.gky7Rq_play,.gky7Rq_actionIcon{width:24px;height:24px}.gky7Rq_grip{width:5.4px;height:8.4px}.gky7Rq_expand,.gky7Rq_collapse,.gky7Rq_resize .gky7Rq_icon{width:18px;height:18px}.gky7Rq_check{width:16px;height:16px;color:var(--dsw-alias-state-success-primary)}.gky7Rq_off{color:var(--dsw-alias-label-tertiary)}.gky7Rq_warning{color:var(--dsw-alias-state-warn-label)}.gky7Rq_error,.gky7Rq_errorControl{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere}.gky7Rq_errorControl{width:28px;min-width:28px}.gky7Rq_error.gky7Rq_noSignal,.gky7Rq_errorControl.gky7Rq_noSignal{color:var(--dsw-alias-state-warn-label)}.gky7Rq_body{border-top:1px solid var(--dsw-alias-border-l2);flex-direction:column;flex:1;min-height:0;display:flex;overflow:auto}.gky7Rq_status{flex-shrink:0;justify-content:space-between;align-items:center;gap:8px;padding:16px;display:flex}.gky7Rq_phase{align-items:center;gap:8px;font-weight:500;display:inline-flex}.gky7Rq_tracks{flex-wrap:wrap;flex-shrink:0;gap:8px;padding:0 16px;display:flex}.gky7Rq_chip{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);border-radius:8px;align-items:center;padding:4px 8px;font-size:.916667em;line-height:1.54545em;display:inline-flex}.gky7Rq_chip.gky7Rq_warning{color:var(--dsw-alias-state-warn-label)}.gky7Rq_body>.gky7Rq_error{margin:8px 16px 0}.gky7Rq_recognizer{align-items:center;gap:4px;min-width:0;display:inline-flex}.gky7Rq_recognizerLabel{color:var(--dsw-alias-label-secondary);white-space:nowrap;font-size:.916667em;line-height:1.54545em}.gky7Rq_recognizerSelect{border:1px solid var(--dsw-alias-interactive-border);height:22px;color:var(--dsw-alias-label-secondary);background:0 0;border-radius:6px;padding:0 4px;font-family:inherit;font-size:.916667em}.gky7Rq_recognizerSelect:disabled{opacity:.5}.gky7Rq_hint,.gky7Rq_segmentMeta{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:.916667em;line-height:1.54545em}.gky7Rq_hint.gky7Rq_warning{color:var(--dsw-alias-state-warn-label)}.gky7Rq_preview{flex-direction:column;flex:1;min-height:80px;padding:16px;display:flex}.gky7Rq_previewHeading{justify-content:space-between;align-items:center;gap:8px;margin-bottom:16px;display:flex}.gky7Rq_previewTitle{font-weight:500}.gky7Rq_segments{overscroll-behavior:contain;flex:1;min-height:0;overflow:auto}.gky7Rq_segment{color:var(--dsw-alias-label-secondary);gap:4px;margin-bottom:12px;display:grid}.gky7Rq_segment:last-child{color:var(--dsw-alias-label-primary);margin-bottom:0}.gky7Rq_text{overflow-wrap:anywhere;white-space:pre-wrap;user-select:text;font-size:1.16667em;line-height:1.64286em}.gky7Rq_footer{border-top:1px solid var(--dsw-alias-border-l2);flex-shrink:0;align-items:center;gap:4px;padding:10px 8px 10px 12px;display:flex}.gky7Rq_footer>.gky7Rq_hint{overflow-wrap:anywhere;flex:1;min-width:0}.gky7Rq_utility{width:24px;min-width:24px;height:24px;color:var(--dsw-alias-label-tertiary)}.gky7Rq_resize{cursor:nwse-resize;touch-action:none;width:24px;min-width:24px;height:24px;color:var(--dsw-alias-label-tertiary)}.gky7Rq_wave{flex-shrink:0}.gky7Rq_wave path{transform-box:fill-box;transform-origin:50%}.gky7Rq_wave[data-recording-wave=moving] path{animation:.9s ease-in-out infinite gky7Rq_recordingWave}.gky7Rq_wave path:nth-child(2){animation-delay:-.45s}.gky7Rq_wave path:nth-child(3){animation-delay:-.225s}.gky7Rq_wave path:nth-child(4){animation-delay:-.675s}.gky7Rq_wave[data-recording-wave=still]{color:var(--dsw-alias-label-tertiary)}.gky7Rq_spinner{box-sizing:border-box;border:2px solid var(--dsw-alias-border-l3);border-top-color:var(--dsw-alias-label-primary);border-radius:50%;width:18px;height:18px;animation:1s linear infinite gky7Rq_recordingSpin}@keyframes gky7Rq_recordingWave{0%,to{transform:scaleY(.35)}50%{transform:scaleY(1)}}@keyframes gky7Rq_recordingSpin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.gky7Rq_wave[data-recording-wave=moving] path,.gky7Rq_spinner{animation:none}}.gky7Rq_error{white-space:pre-line}.gky7Rq_attribution{border-top:1px solid var(--dsw-alias-border-l2);flex-shrink:0;padding:12px 16px}.gky7Rq_attribution p{margin:8px 0 0}.gky7Rq_attributionSummary{color:var(--dsw-alias-label-primary);font-weight:500}.gky7Rq_attributionSummary:focus-visible,.gky7Rq_attributionInput:focus-visible{outline:2px solid var(--dsw-alias-interactive-border);outline-offset:1px;border-radius:4px}.gky7Rq_attributionFields{flex-direction:column;gap:8px;margin-top:8px;display:flex}.gky7Rq_attributionField{grid-template-columns:minmax(64px,.4fr) 1fr;align-items:center;gap:8px;display:grid}.gky7Rq_attributionLabel{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}.gky7Rq_attributionInput{border:1px solid var(--dsw-alias-interactive-border);min-width:0;height:24px;color:var(--dsw-alias-label-primary);font:inherit;background:0 0;border-radius:6px;padding:0 6px}.gky7Rq_attributionError{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere;margin:6px 16px 0;font-size:.916667em;line-height:1.54545em}.gky7Rq_section{flex-direction:column;flex-shrink:0;gap:6px;padding:8px 16px 0;display:flex}.gky7Rq_sectionHeading{color:var(--dsw-alias-label-secondary);text-transform:uppercase;letter-spacing:.04em;align-items:center;gap:8px;font-size:.916667em;font-weight:600;line-height:1.54545em;display:flex}.gky7Rq_sectionHeading>span:first-child{flex:1;min-width:0}.gky7Rq_sectionHeading>.gky7Rq_chip{text-transform:none;letter-spacing:0;font-weight:400}.gky7Rq_meetingList{flex-direction:column;gap:2px;max-height:232px;display:flex;overflow-y:auto}.gky7Rq_meetingRow{border-radius:8px;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:0 4px;display:grid}.gky7Rq_meetingSelect{color:inherit;font:inherit;text-align:left;cursor:pointer;background:0 0;border:0;border-radius:8px;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:0 8px;padding:6px 8px;display:grid}.gky7Rq_meetingSelect:focus-visible{outline:2px solid var(--dsw-alias-interactive-border);outline-offset:-2px}.gky7Rq_meetingDelete{opacity:.55;flex-shrink:0;margin-right:4px}.gky7Rq_meetingRow:hover .gky7Rq_meetingDelete,.gky7Rq_meetingDelete:focus-visible{opacity:1}.gky7Rq_meetingRow:hover{background:var(--dsw-alias-interactive-bg-hover)}.gky7Rq_meetingRow[data-selected=true]{background:var(--dsw-alias-interactive-bg-selected)}.gky7Rq_meetingRow:focus-visible{outline:2px solid var(--dsw-alias-border-outline);outline-offset:-2px}.gky7Rq_meetingTitle{text-overflow:ellipsis;white-space:nowrap;grid-column:1;min-width:0;font-size:1em;line-height:1.5;overflow:hidden}.gky7Rq_meetingFacts{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;grid-column:1;gap:8px;font-size:.916667em;line-height:1.54545em;display:flex}.gky7Rq_meetingState{color:var(--dsw-alias-label-secondary);white-space:nowrap;grid-area:1/2/span 2;align-self:center;align-items:center;gap:4px;font-size:.916667em;line-height:1.54545em;display:inline-flex}.gky7Rq_meetingState[data-tone=ongoing]{color:var(--dsw-alias-state-info-label,var(--dsw-alias-label-secondary))}.gky7Rq_meetingState[data-tone=error]{color:var(--dsw-alias-state-error-primary)}.gky7Rq_meetingState[data-tone=done]{color:var(--dsw-alias-state-success-label,var(--dsw-alias-label-secondary))}.gky7Rq_audioActions{align-items:center;gap:4px;display:flex}.gky7Rq_ingestControl{width:28px;min-width:28px}.bs_jCG_toggleIcon{flex-shrink:0;width:18px;height:18px;display:block}.bs_jCG_toggleButton[data-recording-toggle=open]{background:var(--dsw-alias-interactive-bg-hover)}.bs_jCG_seat{flex-direction:column;height:100%;min-height:0;display:flex;overflow:hidden}.bs_jCG_seat[hidden]{display:none}.bs_jCG_seat>*{flex:auto;min-height:0}.bs_jCG_statusDot{background:var(--dsw-alias-label-tertiary);border-radius:50%;flex-shrink:0;width:8px;height:8px;display:inline-block}.bs_jCG_statusDot[data-status=recording]{background:var(--dsw-static-green-7,#2fa84f)}.bs_jCG_statusDot[data-status=paused],.bs_jCG_statusDot[data-status=processing]{background:var(--dsw-static-yellow-7,#d5a021)}\n" } } })
});

//# sourceMappingURL=client.js.map