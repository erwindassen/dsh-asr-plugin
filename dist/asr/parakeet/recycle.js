/** Samples are 16 kHz mono, so this is ten minutes of decoded audio. */
export const PARAKEET_SESSION_MAX_SAMPLES = 10 * 60 * 16_000;
/** A two-hour meeting keeps at most twelve sessions over its lifetime. */
export const PARAKEET_SESSION_MAX_AGE_MS = 10 * 60 * 1_000;
export function createParakeetSessionRecycler(budget, settle) {
    const state = { live: null };
    async function close() {
        const live = state.live;
        state.live = null;
        if (live !== null)
            await live.session.close().catch(() => undefined);
    }
    /** Releases the live session, waits for its arena, then loads a new one. */
    async function replace(loader) {
        await close();
        await settle();
        const session = await loader();
        const open = { failed: false, openedAtMs: Date.now(), recognized: 0, session };
        state.live = open;
        return open;
    }
    async function recognize(audio, loader) {
        const live = state.live;
        const open = live !== null && !spent(live, audio) ? live : await replace(loader);
        open.recognized += audio.length;
        try {
            return await open.session.recognize(audio);
        }
        catch (error) {
            open.failed = true;
            throw error;
        }
    }
    function spent(open, audio) {
        return open.failed ||
            open.recognized + audio.length > budget.maxSamples ||
            Date.now() - open.openedAtMs >= budget.maxAgeMs;
    }
    return { close, recognize };
}
/**
 * Waits long enough for a released native arena to return to the system before
 * the next session allocates its own. The wait is short and fixed so a recycle
 * cannot stall a Worker past its progress deadline.
 */
export async function settleReleasedMemory(ms = 250) {
    await new Promise((resolve) => setTimeout(resolve, ms));
}
/**
 * Binds a recognizer factory to a recycler, so every recognition runs on a
 * session within budget and the factory only runs when a session is due. A
 * recycled recognizer closes by releasing the live session; the recognizer
 * loaded up front stays the first session and is never closed elsewhere.
 */
export function sessionBoundRecognizer(recognizer, sessions, load) {
    // The recycler only knows sessions, while a recognizer is what decodes.
    // Every session wraps one recognizer: the one loaded up front for the first
    // session and a fresh load for each replacement. Closing the session
    // releases that recognizer, which is what frees the native arena.
    let fresh = false;
    const nextSession = async () => {
        const opened = fresh ? await load() : recognizer;
        fresh = true;
        return { close: () => opened.close(), recognize: (audio) => opened.recognize(audio) };
    };
    return {
        close: () => sessions.close(),
        recognize: (samples) => sessions.recognize(samples, nextSession),
    };
}
//# sourceMappingURL=recycle.js.map