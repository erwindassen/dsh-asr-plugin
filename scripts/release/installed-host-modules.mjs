import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

// Standalone probes use the installed host's missing peers, without changing profile files.
export function useInstalledHostModules(hostEntry) {
  const requireHost = createRequire(hostEntry);
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      try { return nextResolve(specifier, context); }
      catch (error) {
        if (!specifier.startsWith("@deepseek-ai/") ||
          !["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error.code)) throw error;
        return nextResolve(pathToFileURL(requireHost.resolve(specifier)).href, context);
      }
    },
  });
}

let detachedSessionDataService;

// Target prompt and tool services depend on sessionData and sessionProjections.
// Probes that do not exercise session persistence get a minimal in-memory
// provider, so the real system prompt and native tool registry can activate.
async function loadDetachedSessionDataService(loadHost) {
  if (detachedSessionDataService !== undefined) return detachedSessionDataService;
  const { checkSessionLog } = await loadHost("dsh-session");
  const { ArraySessionData, SessionDataService } = await loadHost("dsh-session-data");
  detachedSessionDataService = class InstalledHostProbeSessionData extends SessionDataService {
    async createData(header, options) {
      const log = checkSessionLog(header.id, header, options.seed, options.inheritedEventCount, "snapshot");
      return new ArraySessionData(log, this);
    }
    async open(id, options) {
      throw new Error(`Probe session "${id}" has no stored data to open in ${options.mode} mode`);
    }
  };
  return detachedSessionDataService;
}

export async function mountInstalledHostTools(context, loadHost) {
  if (context.get("sessionData") === undefined) {
    await context.plugin(await loadDetachedSessionDataService(loadHost));
  }
  await context.plugin((await loadHost("dsh-session-projection")).default);
  await context.plugin((await loadHost("dsh-system-prompt")).default);
  await context.plugin((await loadHost("dsh-tools")).default);
  await context.plugin(await loadHost("dsh-tool-registry-native"));
}

export async function executeInstalledHostTool(context, input) {
  return context.tools.execute(input);
}
