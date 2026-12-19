import { randomUUID } from "node:crypto";

import type { Context } from "@deepseek-ai/cordis";
import type { CreateAgentOptions, ModelSelection } from "@deepseek-ai/dsh-agent";

import { createOkfIngestionRepository } from "../storage/okf-ingestion-repository.js";
import { createSpeakerNameRepository, type SpeakerNameRepository } from "../storage/speaker-name-repository.js";
import { openMeetingDatabase } from "../storage/database.js";
import type { MeetingRepository } from "../storage/meeting-repository.js";
import {
  createAsrIngestCommand,
  type AsrIngestJob,
  type OkfCommandDefinition,
} from "../okf/asr-ingest-command.js";
import { createOkfBundleLock } from "../okf/bundle-lock.js";
import { OkfError } from "../okf/contracts.js";
import { createOkfGitPort } from "../okf/git-port.js";
import { createOkfGitTransaction } from "../okf/git-transaction.js";
import {
  createOkfIngestionAgent,
  type OkfAgentFactory,
  type OkfAgentHandle,
} from "../okf/ingestion-agent.js";
import { userTextMessage } from "../okf/user-message.js";
import {
  createOkfIngestionService,
  type OkfIngestionService,
  type OkfSettings,
} from "../okf/ingestion-service.js";
import { startOkfIngestion, withTranscriptCommitHook } from "../okf/trigger.js";

/** Command runtime as reached through `context.get("commands")`; the package is not installed. */
interface CommandRuntime {
  register(definition: OkfCommandDefinition): unknown;
}

export interface OkfHostOptions {
  readonly databasePath: string;
  /** Unwrapped repository; the host returns a hooked wrapper for the application. */
  readonly repository: MeetingRepository;
  readonly settings: () => OkfSettings;
  readonly meeting: (meetingId: string) => { readonly meetingId: string; readonly title: string } | null;
}

export interface OkfHost {
  /** Repository whose `commitTranscript` starts an automatic ingestion. */
  readonly repository: MeetingRepository;
  readonly service: OkfIngestionService;
  /** Per-meeting speaker attribution, shared with the recording panel RPC. */
  readonly speakerNames: SpeakerNameRepository;
  hasCommand: boolean;
  dispose(): Promise<void>;
}

/** The profile's selected provider/model, read when each child is created. */
export interface OkfDefaultModel {
  currentSelection(): ModelSelection;
}

/**
 * `AgentHandle` from the registry wraps the driver; the ingestion agent expects
 * the flattened shape, so this adapter owns the one place that difference lives.
 * A child agent is not a user session: it does not inherit the profile's default
 * model on its own, so the live selection must be passed explicitly.
 */
export function createOkfAgentFactory(
  agents: Pick<Context["agents"], "create">,
  defaultModel: OkfDefaultModel,
): OkfAgentFactory {
  return {
    async create(options: CreateAgentOptions): Promise<OkfAgentHandle> {
      const selection = defaultModel.currentSelection();
      const handle = await agents.create({
        ...options,
        agentOptions: { ...selection, ...options.agentOptions },
      });
      return {
        followup: (text: string) => handle.agent.followup(userTextMessage(text)),
        whenIdle: () => handle.agent.whenIdle(),
        // Ingestion is bounded by silence, not by wall time: every turn the
        // child completes proves it is still working and re-arms the window.
        whenProgress: async () => { await handle.agent.whenIdle(); },
        interrupt: () => handle.agent.cancel({ kind: "parent" }),
        dispose: async () => { await handle.dispose(); },
      };
    },
  };
}

/**
 * Answers "is the okf skill visible here". No plain skill service is installed, so
 * the probe only answers negatively when a reachable service says so; otherwise it
 * stays optimistic, and a genuinely missing skill fails the child, rolls the whole
 * ingestion back and invents nothing.
 */
function skillProbe(context: Context): (name: string) => boolean {
  const service = context.get("skills") as { has?: (name: string) => boolean } | undefined;
  const has = service?.has;
  if (typeof has !== "function") return () => true;
  return (name: string): boolean => {
    try {
      return has.call(service, name);
    } catch {
      return true;
    }
  };
}

function registerCommand(context: Context, definition: OkfCommandDefinition): boolean {
  const runtime = context.get("commands") as CommandRuntime | undefined;
  if (runtime === undefined || typeof runtime.register !== "function") return false;
  try {
    const disposer = runtime.register(definition);
    context.effect(
      () => () => {
        if (typeof disposer === "function") (disposer as () => void)();
      },
      "dsh-asr: /asr-ingest command",
    );
    return true;
  } catch (error) {
    context.logger("dsh-asr").warn(`/asr-ingest could not be registered: ${error instanceof Error ? error.name : "unknown"}`);
    return false;
  }
}

/** Wires the ingestion slices into the running host; call once from `apply`. */
export function installOkfHost(context: Context, options: OkfHostOptions): OkfHost {
  const defaultModel = context.get("agentDefaultModel") as OkfDefaultModel | undefined;
  if (defaultModel === undefined || typeof defaultModel.currentSelection !== "function") {
    throw new Error("The default agent model service is unavailable; OKF ingestion needs a selected model");
  }
  const database = openMeetingDatabase(options.databasePath);
  const attempts = createOkfIngestionRepository(database);
  const speakerNames = createSpeakerNameRepository(database);
  const service = createOkfIngestionService({
    repository: options.repository,
    attempts,
    speakerNames,
    git: createOkfGitTransaction(createOkfGitPort(context)),
    lock: createOkfBundleLock(),
    agent: createOkfIngestionAgent({
      agents: createOkfAgentFactory(context.agents, defaultModel),
      skillAvailable: skillProbe(context),
      sessionId: () => `okf-ingest-${randomUUID()}`,
    }),
    settings: options.settings,
    jobs: context.jobs,
    logger: (line) => { context.logger("dsh-asr").info(line); },
  });
  const repository = withTranscriptCommitHook(options.repository, {
    onCommitted: (meetingId) => {
      const record = options.repository.getMeeting(meetingId);
      startOkfIngestion(service, {
        settings: options.settings,
        ...(record?.committedStatus === null || record?.committedStatus === undefined
          ? {}
          : { committedStatus: record.committedStatus }),
      }, meetingId);
    },
  });
  const definition = createAsrIngestCommand({
    directory: () => options.settings().directory,
    // No session-scoped reference is available to a plugin command yet.
    referencedMeetingId: () => null,
    meeting: options.meeting,
    ingest: async (meetingId, ingestOptions): Promise<AsrIngestJob> => {
      const outcome = service.start({ meetingId, force: ingestOptions.force });
      if (outcome.jobId !== null) return { jobId: String(outcome.jobId) };
      if (outcome.kind === "disabled") {
        throw new OkfError(
          "OKF_NOT_CONFIGURED",
          ingestOptions.force
            ? "Choose an Open knowledge base folder in settings first"
            : "Automatic ingestion is switched off; pass --force to ingest anyway",
        );
      }
      throw new OkfError("OKF_AGENT_FAILED", "Open knowledge base ingestion could not start");
    },
  });
  const hasCommand = registerCommand(context, definition);
  void service.recoverStartup().catch((error: unknown) => {
    context.logger("dsh-asr").warn(
      `okf startup recovery failed: ${error instanceof OkfError ? error.code : "unknown"}`,
    );
  });
  return {
    repository,
    service,
    speakerNames,
    hasCommand,
    async dispose(): Promise<void> {
      // Abort in-flight ingestions first: closing the connection underneath a
      // running attempt would strand its row in `running` forever.
      await service.shutdown().catch(() => undefined);
      database.close();
    },
  };
}
