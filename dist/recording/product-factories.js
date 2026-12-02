import { dirname } from "node:path";
import { packagedRecordingHelperLayout, verifyRecordingHelperAssets, } from "../assets/runtime-assets.js";
import { createDshWorkerSpawner } from "../worker/dsh-spawner.js";
import { WORKER_READY_TIMEOUT_MS, WORKER_TERMINATION_GRACE_MS, WORKER_TERMINATION_TIMEOUT_MS, } from "../worker/timeouts.js";
import { RecordingHelperClient } from "./helper-client.js";
import { createAudioDeviceService } from "./audio-devices.js";
import { createPackagedRecordingWorkerLaunch } from "./launch.js";
import { RecordingWorkerClient } from "./worker-client.js";
import { RecordingPermissionsService } from "./permissions.js";
const HELPER_READY_TIMEOUT_MS = 125_000;
const HELPER_COMMAND_TIMEOUT_MS = 30_000;
// The finalize leg is bounded by silence: the client re-arms this window on
// every Worker revision or warning, so a long finalize that keeps reporting
// progress is never cut short.
const RECORDING_FINALIZE_STALL_TIMEOUT_MS = 30_000;
function createHelperFactory(options) {
    let pending;
    const resolveClient = () => {
        pending ??= (async () => {
            const layout = packagedRecordingHelperLayout(options.packageRoot);
            const verified = await verifyRecordingHelperAssets({
                ...layout,
                inspectSignature: options.inspectHelperSignature,
            });
            return new RecordingHelperClient({
                appRoot: verified.appRoot,
                commandTimeoutMs: HELPER_COMMAND_TIMEOUT_MS,
                hostProcessId: process.pid,
                readyTimeoutMs: HELPER_READY_TIMEOUT_MS,
                subprocess: options.subprocess,
                terminationTimeoutMs: WORKER_TERMINATION_TIMEOUT_MS,
                ...(options.devices === undefined ? {} : { devices: options.devices }),
            });
        })().catch((error) => {
            pending = undefined;
            throw error;
        });
        return pending;
    };
    return {
        async start(input) {
            return (await resolveClient()).start(input);
        },
    };
}
function roots(layout) {
    return {
        meetingsRoot: dirname(layout.meetingDirectory),
        workRoot: dirname(dirname(layout.workRecordingDirectory)),
    };
}
function createWorkerFactory(options) {
    const spawner = createDshWorkerSpawner(options.subprocess);
    return {
        async start(input) {
            const assets = await options.runtimeAssets();
            const recordingRoots = roots(input.layout);
            const client = new RecordingWorkerClient({
                expectedFingerprint: options.expectedFingerprint,
                spawner,
                launch: createPackagedRecordingWorkerLaunch({
                    ...(assets.processing === undefined ? {} : { processing: assets.processing }),
                    modelRoot: assets.modelRoot,
                    packagedNativeRoot: assets.packagedNativeRoot,
                    manifestPath: assets.manifestPath,
                    ...recordingRoots,
                    meetingId: input.meetingId,
                    runId: input.runId,
                    expectedFingerprint: options.expectedFingerprint,
                    graceMs: WORKER_TERMINATION_GRACE_MS,
                }),
                readyTimeoutMs: WORKER_READY_TIMEOUT_MS,
                finalizeStallTimeoutMs: RECORDING_FINALIZE_STALL_TIMEOUT_MS,
                terminationTimeoutMs: WORKER_TERMINATION_TIMEOUT_MS,
            });
            return client.start({
                signal: input.signal,
                ...(input.onRevision === undefined ? {} : { onRevision: input.onRevision }),
                onWarning: input.onWarning,
                ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
            });
        },
    };
}
export function createProductRecordingFactories(options) {
    const resolveApp = async () => (await verifyRecordingHelperAssets({
        ...packagedRecordingHelperLayout(options.packageRoot), inspectSignature: options.inspectHelperSignature,
    })).appRoot;
    const permissions = new RecordingPermissionsService({ subprocess: options.subprocess, resolveApp });
    return {
        helper: createHelperFactory(options),
        worker: createWorkerFactory(options),
        permissions,
        devices: createAudioDeviceService({ resolveApp, subprocess: options.subprocess }),
        checkPermissions: signal => permissions.require(signal),
    };
}
//# sourceMappingURL=product-factories.js.map