import type { FunAsrChunkDraft, FunAsrRecognizer } from "../funasr/pipeline.js";

/**
 * A recognizer bound to one encoder session.
 *
 * `close` releases the session so its encoder and decoder graphs leave the
 * native address space; the transducer recognizer must not be used afterwards.
 */
export interface ParakeetSession {
  close(): Promise<void>;
  recognize(samples: Float32Array): Promise<FunAsrChunkDraft>;
}

/** Budget for one native encoder session. */
export interface ParakeetSessionBudget {
  /** Wall-clock lifetime, including the idle time while the meeting records. */
  readonly maxAgeMs: number;
  /** Decoded samples one session may process before it is replaced. */
  readonly maxSamples: number;
}

/**
 * A Parakeet encoder session cannot be freed through the sherpa-onnx bindings,
 * and its native arena only ever grows, so a Worker that keeps one session for
 * a two-hour meeting runs out of memory and aborts. Sessions are therefore
 * replaced on a budget: bounded decoded samples and bounded wall time, and a
 * freshly loaded session for the next span. The cost is the graph load, about
 * a second on CPU, and greedy transducer decoding does not need state from an
 * earlier, independent speech chunk.
 */
export interface ParakeetSessionRecycler {
  recognize(samples: Float32Array, loader: () => Promise<ParakeetSession>): Promise<FunAsrChunkDraft>;
  /** Releases the open session; later recognitions load a new one. */
  close(): Promise<void>;
}

/** Samples are 16 kHz mono, so this is ten minutes of decoded audio. */
export const PARAKEET_SESSION_MAX_SAMPLES = 10 * 60 * 16_000;
/** A two-hour meeting keeps at most twelve sessions over its lifetime. */
export const PARAKEET_SESSION_MAX_AGE_MS = 10 * 60 * 1_000;

interface OpenSession {
  failed: boolean;
  openedAtMs: number;
  recognized: number;
  session: ParakeetSession;
}

interface RecyclerState {
  live: OpenSession | null;
}

export function createParakeetSessionRecycler(
  budget: ParakeetSessionBudget,
  settle: () => Promise<void>,
): ParakeetSessionRecycler {
  const state: RecyclerState = { live: null };

  async function close(): Promise<void> {
    const live = state.live;
    state.live = null;
    if (live !== null) await live.session.close().catch(() => undefined);
  }

  /** Releases the live session, waits for its arena, then loads a new one. */
  async function replace(loader: () => Promise<ParakeetSession>): Promise<OpenSession> {
    await close();
    await settle();
    const session = await loader();
    const open: OpenSession = { failed: false, openedAtMs: Date.now(), recognized: 0, session };
    state.live = open;
    return open;
  }

  async function recognize(
    audio: Float32Array,
    loader: () => Promise<ParakeetSession>,
  ): Promise<FunAsrChunkDraft> {
    const live = state.live;
    const open = live !== null && !spent(live, audio) ? live : await replace(loader);
    open.recognized += audio.length;
    try {
      return await open.session.recognize(audio);
    } catch (error) {
      open.failed = true;
      throw error;
    }
  }

  function spent(open: OpenSession, audio: Float32Array): boolean {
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
export async function settleReleasedMemory(ms = 250): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Binds a recognizer factory to a recycler, so every recognition runs on a
 * session within budget and the factory only runs when a session is due. A
 * recycled recognizer closes by releasing the live session; the recognizer
 * loaded up front stays the first session and is never closed elsewhere.
 */
export function sessionBoundRecognizer(
  recognizer: FunAsrRecognizer,
  sessions: ParakeetSessionRecycler,
  load: () => Promise<FunAsrRecognizer>,
): FunAsrRecognizer {
  // The recycler only knows sessions, while a recognizer is what decodes.
  // Every session wraps one recognizer: the one loaded up front for the first
  // session and a fresh load for each replacement. Closing the session
  // releases that recognizer, which is what frees the native arena.
  let fresh = false;

  const nextSession = async (): Promise<ParakeetSession> => {
    const opened = fresh ? await load() : recognizer;
    fresh = true;
    return { close: () => opened.close(), recognize: (audio) => opened.recognize(audio) };
  };

  return {
    close: () => sessions.close(),
    recognize: (samples) => sessions.recognize(samples, nextSession),
  };
}
