import { ModelDownloadController } from "./assets/model-download-controller.js";
import { readModelSettings } from "./assets/model-settings.js";
import { chmod, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dshHomePath, expandHomePath } from "@deepseek-ai/dsh-home-paths";
import z from "@deepseek-ai/schemastery";
import { MeetingApplication, } from "./application/meeting-application.js";
import { createStoredMeetingPanel } from "./application/stored-meeting-panel.js";
import { createStoredMeetingSync } from "./application/stored-meeting-sync.js";
import { resolveConfiguredRuntimeAssets, resolveRuntimeAssets } from "./assets/runtime-assets.js";
import { resolveAppleRuntimeAssets } from "./assets/runtime-mode.js";
import { RuntimeAssetsError } from "./assets/runtime-assets-error.js";
import { fingerprintAssetManifest } from "./assets/verify-assets.js";
import { createDshRecordingHelperSignatureInspector } from "./assets/recording-helper-signature.js";
import { effectiveConfig, readVolatile, refreshSettingsOnActivation, registerConfigUpdates } from "./host/cordis-config.js";
import { createProductRecordingFactories } from "./recording/product-factories.js";
import { RecordingModelWorker } from "./recording/model-worker.js";
import { registerRecordingHostRpc } from "./recording/host-rpc.js";
import { createMacDirectoryPicker } from "./transcripts/directory-picker.js";
import { createMacFilePicker } from "./transcripts/file-picker.js";
import { createMacSaveFilePicker } from "./transcripts/save-file-picker.js";
import { createTranscriptExportControl } from "./transcripts/transcript-export-control.js";
import { installOkfHost } from "./host/okf-host.js";
import { recordingHttpConnection } from "./recording/http-connection.js";
import { acquireDataRootLease } from "./storage/data-root-lease.js";
import { openMeetingDatabase } from "./storage/database.js";
import { openManagedAudioStore } from "./storage/managed-audio-store.js";
import { openMeetingRepository, } from "./storage/meeting-repository.js";
import { registerMeetingTools } from "./tools/meeting-tools.js";
import { createDshWorkerSpawner } from "./worker/dsh-spawner.js";
import { createPackagedWorkerLaunch } from "./worker/launch.js";
import { isQualifiedAppleSpeechLocale } from "./apple-speech/qualified-locales.js";
import { createAppleSpeechRuntimeProbe } from "./apple-speech/runtime-descriptor.js";
import { AppleSpeechLocaleService } from "./apple-speech/locale-service.js";
import { WORKER_READY_TIMEOUT_MS, WORKER_TERMINATION_GRACE_MS, WORKER_RUN_STALL_TIMEOUT_MS, WORKER_TERMINATION_TIMEOUT_MS, } from "./worker/timeouts.js";
import { WorkerClient } from "./worker/worker-client.js";
export const name = "dsh-asr";
// Cordis only lets a plugin read a service it injected. OKF ingestion
// creates a child agent through `context.agents` and must pass the profile's
// selected provider/model from `agentDefaultModel`: without the model service
// the child ends immediately with "has no provider/model", and without the
// agent registry it cannot start at all.
export const inject = ["tools", "jobs", "subprocess", "agents", "agentDefaultModel"];
const DEFAULT_DATA_DIRECTORY = dshHomePath("dsh-asr-plugin");
/**
 * Bundle root inside the plugin data directory. The bundle is a normal OKF
 * directory that survives plugin updates; pointing `okf_directory` elsewhere
 * still works, and clearing it is the way to switch ingestion off.
 */
const DEFAULT_OKF_DIRECTORY = join(DEFAULT_DATA_DIRECTORY, "okf");
/**
 * Characters a font family may not contain. These would end the CSS declaration
 * it is interpolated into or open a new rule, so they are refused at parse time.
 * The guard is duplicated in src/client/appearance.ts, because the client
 * bundle cannot import host code; tests assert both reject the same set.
 */
const FONT_FAMILY_SAFE = /^[^;&{}<>"'|\u005C]*$/u;
/** A font family the panel may use. */
const FontFamily = z.string().default("").max(120)
    .description("Font family for the plugin's own text; empty keeps DSH's typography")
    .pattern(FONT_FAMILY_SAFE);
const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const MANIFEST_PATH = fileURLToPath(new URL("./assets/manifest.json", import.meta.url));
export const Config = z.object({
    asr_engine: z.union(["paraformer", "parakeet", "apple"]).default("paraformer").volatile()
        .description("Recognizer family; Paraformer covers Chinese, Parakeet covers 25 European languages, Apple Speech uses on-device Apple recognition"),
    apple_speech_locale: z.string().default("").volatile()
        .description("Apple Speech locale id (for example en_US or zh_CN); empty until selected"),
    punctuation_enabled: z.boolean().volatile().description("Legacy setting; punctuation is now selected from installed models"),
    hf_download_route: z.union(["default", "direct", "proxy"]).default("default").volatile()
        .description("Legacy route; downloads automatically select pinned sources"),
    hf_proxy_url: z.string().default("").volatile(),
    hf_proxy_kind: z.union(["mirror", "http"]).volatile(),
    data_dir: z.string().default(DEFAULT_DATA_DIRECTORY),
    okf_directory: z.string().default(DEFAULT_OKF_DIRECTORY).volatile()
        .description("Open knowledge base bundle; defaults inside the plugin data directory"),
    okf_ingest: z.boolean().default(true).volatile()
        .description("Summarise each committed transcript into the Open knowledge base automatically"),
    mic_device_uid: z.string().default("").volatile()
        .description("Microphone device UID; empty follows the macOS default input"),
    ui_font_family: FontFamily.volatile()
        .description("Font family for the recording panel and the plugin settings page"),
    // Volatile like every setting the panel can change at run time: only volatile
    // fields are editable from the settings page, and this one has no reason to
    // wait for a restart.
    ui_font_scale: z.number().min(0.75).max(1.75).step(0.05).default(1).volatile()
        .description("Text size multiplier for the recording panel and the plugin settings page"),
    system_device_uid: z.string().default("").volatile()
        .description("System-audio device UID; empty follows the macOS default output"),
});
function configuredDirectory(field, value, fallback) {
    const selected = value ?? fallback;
    if (selected.trim().length === 0)
        throw new Error(`dsh-asr: ${field} must not be empty`);
    return resolve(expandHomePath(selected));
}
function resolveRuntimePaths(config) {
    const dataRoot = configuredDirectory("data_dir", config.data_dir, DEFAULT_DATA_DIRECTORY);
    const databaseDirectory = join(dataRoot, "db");
    return {
        dataRoot,
        databasePath: join(databaseDirectory, "meetings.sqlite3"),
        managedAudioDirectory: join(dataRoot, "meetings"),
    };
}
async function prepareDatabaseDirectory(dataRoot) {
    const databaseDirectory = join(dataRoot, "db");
    await mkdir(databaseDirectory, { recursive: true, mode: 0o700 });
    await chmod(databaseDirectory, 0o700);
}
async function disposeHost(lifetime) {
    try {
        await lifetime.downloads?.dispose();
        await lifetime.okf?.dispose();
        if (lifetime.application === undefined)
            lifetime.repository?.close();
        else
            await lifetime.application.shutdown();
    }
    finally {
        try {
            await lifetime.models?.dispose();
        }
        finally {
            try {
                lifetime.storedDatabase?.close();
            }
            finally {
                await lifetime.lease[Symbol.asyncDispose]();
            }
        }
    }
}
function logReconciliation(context, result) {
    if (result.orphanedRuns > 0 || result.completedDeletions > 0) {
        context.logger("dsh-asr").info(`startup reconciled orphaned=${result.orphanedRuns} deleted=${result.completedDeletions}`);
    }
    if (result.failedDeletionIds.length > 0) {
        context.logger("dsh-asr").warn(`startup left ${result.failedDeletionIds.length} deletion(s) for retry`);
    }
    if (result.recoveredRecordingIds.length > 0) {
        context.logger("dsh-asr").info(`startup recovered ${result.recoveredRecordingIds.length} recording source(s)`);
    }
    if (result.failedRecordingRecoveryIds.length > 0) {
        context.logger("dsh-asr").warn(`startup left ${result.failedRecordingRecoveryIds.length} recording source(s) for retry`);
    }
}
function createWorkerRunner(context, kind, fingerprint, paths, runtimeAssets, models) {
    const spawner = createDshWorkerSpawner(context.subprocess);
    return {
        async run(run, options) {
            await models?.releaseIdle();
            const assets = await runtimeAssets();
            const worker = new WorkerClient({
                kind,
                expectedFingerprint: fingerprint,
                spawner,
                launch: createPackagedWorkerLaunch({
                    kind,
                    ...(assets.processing === undefined ? {} : { processing: assets.processing }),
                    modelRoot: assets.modelRoot,
                    packagedNativeRoot: assets.packagedNativeRoot,
                    manifestPath: assets.manifestPath,
                    managedAudioDirectory: paths.managedAudioDirectory,
                    graceMs: WORKER_TERMINATION_GRACE_MS,
                }),
                readyTimeoutMs: WORKER_READY_TIMEOUT_MS,
                runStallTimeoutMs: WORKER_RUN_STALL_TIMEOUT_MS,
                terminationTimeoutMs: WORKER_TERMINATION_TIMEOUT_MS,
            });
            return worker.run(run, options);
        },
    };
}
function runtimeAssetsResolver(dataRoot) {
    let pending;
    return () => {
        pending ??= resolveRuntimeAssets({ dataRoot, packageRoot: PACKAGE_ROOT }).catch((error) => {
            pending = undefined;
            throw error;
        });
        return pending;
    };
}
function selectedEngine(context) {
    return readVolatile(effectiveConfig(context).asr_engine) ?? "paraformer";
}
function selectedAppleSpeechLocale(context) {
    return readVolatile(effectiveConfig(context).apple_speech_locale) ?? "";
}
function createRuntimePreparer(context, paths, models, appleSpeechProbe) {
    return async (signal, purpose = "batch") => {
        const engine = selectedEngine(context);
        let assets;
        if (engine === "apple") {
            const locale = selectedAppleSpeechLocale(context);
            if (!isQualifiedAppleSpeechLocale(locale)) {
                throw new RuntimeAssetsError("MODEL_NOT_READY", "Apple Speech locale is not selected or not qualified");
            }
            const runtime = await appleSpeechProbe.probe(signal === undefined ? {} : { signal });
            if (!runtime.available) {
                throw new RuntimeAssetsError("MODEL_NOT_READY", `Apple Speech runtime is unavailable${runtime.reason === undefined ? "" : `: ${runtime.reason}`}`);
            }
            if (!runtime.installed.includes(locale)) {
                throw new RuntimeAssetsError("MODEL_NOT_READY", "Apple Speech locale is not installed");
            }
            assets = await resolveAppleRuntimeAssets({
                dataRoot: paths.dataRoot, packageRoot: PACKAGE_ROOT, mode: "enhanced", locale, runtime,
            });
        }
        else {
            assets = await resolveConfiguredRuntimeAssets({
                dataRoot: paths.dataRoot, packageRoot: PACKAGE_ROOT, engine,
                ...(signal === undefined ? {} : { signal }),
            });
        }
        const runtimeAssets = async () => assets;
        const fingerprint = assets.engineFingerprint;
        if (purpose === "recording")
            await models.prepare(assets, signal);
        else
            await models.releaseIdle();
        return {
            asr: createWorkerRunner(context, "asr", fingerprint, paths, runtimeAssets, models),
            diarization: createWorkerRunner(context, "diarization", fingerprint, paths, runtimeAssets, models),
            engineFingerprint: fingerprint, processingIdentity: assets.processing.identity,
            recordingWorker: models.factory(assets),
        };
    };
}
export async function apply(context, config) {
    refreshSettingsOnActivation(context);
    const paths = resolveRuntimePaths(config);
    const appleSpeechProbe = createAppleSpeechRuntimeProbe({
        subprocess: context.subprocess,
        packageRoot: PACKAGE_ROOT,
    });
    const appleSpeechLocales = new AppleSpeechLocaleService({
        subprocess: context.subprocess,
        packageRoot: PACKAGE_ROOT,
        probe: appleSpeechProbe,
    });
    const lifetime = {
        downloads: undefined,
        okf: undefined,
        storedDatabase: undefined,
        models: undefined,
        application: undefined,
        lease: await acquireDataRootLease(paths.dataRoot),
        repository: undefined,
    };
    try {
        await prepareDatabaseDirectory(paths.dataRoot);
        const fingerprint = await fingerprintAssetManifest(MANIFEST_PATH);
        const runtimeAssets = runtimeAssetsResolver(paths.dataRoot);
        const audioStore = await openManagedAudioStore({
            dataRoot: paths.dataRoot,
            subprocess: context.subprocess,
        });
        const stored = openMeetingRepository(paths.databasePath);
        lifetime.repository = stored;
        const okfSettings = () => {
            const current = effectiveConfig(context);
            // A profile that never set a value keeps the schema default; an explicitly
            // blank value stays blank, which switches ingestion off on purpose.
            return {
                directory: (readVolatile(current.okf_directory) ?? DEFAULT_OKF_DIRECTORY).trim(),
                ingest: readVolatile(current.okf_ingest) ?? true,
            };
        };
        const okf = installOkfHost(context, {
            databasePath: paths.databasePath,
            repository: stored,
            settings: okfSettings,
            meeting: (meetingId) => {
                const meeting = stored.getMeeting(meetingId);
                if (meeting === null || meeting === undefined)
                    return null;
                return { meetingId: meeting.meetingId, title: meeting.title };
            },
        });
        lifetime.okf = okf;
        // Both import and retranscription commit through this repository, so the
        // application receives the hooked one and drafts never trigger ingestion.
        const repository = okf.repository;
        const recording = createProductRecordingFactories({
            expectedFingerprint: fingerprint,
            inspectHelperSignature: createDshRecordingHelperSignatureInspector(context.subprocess),
            packageRoot: PACKAGE_ROOT,
            runtimeAssets,
            subprocess: context.subprocess,
            devices: () => {
                const current = effectiveConfig(context);
                return {
                    mic: readVolatile(current.mic_device_uid) ?? "",
                    system: readVolatile(current.system_device_uid) ?? "",
                };
            },
        });
        const models = new RecordingModelWorker({ spawner: createDshWorkerSpawner(context.subprocess),
            meetingsRoot: paths.managedAudioDirectory, workRoot: join(paths.dataRoot, "work") });
        lifetime.models = models;
        const application = new MeetingApplication({
            prepareRuntime: createRuntimePreparer(context, paths, models, appleSpeechProbe),
            asr: createWorkerRunner(context, "asr", fingerprint, paths, runtimeAssets),
            audioStore,
            dataRoot: paths.dataRoot,
            diarization: createWorkerRunner(context, "diarization", fingerprint, paths, runtimeAssets),
            engineFingerprint: fingerprint,
            jobs: context.jobs,
            recording,
            repository,
        });
        lifetime.application = application;
        registerConfigUpdates(context, next => resolveRuntimePaths(next).dataRoot !== paths.dataRoot);
        context.effect(() => () => disposeHost(lifetime), "dsh-asr: application lifecycle");
        const reconciliation = await application.reconcileStartup();
        logReconciliation(context, reconciliation);
        registerMeetingTools(context, application, {
            okfIngestionFor: (meetingId) => {
                const record = okf.service.state(meetingId);
                if (record === undefined)
                    return null;
                return {
                    state: record.state,
                    transcriptVersion: record.transcriptVersion,
                    attempt: record.attempt,
                    finishedAt: record.finishedAtMs === undefined ? null : new Date(record.finishedAtMs).toISOString(),
                    errorCode: record.errorCode ?? null,
                };
            },
        });
        const downloads = new ModelDownloadController({ dataRoot: paths.dataRoot, packageRoot: PACKAGE_ROOT,
            jobs: context.jobs, transport: context.subprocess, settings: () => {
                const current = effectiveConfig(context);
                const proxyUrl = readVolatile(current.hf_proxy_url) ?? "";
                return { route: readVolatile(current.hf_download_route) ?? "default",
                    proxyUrl,
                    proxyKind: readVolatile(current.hf_proxy_kind) ??
                        (proxyUrl.trim() ? "http" : "mirror") };
            } });
        lifetime.downloads = downloads;
        const directoryPicker = createMacDirectoryPicker({ subprocess: context.subprocess });
        const transcripts = createTranscriptExportControl({
            meeting: application,
            picker: createMacSaveFilePicker({ subprocess: context.subprocess }),
            pickerPrompt: () => "Save the transcript",
            defaultDirectory: () => join(homedir(), "Documents"),
        });
        const chooseOkfDirectory = (signal) => directoryPicker.choose({
            prompt: "Choose a folder for the Open knowledge base",
            ...(signal === undefined ? {} : { signal }),
        });
        // The panel's import action picks one audio file in the native dialog; the
        // path never crosses RPC, only the ids of the run it started.
        // The dialog opens where the user last chose audio, so a second import does
        // not walk back to `/` every time.
        const pickAudioFile = createMacFilePicker({ subprocess: context.subprocess });
        let lastImportedDirectory = paths.dataRoot;
        const chooseAudioFile = (signal) => pickAudioFile({
            defaultDirectory: lastImportedDirectory,
            ...(signal === undefined ? {} : { signal }),
        }).then((path) => {
            if (path !== null)
                lastImportedDirectory = dirname(path);
            return path;
        });
        // The stored-meeting panel reads the same live handles the RPC layer uses, so
        // a row never reports audio or a run that the application disagrees with.
        // Audio presence is measured from the managed store on every call: the
        // database records only that a meeting lost its audio, never a path.
        const storedDatabase = openMeetingDatabase(paths.databasePath);
        lifetime.storedDatabase = storedDatabase;
        const storedMeetings = createStoredMeetingPanel({
            database: () => storedDatabase,
            audio: (meetingId, options) => application.storedMeetingAudio(meetingId, options.active),
            activeJobIdFor: meeting => application.activeJobIdFor(meeting),
        });
        const storedMeetingSync = createStoredMeetingSync({
            database: () => storedDatabase,
            bundle: () => {
                const directory = okfSettings().directory;
                return { directory: directory === "" ? null : directory, hasArtifact: async () => true };
            },
        });
        // The target host authorizes recording RPC and its event upgrade. The
        // plugin only registers its routes once the shared connection and
        // WebServer are active; waiting for both keeps activation order free and
        // withdraws route ownership when either service or the plugin unloads.
        context.inject(["connection", "webServer"], (webContext) => {
            const connection = recordingHttpConnection(webContext.get("webServer"));
            webContext.jobs.attachController("dsh-asr-recording-web");
            const removeRpc = registerRecordingHostRpc(connection, application, signal => readModelSettings({ dataRoot: paths.dataRoot, packageRoot: PACKAGE_ROOT, engine: selectedEngine(context), signal,
                appleSpeechProbe, appleSpeechLocale: selectedAppleSpeechLocale(context) }), downloads, recording.permissions, signal => application.prepareRecording(signal), transcripts, recording.devices, chooseOkfDirectory, lifetime.okf?.speakerNames, {
                panel: storedMeetings,
                sync: storedMeetingSync,
                // Rows, transcript and audio: the same deletion meeting_delete performs.
                // The OKF bundle is a derived derivative and is deliberately untouched.
                remove: {
                    remove: async (input) => {
                        // getMeetingRecord throws MEETING_NOT_FOUND, which the RPC reports.
                        const meeting = application.getMeetingRecord(input.meeting_id);
                        const outcome = await application.deleteMeeting({
                            meetingId: input.meeting_id,
                            expectedVersion: meeting.transcriptVersion,
                        });
                        return { freed_bytes: outcome.freedBytes, meeting_id: outcome.meetingId };
                    },
                },
            }, chooseAudioFile, appleSpeechLocales);
            webContext.effect(() => removeRpc, "dsh-asr: recording client RPC");
        });
    }
    catch (error) {
        await disposeHost(lifetime);
        throw error;
    }
}
//# sourceMappingURL=index.js.map