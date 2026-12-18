import Foundation
import Speech

// dsh-asr-apple-locale: host-only helper for Apple Speech locale inventory and
// asset installation. It never transcribes audio and never touches the user's
// files; all asset work goes through Apple's Speech framework.
//
//   dsh-asr-apple-locale locales --json
//     -> {"osVersion":"...","osBuild":"...","supported":["..."],"installed":["..."]}
//
//   dsh-asr-apple-locale install <locale> --json
//     -> one JSON object per line on stdout:
//        {"event":"progress","locale":"...","fractionCompleted":0.42}
//        {"event":"complete","locale":"...","fractionCompleted":1,"installed":true}
//     -> on failure, {"event":"error","locale":"...","code":"...","message":"..."}
//        and a non-zero exit code.

private let qualifiedLocales = ["en_US", "zh_CN"]
private let stdoutHandle = FileHandle.standardOutput
private let stderrHandle = FileHandle.standardError

private func emit(_ object: [String: Any]) {
  guard JSONSerialization.isValidJSONObject(object),
        let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return }
  var line = data
  line.append(0x0a)
  try? stdoutHandle.write(contentsOf: line)
}

private func usageError(_ message: String) -> Never {
  let text = "\(message)\nusage: dsh-asr-apple-locale locales --json | install <locale> --json\n"
  try? stderrHandle.write(contentsOf: Data(text.utf8))
  exit(2)
}

private func emitError(locale: String?, code: String, message: String, exitCode: Int32) -> Never {
  var event: [String: Any] = ["event": "error", "code": code, "message": message]
  if let locale { event["locale"] = locale }
  emit(event)
  exit(exitCode)
}

private func operatingSystemVersion() -> String {
  let version = ProcessInfo.processInfo.operatingSystemVersion
  return "\(version.majorVersion).\(version.minorVersion).\(version.patchVersion)"
}

private func operatingSystemBuild() -> String {
  var size = 0
  guard sysctlbyname("kern.osversion", nil, &size, nil, 0) == 0, size > 0 else { return "" }
  var buffer = [CChar](repeating: 0, count: size)
  guard sysctlbyname("kern.osversion", &buffer, &size, nil, 0) == 0 else { return "" }
  return String(cString: buffer)
}

private func sortedLocaleIds(_ locales: [Locale]) -> [String] {
  Array(Set(locales.map { $0.identifier })).sorted()
}

private func runLocales() async -> Never {
  guard #available(macOS 26.0, *) else {
    emitError(locale: nil, code: "UNSUPPORTED_OS", message: "Apple Speech requires macOS 26 or newer", exitCode: 4)
  }
  let supported = sortedLocaleIds(await SpeechTranscriber.supportedLocales)
  let supportedSet = Set(supported)
  let installed = sortedLocaleIds(await SpeechTranscriber.installedLocales).filter { supportedSet.contains($0) }
  guard !supported.isEmpty else {
    emitError(locale: nil, code: "LOCALE_INVENTORY_FAILED", message: "Apple Speech reported no supported locales", exitCode: 1)
  }
  emit([
    "osVersion": operatingSystemVersion(),
    "osBuild": operatingSystemBuild(),
    "supported": supported,
    "installed": installed,
  ])
  exit(0)
}

private func runInstall(localeId: String) async -> Never {
  guard qualifiedLocales.contains(localeId) else {
    emitError(locale: localeId, code: "LOCALE_NOT_ALLOWED",
              message: "Locale \(localeId) is not qualified for Apple Speech", exitCode: 2)
  }
  guard #available(macOS 26.0, *) else {
    emitError(locale: localeId, code: "UNSUPPORTED_OS", message: "Apple Speech requires macOS 26 or newer", exitCode: 4)
  }
  guard let supported = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: localeId)),
        supported.identifier == localeId else {
    emitError(locale: localeId, code: "LOCALE_UNAVAILABLE",
              message: "Apple Speech does not support locale \(localeId) on this system", exitCode: 1)
  }

  let installedBefore = sortedLocaleIds(await SpeechTranscriber.installedLocales)
  if installedBefore.contains(localeId) {
    emit(["event": "complete", "locale": localeId, "fractionCompleted": 1, "installed": true])
    exit(0)
  }

  emit(["event": "progress", "locale": localeId, "fractionCompleted": 0])
  let transcriber = SpeechTranscriber(locale: supported, transcriptionOptions: [],
                                      reportingOptions: [], attributeOptions: [])
  let request: AssetInstallationRequest?
  do {
    request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber])
  } catch {
    emitError(locale: localeId, code: "INSTALL_REQUEST_FAILED",
              message: "Apple Speech could not prepare installation: \(error.localizedDescription)", exitCode: 1)
  }

  if let request {
    let progress = request.progress
    let poller = Task { () -> Void in
      var last = 0.0
      while !Task.isCancelled {
        let fraction = progress.fractionCompleted
        if fraction.isFinite, fraction >= 0, fraction <= 1 {
          if last < 0 || fraction - last >= 0.01 {
            last = fraction
            emit(["event": "progress", "locale": localeId, "fractionCompleted": fraction])
          }
        }
        try? await Task.sleep(nanoseconds: 250_000_000)
      }
    }
    do {
      try await request.downloadAndInstall()
    } catch {
      poller.cancel()
      await poller.value
      emitError(locale: localeId, code: "INSTALL_FAILED",
                message: "Apple Speech could not install locale \(localeId): \(error.localizedDescription)", exitCode: 1)
    }
    poller.cancel()
    await poller.value
  }

  let installedAfter = sortedLocaleIds(await SpeechTranscriber.installedLocales)
  guard installedAfter.contains(localeId) else {
    emitError(locale: localeId, code: "INSTALL_NOT_COMPLETED",
              message: "Apple Speech finished installing assets but locale \(localeId) is still not installed", exitCode: 1)
  }
  emit(["event": "complete", "locale": localeId, "fractionCompleted": 1, "installed": true])
  exit(0)
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let command = arguments.first else {
  usageError("missing command")
}

switch command {
case "locales":
  guard arguments.count == 2, arguments[1] == "--json" else {
    usageError("locales requires exactly: locales --json")
  }
  await runLocales()
case "install":
  guard arguments.count == 3, arguments[2] == "--json" else {
    usageError("install requires exactly: install <locale> --json")
  }
  let localeId = arguments[1]
  guard !localeId.isEmpty, localeId.count <= 64,
        localeId.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }) else {
    usageError("install locale must be a locale identifier such as en_US")
  }
  await runInstall(localeId: localeId)
default:
  usageError("unknown command \(command)")
}
