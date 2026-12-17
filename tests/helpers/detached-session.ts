import { Context } from "@deepseek-ai/cordis";
import { checkSessionLog, type Session as SessionInterface, type SessionHeader, type SessionId } from "@deepseek-ai/dsh-session";
import {
  ArraySessionData,
  SessionDataService,
  type ReadonlySessionData,
  type SessionData,
  type SessionDataCreateOptions,
  type SessionDataReadOptions,
  type SessionDataWriteOptions,
} from "@deepseek-ai/dsh-session-data";
import { Session } from "@deepseek-ai/dsh-session-store";

/**
 * In-memory Session data provider for detached fixtures. It holds no storage
 * and rejects every attempt to open a persisted session.
 */
export class DetachedSessionDataService extends SessionDataService {
  protected async createData(header: SessionHeader, options: SessionDataCreateOptions): Promise<SessionData> {
    const log = checkSessionLog(header.id, header, options.seed, options.inheritedEventCount, "snapshot");
    return new ArraySessionData(log, this);
  }

  open(id: SessionId, options: SessionDataWriteOptions): Promise<SessionData>;
  open(id: SessionId, options: SessionDataReadOptions): Promise<ReadonlySessionData>;
  async open(id: SessionId, options: SessionDataReadOptions | SessionDataWriteOptions): Promise<SessionData | ReadonlySessionData> {
    throw new Error(`Detached test session "${id}" has no stored data to open in ${options.mode} mode`);
  }
}

/** Build a detached, writable Session through the public session-store API. */
export async function createDetachedSession(id: SessionId): Promise<SessionInterface> {
  const context = new Context();
  await context.plugin(DetachedSessionDataService);
  const data = await context.sessionData.create(id);
  return Session.fromData(data, { mode: "create" });
}
