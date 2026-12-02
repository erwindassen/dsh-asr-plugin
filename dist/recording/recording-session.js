import { createJobProgressSource } from "../jobs/progress-source.js";
import { setTimeout as delay } from "node:timers/promises";
import { finalizeRecordingRun, recordingFinalizationDeadline, waitForRecordingFinalization, } from "../application/recording-finalization.js";
const DRAFT_STALE_MS = 10_000;
/**
 * Phases in which capture, draft generation and Worker replacement still
 * happen. A paused meeting is live: the Worker keeps draining the audio it
 * already has, and a Worker or Helper failure is handled exactly as it is
 * while recording.
 */
const ACTIVE_PHASES = ["starting", "recording", "paused"];
const CAPTURING_PHASES = ["recording", "paused"];
/**
 * Worker restarts across the whole recording. A crash loses the in-memory
 * authoritative state, but captured audio stays on disk and the final cache is
 * durable, so a replacement Worker rebuilds from disk instead of failing the
 * meeting. Recovery is bounded so a Worker that cannot stay up still ends with
 * an explicit error instead of an endless launch loop.
 */
const MAX_WORKER_RESTARTS = 3;
const WORKER_RESTART_BASE_DELAY_MS = 250;
const WORKER_RESTART_MAX_DELAY_MS = 4_000;
/**
 * Finalization failures that a replacement Worker cannot fix. Anything else is
 * treated as "this Worker is not coming back" and retried once on a new one.
 */
const FAILED_FINALIZATION_CODES = new Set([
    "AUDIO_READ_FAILED",
    "ASSET_MISMATCH",
    "INVALID_REQUEST",
    "MODEL_LOAD_FAILED",
    "STORAGE_FAILURE",
    "WORKER_CANCELLED",
    "WORKER_PROTOCOL_ERROR",
]);
function deferred() {
    let settled = false;
    let rejectPromise;
    let resolvePromise;
    const promise = new Promise((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
    });
    return {
        promise,
        reject(error) {
            if (!settled) {
                settled = true;
                rejectPromise(error);
            }
        },
        resolve(value) {
            if (!settled) {
                settled = true;
                resolvePromise(value);
            }
        },
    };
}
export class RecordingSessionError extends Error {
    code;
    constructor(code, options) {
        super("Recording session failed", options);
        this.code = code;
        this.name = "RecordingSessionError";
    }
}
function errorCode(error) {
    if (typeof error === "object" && error !== null && "code" in error &&
        typeof error.code === "string" && error.code.length > 0 && error.code.length <= 100) {
        return error.code;
    }
    return "ENGINE_FAILURE";
}
function trackView(track) {
    return {
        requested: track.requested,
        state: track.state === "starting" ? "off" : track.state,
        errorCode: track.errorCode,
    };
}
function emptyDraft() {
    return { revision: 0, audioThroughMs: 0, generatedAtMs: 0, segments: [] };
}
function resultPhase(meeting) {
    if (meeting.status === "completed" || meeting.status === "empty" || meeting.status === "partial") {
        return meeting.status;
    }
    return meeting.status === "cancelled" ? "cancelled" : "failed";
}
function outcomeFor(meeting) {
    if (meeting.transcriptVersion > 0 && meeting.committedStatus !== null) {
        return {
            status: "completed",
            detail: `meeting_id=${meeting.meetingId} transcript_version=${meeting.transcriptVersion} result_status=${meeting.committedStatus}`,
        };
    }
    if (meeting.status === "cancelled") {
        return { status: "killed", detail: meeting.errorCode ?? "CANCELLED_BY_USER" };
    }
    return { status: "failed", detail: meeting.errorCode ?? "ENGINE_FAILURE" };
}
export class RecordingSession {
    identity;
    dependencies;
    release;
    hooks;
    output;
    meetingId;
    runId;
    started;
    abort = new AbortController();
    startedState = deferred();
    doneState = deferred();
    cancelRequested = false;
    commandTail = Promise.resolve();
    finalizationMs = null;
    helperSession = null;
    initialization = null;
    jobIdValue = null;
    phase = "starting";
    /**
     * Pause accounting, in wall-clock milliseconds: `pausedMs` is the total of
     * the closed pause spans and `pausedSinceMs` the start of the open one.
     * Captured duration is wall time minus `pausedMs`, which is what every
     * elapsed and duration value in this session derives from.
     */
    pausedMs = 0;
    pausedSinceMs = null;
    recordingEndedAtMs = null;
    recordingStartedAtMs = null;
    durationMs = null;
    settlement = null;
    terminalErrorCode = null;
    transcriptVersion = null;
    resultStatus = null;
    workerFailure = null;
    workerLayout = null;
    workerRestartAttempts = 0;
    workerRestarts = 0;
    workerSession = null;
    finalizationProgressListeners = new Set();
    renderedProgress = null;
    renderedProgressKey = null;
    lastWorkerWarning = null;
    /**
     * Bridge from Worker activity to the finalization stall window. Every
     * revision and warning frame means the Worker is alive and moving, so the
     * window re-arms and a long recording is bounded only by silence.
     */
    finalizationProgress = {
        subscribe: (listener) => {
            this.finalizationProgressListeners.add(listener);
            return () => {
                this.finalizationProgressListeners.delete(listener);
            };
        },
    };
    constructor(identity, dependencies, release) {
        this.identity = identity;
        this.dependencies = dependencies;
        this.release = release;
        this.meetingId = identity.meetingId;
        this.runId = identity.runId;
        this.started = this.startedState.promise;
        void this.started.catch(() => undefined);
        this.output = createJobProgressSource(() => this.jobProgressLine());
        this.hooks = {
            cancel: () => { this.cancel(); },
            done: this.doneState.promise,
        };
    }
    get jobId() {
        return this.jobIdValue;
    }
    claim() {
        const meeting = this.dependencies.repository.createRecording({
            meetingId: this.identity.meetingId,
            runId: this.identity.runId,
            title: this.identity.title,
            nowMs: this.identity.requestWallClockMs,
            ...(this.dependencies.processingIdentity === undefined ? {}
                : { processingIdentity: this.dependencies.processingIdentity }),
        });
        this.adoptRecordingFacts(meeting);
    }
    publish(jobId) {
        if (this.jobIdValue !== null)
            throw new RecordingSessionError("INVALID_MEETING_STATE");
        this.jobIdValue = jobId;
        this.initialization = this.initialize();
        void this.initialization.catch(() => undefined);
    }
    snapshot() {
        return this.workerSession?.snapshot() ?? emptyDraft();
    }
    view() {
        const draft = this.snapshot();
        const helper = this.helperSession?.snapshot();
        const fallback = {
            requested: true,
            state: "starting",
            errorCode: null,
        };
        const latestAudioAtMs = helper === undefined || helper.captureEndUs === 0
            ? null
            : Math.floor(helper.captureEndUs / 1_000);
        const latestDraftAtMs = draft.generatedAtMs === 0 ? null : draft.generatedAtMs;
        const generatedAtMs = latestDraftAtMs
            ?? this.recordingStartedAtMs
            ?? this.identity.requestWallClockMs;
        return {
            meetingId: this.identity.meetingId,
            jobId: this.jobIdValue ?? "",
            phase: this.phase,
            mic: trackView(helper?.mic ?? fallback),
            system: trackView(helper?.system ?? fallback),
            pausedMs: this.pausedTotal(),
            recordingStartedAtMs: this.recordingStartedAtMs,
            recordingEndedAtMs: this.recordingEndedAtMs,
            recordingElapsedMs: this.recordingElapsed(),
            durationMs: this.durationMs,
            draftRevision: draft.revision,
            draftStale: latestAudioAtMs !== null && latestAudioAtMs > generatedAtMs &&
                this.dependencies.now() - generatedAtMs > DRAFT_STALE_MS,
            latestAudioAtMs,
            latestDraftAtMs,
            transcriptVersion: this.transcriptVersion,
            resultStatus: this.resultStatus,
            finalizationMs: this.finalizationMs,
            errorCode: this.terminalErrorCode,
        };
    }
    setTrack(track, requested) {
        return this.enqueue(async () => {
            if (!CAPTURING_PHASES.includes(this.phase) || this.helperSession === null) {
                throw new RecordingSessionError("INVALID_MEETING_STATE");
            }
            const current = this.helperSession.snapshot()[track];
            const alreadyTarget = requested
                ? current.requested && (current.state === "on" || current.state === "starting")
                : !current.requested && current.state === "off";
            if (!alreadyTarget)
                await this.helperSession.setTrack(track, requested);
            return this.view();
        });
    }
    /**
     * Freezes the recording clock. Pausing keeps the meeting, the transcript
     * version and the live draft engine: the Helper stops both tracks and stays
     * alive, the Worker keeps draining audio it already has, and `pausedMs`
     * grows so the elapsed clock stops without the meeting ending.
     */
    pause() {
        return this.enqueue(async () => {
            if (this.phase !== "recording" || this.helperSession === null) {
                throw new RecordingSessionError("INVALID_MEETING_STATE");
            }
            const pausedAtMs = this.anchoredWallClock();
            try {
                await this.helperSession.pause();
            }
            catch (error) {
                throw error instanceof RecordingSessionError
                    ? error
                    : new RecordingSessionError(errorCode(error), { cause: error });
            }
            // The span opens only after the Helper stopped, so the capture that
            // outlived the command is still counted as captured time.
            this.phase = "paused";
            this.pausedSinceMs = pausedAtMs;
            return this.view();
        });
    }
    /** Resumes capture on the same meeting timeline. */
    resume() {
        return this.enqueue(async () => {
            if (this.phase !== "paused" || this.helperSession === null) {
                throw new RecordingSessionError("INVALID_MEETING_STATE");
            }
            try {
                const snapshot = await this.helperSession.resume();
                if (snapshot.mic.state !== "on" && snapshot.system.state !== "on") {
                    throw new RecordingSessionError("ALL_REQUESTED_TRACKS_FAILED");
                }
            }
            catch (error) {
                throw error instanceof RecordingSessionError
                    ? error
                    : new RecordingSessionError(errorCode(error), { cause: error });
            }
            this.closePause();
            this.phase = "recording";
            return this.view();
        });
    }
    stop() {
        return this.enqueue(async () => {
            if (["completed", "empty", "partial", "failed", "cancelled"].includes(this.phase)) {
                return this.view();
            }
            if (!CAPTURING_PHASES.includes(this.phase) || this.helperSession === null) {
                throw new RecordingSessionError("INVALID_MEETING_STATE");
            }
            this.phase = "finalizing";
            this.closePause();
            const started = this.monotonicNow();
            // One stall window per leg: a leg is bounded only by silence without
            // progress, never by total elapsed time.
            const helperDeadline = recordingFinalizationDeadline(() => this.monotonicNow());
            try {
                const helper = await waitForRecordingFinalization(this.helperSession.stop(), helperDeadline);
                // The stored end is start plus captured time, so the row's wall span
                // and its duration agree and paused time never becomes meeting time.
                const endedWallClock = Math.max(this.recordingStartedAtMs ?? this.identity.requestWallClockMs, this.anchoredWallClock());
                // Captured time is measured to the moment capture stopped, so the
                // stored end is start plus captured time instead of the wall clock:
                // paused time never becomes meeting time, and the row keeps
                // `recordingEndedAtMs - recordingStartedAtMs` as its elapsed clock.
                const capturedAtStopMs = this.recordingStartedAtMs === null
                    ? null
                    : this.capturedDuration(this.recordingStartedAtMs, endedWallClock);
                this.recordingEndedAtMs = this.recordingStartedAtMs === null
                    ? endedWallClock
                    : this.recordingStartedAtMs + (capturedAtStopMs ?? 0);
                const worker = await waitForRecordingFinalization(this.finalWorker(), recordingFinalizationDeadline(() => this.monotonicNow()));
                const committed = await this.runFinalization(worker, helper.captureEndUs);
                const meeting = committed.meeting;
                this.adoptTerminal(meeting);
                this.finalizationMs = meeting.transcriptVersion > this.identity.baseVersion
                    ? Math.max(0, Math.round(this.monotonicNow() - started))
                    : null;
                await this.settle(outcomeFor(meeting), false);
                return this.view();
            }
            catch (error) {
                return this.failStop(error);
            }
        });
    }
    async failStop(error) {
        let meeting = this.dependencies.repository.getMeeting(this.identity.meetingId);
        if (meeting !== null && meeting.activeRunId !== null) {
            meeting = this.linearizeFailure(error);
        }
        if (meeting === null) {
            this.phase = "failed";
            this.terminalErrorCode = errorCode(error);
        }
        else {
            this.adoptTerminal(meeting);
        }
        await this.settle(meeting === null ? { status: "failed", detail: errorCode(error) }
            : outcomeFor(meeting), true);
        throw error instanceof RecordingSessionError
            ? error
            : new RecordingSessionError(errorCode(error), { cause: error });
    }
    async initialize() {
        try {
            const layout = await this.dependencies.audioStore.prepareRecording(this.identity.meetingId);
            const [helper] = await Promise.all([
                this.startHelper(layout),
                this.startWorker(layout),
            ]);
            if (this.abort.signal.aborted)
                throw new RecordingSessionError("CANCELLED_BY_USER");
            const tracks = helper.snapshot();
            if (tracks.mic.state !== "on" && tracks.system.state !== "on") {
                throw new RecordingSessionError("ALL_REQUESTED_TRACKS_FAILED");
            }
            this.phase = "recording";
            this.startedState.resolve(this.view());
        }
        catch (error) {
            if (!this.abort.signal.aborted)
                this.abort.abort("recording initialization failed");
            this.startedState.reject(error instanceof RecordingSessionError
                ? error
                : new RecordingSessionError(errorCode(error), { cause: error }));
            if (this.settlement !== null)
                return;
            const meeting = this.linearizeFailure(error);
            this.adoptTerminal(meeting);
            await this.settle(outcomeFor(meeting), true);
        }
    }
    cancel() {
        if (this.settlement !== null)
            return;
        this.cancelRequested = true;
        this.abort.abort("recording job cancelled");
        let meeting;
        try {
            meeting = this.dependencies.repository.finishRun({
                meetingId: this.identity.meetingId,
                runId: this.identity.runId,
                baseVersion: this.identity.baseVersion,
                outcome: "cancelled",
                errorCode: "CANCELLED_BY_USER",
                errorStage: this.phase,
                ...(this.recordingEndedAtMs === null
                    ? {}
                    : { recordingEndedAtMs: this.recordingEndedAtMs }),
                nowMs: this.timestamp(),
            }).meeting;
        }
        catch (error) {
            const current = this.dependencies.repository.getMeeting(this.identity.meetingId);
            if (current === null) {
                void this.settle({ status: "failed", detail: errorCode(error) }, true);
                return;
            }
            meeting = current;
        }
        this.adoptTerminal(meeting);
        this.startedState.reject(new RecordingSessionError("CANCELLED_BY_USER"));
        void this.settle(outcomeFor(meeting), meeting.status === "cancelled");
    }
    linearizeFailure(error) {
        const code = errorCode(error);
        try {
            return this.dependencies.repository.finishRun({
                meetingId: this.identity.meetingId,
                runId: this.identity.runId,
                baseVersion: this.identity.baseVersion,
                outcome: this.cancelRequested ? "cancelled" : "failed",
                errorCode: this.cancelRequested ? "CANCELLED_BY_USER" : code,
                errorStage: this.phase,
                ...(this.recordingEndedAtMs === null
                    ? {}
                    : { recordingEndedAtMs: this.recordingEndedAtMs }),
                nowMs: this.timestamp(),
            }).meeting;
        }
        catch {
            const meeting = this.dependencies.repository.getMeeting(this.identity.meetingId);
            if (meeting === null)
                throw error;
            return meeting;
        }
    }
    adoptTerminal(meeting) {
        this.adoptRecordingFacts(meeting);
        this.phase = resultPhase(meeting);
        this.transcriptVersion = meeting.transcriptVersion === 0 ? null : meeting.transcriptVersion;
        this.resultStatus = meeting.committedStatus;
        this.terminalErrorCode = meeting.errorCode;
    }
    settle(outcome, terminate) {
        this.settlement ??= (async () => {
            if (terminate) {
                await Promise.allSettled([
                    this.helperSession?.terminate(),
                    this.workerSession?.terminate(),
                ].filter((operation) => operation !== undefined));
            }
            await this.dependencies.audioStore.cleanupWork(this.identity.meetingId).catch(() => undefined);
            try {
                this.release(this);
            }
            catch {
                outcome = { status: "failed", detail: "ENGINE_FAILURE" };
            }
            this.doneState.resolve(outcome);
        })();
        return this.settlement;
    }
    async startHelper(layout) {
        // Capture starts before the Helper reports ready: anchoring here keeps the
        // row's start honest for whatever the Helper captured while it started.
        const startedAtMs = this.anchoredWallClock();
        const session = await this.dependencies.helper.start({
            layout,
            meetingId: this.identity.meetingId,
            signal: this.abort.signal,
        });
        if (this.abort.signal.aborted) {
            await session.terminate();
            throw new RecordingSessionError("CANCELLED_BY_USER");
        }
        this.helperSession = session;
        const snapshot = session.snapshot();
        if ([snapshot.mic, snapshot.system].some((track) => track.requested && track.state === "on")) {
            const meeting = this.dependencies.repository.recordRecordingStarted({
                meetingId: this.identity.meetingId,
                runId: this.identity.runId,
                startedAtMs,
                ...(this.pausedMs === 0 ? {} : { pausedMs: this.pausedMs }),
            });
            this.adoptRecordingFacts(meeting);
        }
        this.observeHelper(session);
        return session;
    }
    observeHelper(session) {
        const failed = (error) => {
            void this.handleHelperFailure(session, error).catch(() => undefined);
        };
        void session.completion.then(() => failed(new RecordingSessionError("HELPER_PROCESS_ERROR")), failed);
    }
    handleHelperFailure(session, error) {
        return this.enqueue(async () => {
            if (this.helperSession !== session || this.settlement !== null ||
                !ACTIVE_PHASES.includes(this.phase))
                return;
            if (!this.abort.signal.aborted)
                this.abort.abort("recording helper failed");
            const meeting = this.linearizeFailure(error);
            this.adoptTerminal(meeting);
            this.startedState.reject(error instanceof RecordingSessionError
                ? error
                : new RecordingSessionError(errorCode(error), { cause: error }));
            await this.settle(outcomeFor(meeting), true);
        });
    }
    async startWorker(layout) {
        const session = await this.launchWorker(layout);
        this.installWorker(session, layout);
        return session;
    }
    async launchWorker(layout) {
        const session = await this.dependencies.worker.start({
            layout,
            meetingId: this.identity.meetingId,
            runId: this.identity.runId,
            signal: this.abort.signal,
            onRevision: () => { this.reportWorkerProgress(); },
            onWarning: (warning) => { this.recordWorkerWarning(warning); this.reportWorkerProgress(); },
            onProgress: () => { this.reportWorkerProgress(); },
        });
        if (this.abort.signal.aborted) {
            await session.terminate();
            throw new RecordingSessionError("CANCELLED_BY_USER");
        }
        return session;
    }
    installWorker(session, layout) {
        this.workerSession = session;
        this.workerLayout = layout;
        this.workerFailure = null;
        this.observeWorker(session);
    }
    /** Re-arms every finalization stall window waiting on Worker activity. */
    reportWorkerProgress() {
        for (const listener of this.finalizationProgressListeners) {
            try {
                listener();
            }
            catch {
                // A listener must never break the frame pump that feeds it.
            }
        }
    }
    /**
     * Keeps the last distinct Worker warning so the job stream explains why the
     * draft stopped advancing. Repeats of the same code are not re-recorded: the
     * Worker re-publishes a condition while it persists, and copying each one
     * would rebuild the flood this task exists to remove.
     */
    recordWorkerWarning(warning) {
        if (this.lastWorkerWarning?.code === warning.code)
            return;
        this.lastWorkerWarning = warning;
    }
    observeWorker(session) {
        const failed = (error) => {
            if (this.workerSession !== session ||
                !ACTIVE_PHASES.includes(this.phase))
                return;
            this.workerFailure = error;
            void this.handleWorkerFailure(session, error).catch(() => undefined);
        };
        void session.completion.then(() => failed(new RecordingSessionError("WORKER_PROCESS_ERROR")), failed);
    }
    handleWorkerFailure(session, failure) {
        return this.enqueue(async () => {
            if (this.workerSession !== session || this.settlement !== null ||
                !ACTIVE_PHASES.includes(this.phase))
                return;
            await session.terminate().catch(() => undefined);
            if (this.workerRestarts >= MAX_WORKER_RESTARTS || this.workerLayout === null) {
                this.workerSession = null;
                this.workerFailure = failure;
                this.terminalErrorCode = errorCode(failure);
                return;
            }
            this.workerRestarts += 1;
            const attempt = this.workerRestartAttempts + 1;
            this.workerRestartAttempts = attempt;
            try {
                await delay(Math.min(WORKER_RESTART_MAX_DELAY_MS, WORKER_RESTART_BASE_DELAY_MS * 2 ** (attempt - 1)));
                if (this.settlement !== null || !ACTIVE_PHASES.includes(this.phase))
                    return;
                const replacement = await this.launchWorker(this.workerLayout);
                if (this.settlement !== null || !ACTIVE_PHASES.includes(this.phase)) {
                    await replacement.terminate().catch(() => undefined);
                    return;
                }
                this.installWorker(replacement, this.workerLayout);
                this.terminalErrorCode = null;
                // Backoff grows only while replacements keep dying; a Worker that stays
                // up until stop starts the next recovery from the shortest delay.
                this.workerRestartAttempts = 0;
            }
            catch (error) {
                // The replacement never became ready. Record it as the outstanding
                // failure; `finalWorker` still tries a fresh Worker at stop time so a
                // recoverable transcript is not lost to a transient launch problem.
                this.workerSession = null;
                this.workerFailure = error;
                this.terminalErrorCode = errorCode(error);
            }
        });
    }
    async finalWorker() {
        if (this.workerSession !== null && this.workerFailure === null)
            return this.workerSession;
        await this.workerSession?.terminate().catch(() => undefined);
        if (this.workerLayout === null)
            throw new RecordingSessionError("WORKER_PROCESS_ERROR");
        const replacement = await this.launchWorker(this.workerLayout);
        if (this.phase !== "finalizing" || this.settlement !== null) {
            await replacement.terminate().catch(() => undefined);
            throw new RecordingSessionError("CANCELLED_BY_USER");
        }
        this.installWorker(replacement, this.workerLayout);
        return replacement;
    }
    /**
     * Finalizes one Worker session. When the first leg fails because the Worker
     * did not survive (a fresh Worker is needed), one replacement retries the
     * leg: the final cache is durable, so a replacement rebuilds the transcript
     * from disk instead of the meeting being lost to a dead Worker.
     */
    async runFinalization(worker, captureEndUs) {
        const identity = {
            meetingId: this.identity.meetingId,
            runId: this.identity.runId,
            baseVersion: this.identity.baseVersion,
            requestId: this.identity.requestId,
            captureEndUs,
            recordingEndedAtMs: this.recordingEndedAtMs,
            ...(this.pausedMs === 0 ? {} : { pausedMs: this.pausedMs }),
        };
        const attempt = (target) => finalizeRecordingRun({
            identity,
            dependencies: {
                audioStore: this.dependencies.audioStore,
                repository: this.dependencies.repository,
                worker: target,
                engineFingerprint: this.dependencies.engineFingerprint,
                now: this.dependencies.now,
                ...(this.dependencies.monotonicNow === undefined
                    ? {}
                    : { monotonicNow: this.dependencies.monotonicNow }),
            },
            progress: this.finalizationProgress,
        });
        try {
            return await attempt(worker);
        }
        catch (error) {
            if (this.settlement !== null || FAILED_FINALIZATION_CODES.has(errorCode(error))
                || this.workerLayout === null)
                throw error;
            await worker.terminate().catch(() => undefined);
            return await attempt(await this.finalWorker());
        }
    }
    enqueue(operation) {
        const next = this.commandTail.then(operation, operation);
        this.commandTail = next.then(() => undefined, () => undefined);
        return next;
    }
    timestamp() {
        return Math.max(this.identity.requestWallClockMs, Math.trunc(this.dependencies.now()));
    }
    anchoredWallClock() {
        const elapsed = Math.max(0, this.monotonicNow() - this.identity.requestMonotonicMs);
        return Math.max(this.identity.requestWallClockMs, Math.trunc(this.identity.requestWallClockMs + elapsed));
    }
    /**
     * Captured duration: wall time since the meeting started, minus every paused
     * span. `endedAtMs` is the wall clock at which capture stopped; it is only a
     * cut-off, never a source of duration, so pausing never shortens or lengthens
     * the meeting.
     */
    capturedDuration(startedAtMs, endedAtMs) {
        const throughMs = endedAtMs ?? this.anchoredWallClock();
        return Math.max(0, throughMs - startedAtMs - this.pausedTotal());
    }
    pausedTotal() {
        if (this.pausedSinceMs === null)
            return this.pausedMs;
        return this.pausedMs + Math.max(0, this.anchoredWallClock() - this.pausedSinceMs);
    }
    /** Closes the open pause span so nothing after it counts as paused time. */
    closePause() {
        if (this.pausedSinceMs === null)
            return;
        const span = Math.max(0, this.anchoredWallClock() - this.pausedSinceMs);
        this.pausedMs += span;
        this.pausedSinceMs = null;
    }
    recordingElapsed() {
        if (this.recordingStartedAtMs === null)
            return null;
        if (this.recordingEndedAtMs !== null) {
            return this.recordingEndedAtMs - this.recordingStartedAtMs;
        }
        if (!["starting", "recording", "paused", "finalizing"].includes(this.phase))
            return null;
        return this.capturedDuration(this.recordingStartedAtMs, null);
    }
    adoptRecordingFacts(meeting) {
        this.recordingStartedAtMs = meeting.recordingStartedAtMs;
        this.recordingEndedAtMs = meeting.recordingEndedAtMs;
        this.durationMs = meeting.committedStatus === null ? null : meeting.durationMs;
        if (meeting.pausedMs !== null) {
            // A stored pause total wins over local spans: it survives a restart and
            // is what the row was committed with.
            this.pausedMs = meeting.pausedMs;
            this.pausedSinceMs = null;
        }
    }
    monotonicNow() {
        return this.dependencies.monotonicNow?.() ?? performance.now();
    }
    contentFreeView() {
        const { latestAudioAtMs: _audio, latestDraftAtMs: _draft, ...value } = this.view();
        return value;
    }
    /**
     * One line per real state change. The view carries a live elapsed clock and a
     * stale flag derived from wall time, so stringifying it on every poll would
     * append a differing line each time and fill the job stream with noise that
     * hides the frames that matter.
     */
    jobProgressLine() {
        const value = this.contentFreeView();
        const warning = this.lastWorkerWarning;
        const key = JSON.stringify({
            ...value,
            recordingElapsedMs: null,
            draftStale: null,
            workerWarning: warning === null ? null : [warning.code, warning.stage],
        });
        if (key === this.renderedProgressKey)
            return this.renderedProgress ?? "";
        this.renderedProgressKey = key;
        this.renderedProgress = `${JSON.stringify(warning === null ? value : {
            ...value,
            workerWarning: { code: warning.code, stage: warning.stage },
        })}\n`;
        return this.renderedProgress;
    }
}
//# sourceMappingURL=recording-session.js.map