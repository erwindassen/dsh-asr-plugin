import type { CreateAgentOptions } from "@deepseek-ai/dsh-agent";
import type { OkfAgentPort } from "./contracts.js";
/** Skill the child agent must load before it writes any page. */
export declare const OKF_INGEST_SKILL_NAME = "okf";
/**
 * Longest silence tolerated while one meeting is ingested; the host may shorten
 * it. It is a stall window, not a ceiling: an ingestion that keeps making
 * progress is never cut short, however long a large meeting takes.
 */
export declare const DEFAULT_OKF_AGENT_STALL_TIMEOUT_MS: number;
/** @deprecated Use `DEFAULT_OKF_AGENT_STALL_TIMEOUT_MS`; the value is a stall window. */
export declare const DEFAULT_OKF_AGENT_TIMEOUT_MS: number;
/**
 * The subset of an agent the ingestion needs. The real `AgentHandle` wraps an
 * `Agent`; the host adapter flattens `handle.agent` into this shape and turns
 * the instruction string into the runtime's user message.
 */
export interface OkfAgentHandle {
    followup(message: string): void;
    whenIdle(): Promise<void>;
    /**
     * Optional: resolves when the child shows new progress (a tool call, a
     * message, a page write). Every event re-arms the stall window.
     */
    whenProgress?(): Promise<void>;
    /** Optional: stop the child when the request is aborted. */
    interrupt?(): void;
    /** Optional: release the child once the ingestion settles. */
    dispose?(): Promise<void>;
}
export interface OkfAgentFactory {
    create(options: CreateAgentOptions): Promise<OkfAgentHandle>;
}
export interface OkfIngestionAgentDeps {
    readonly agents: OkfAgentFactory;
    readonly skillAvailable: (name: string) => boolean;
    readonly sessionId: () => string;
    /** Stall window override; `timeoutMs` is accepted as its former name. */
    readonly stallTimeoutMs?: number;
    readonly timeoutMs?: number;
}
/**
 * Dispatch one meeting to a child agent whose working directory is the OKF
 * bundle. The child writes summaries; this module only builds the instruction,
 * drives the child and maps its outcome.
 */
export declare function createOkfIngestionAgent(deps: OkfIngestionAgentDeps): OkfAgentPort;
