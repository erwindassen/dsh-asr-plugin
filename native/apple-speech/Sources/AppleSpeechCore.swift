import AVFoundation
import CoreMedia
import Foundation
import Speech

// Must match native/apple-speech/include/apple_speech_core.h.
private let appleSpeechStatusOK: Int32 = 0
private let appleSpeechStatusUnsupportedOS: Int32 = 1
private let appleSpeechStatusLocaleUnavailable: Int32 = 2
private let appleSpeechStatusTimeout: Int32 = 3
private let appleSpeechStatusFailed: Int32 = 4
private let appleSpeechApiVersion: Int32 = 1

private let defaultSampleRate = 16_000.0
private let bufferFrames = 16_000

private struct AppleSpeechError: Error {
  let status: Int32
  let message: String

  static func unsupportedOS() -> AppleSpeechError {
    AppleSpeechError(status: appleSpeechStatusUnsupportedOS,
                    message: "Apple Speech requires macOS 26 or newer")
  }

  static func localeUnavailable(_ message: String) -> AppleSpeechError {
    AppleSpeechError(status: appleSpeechStatusLocaleUnavailable, message: message)
  }

  static func timeout(_ message: String) -> AppleSpeechError {
    AppleSpeechError(status: appleSpeechStatusTimeout, message: message)
  }

  static func failed(_ message: String) -> AppleSpeechError {
    AppleSpeechError(status: appleSpeechStatusFailed, message: message)
  }
}

private func mapError(_ error: Error) -> AppleSpeechError {
  if let known = error as? AppleSpeechError { return known }
  let ns = error as NSError
  return AppleSpeechError(status: appleSpeechStatusFailed,
                          message: "Apple Speech failed: \(ns.localizedDescription) (\(ns.domain) \(ns.code))")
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

private func cString(_ value: String) -> UnsafeMutablePointer<CChar>? {
  return value.withCString { strdup($0) }
}

/// Process-wide reference counts for `AssetInventory.reserve`. A reservation is
/// released only when the last recognizer for the locale closes. Each recognizer
/// still reserves exactly one locale at open and never reserves another.
private final class ReservationRegistry {
  static let shared = ReservationRegistry()
  private let lock = NSLock()
  private var counts: [String: Int] = [:]

  func increment(_ identifier: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    let wasEmpty = (counts[identifier] ?? 0) == 0
    counts[identifier] = (counts[identifier] ?? 0) + 1
    return wasEmpty
  }

  func decrement(_ identifier: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let current = counts[identifier] else { return false }
    if current <= 1 {
      counts.removeValue(forKey: identifier)
      return true
    }
    counts[identifier] = current - 1
    return false
  }
}

private struct AppleSpeechRun {
  let text: String
  let startMs: Int32
  let endMs: Int32
}

private struct AppleSpeechTranscript {
  let text: String
  let runs: [AppleSpeechRun]
  let confidence: Double?
}

/// A blocking bridge from a libuv worker thread into Swift's cooperative pool.
/// The semaphore wait happens on the calling (libuv) thread, never on the main
/// actor, so Node's event loop stays responsive.
private final class OutcomeBox<T> {
  var outcome: Result<T, AppleSpeechError>?
}

private func runBlocking<T>(_ operation: @escaping () async throws -> T) -> Result<T, AppleSpeechError> {
  let semaphore = DispatchSemaphore(value: 0)
  let box = OutcomeBox<T>()
  Task.detached {
    do {
      box.outcome = .success(try await operation())
    } catch {
      box.outcome = .failure(mapError(error))
    }
    semaphore.signal()
  }
  semaphore.wait()
  if let outcome = box.outcome { return outcome }
  return .failure(AppleSpeechError.failed("Apple Speech operation did not complete"))
}

private func runBlockingVoid(_ operation: @escaping () async -> Void) {
  let semaphore = DispatchSemaphore(value: 0)
  Task.detached {
    await operation()
    semaphore.signal()
  }
  semaphore.wait()
}

private actor RecognizerCore {
  private let requestedLocaleId: String
  private var locale: Locale?
  private var opened = false

  init(localeId: String) {
    self.requestedLocaleId = localeId
  }

  func open() async throws {
    if opened { return }
    guard #available(macOS 26.0, *) else { throw AppleSpeechError.unsupportedOS() }
    guard let supported = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: requestedLocaleId)) else {
      throw AppleSpeechError.localeUnavailable(
        "Apple Speech does not support locale \(requestedLocaleId)")
    }
    let installed = await SpeechTranscriber.installedLocales
    guard installed.contains(where: { $0.identifier == supported.identifier }) else {
      throw AppleSpeechError.localeUnavailable(
        "Apple Speech assets for \(supported.identifier) are not installed")
    }
    let identifier = supported.identifier
    _ = ReservationRegistry.shared.increment(identifier)
    do {
      // Reservation is process-wide and idempotent. A `false` result means the
      // locale was already reserved (by another recognizer in this process or
      // by a previous owner), not that the reservation failed. Only a thrown
      // error means the locale cannot be used. Release happens once, when the
      // last recognizer for this locale closes.
      _ = try await AssetInventory.reserve(locale: supported)
    } catch {
      _ = ReservationRegistry.shared.decrement(identifier)
      throw AppleSpeechError.localeUnavailable(
        "Apple Speech could not reserve locale \(identifier): \(error.localizedDescription)")
    }
    self.locale = supported
    self.opened = true
  }

  func transcribe(samples: [Float], language: String?, timeoutMs: Int32) async throws -> AppleSpeechTranscript {
    guard opened, let supported = locale else {
      throw AppleSpeechError.failed("Apple Speech recognizer is not open")
    }
    guard !samples.isEmpty else {
      throw AppleSpeechError.failed("Apple Speech samples must contain at least one frame")
    }
    guard timeoutMs > 0 else {
      throw AppleSpeechError.failed("Apple Speech timeoutMs must be a positive integer")
    }
    guard #available(macOS 26.0, *) else { throw AppleSpeechError.unsupportedOS() }
    if let language, !language.isEmpty {
      guard let requested = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)),
            requested.identifier == supported.identifier else {
        throw AppleSpeechError.localeUnavailable(
          "Apple Speech recognizer is pinned to \(supported.identifier); requested language \(language) is not available")
      }
    }
    let timeoutNanos = UInt64(timeoutMs) * 1_000_000
    do {
      return try await withThrowingTaskGroup(of: AppleSpeechTranscript.self) { group in
        group.addTask {
          try await analyzeChunk(locale: supported, samples: samples)
        }
        group.addTask {
          try await Task.sleep(nanoseconds: timeoutNanos)
          throw AppleSpeechError.timeout("Apple Speech transcription timed out after \(timeoutMs) ms")
        }
        do {
          guard let result = try await group.next() else {
            throw AppleSpeechError.failed("Apple Speech returned no transcription result")
          }
          group.cancelAll()
          return result
        } catch {
          group.cancelAll()
          throw mapError(error)
        }
      }
    } catch {
      throw mapError(error)
    }
  }

  func close() async {
    opened = false
    guard let supported = locale else { return }
    locale = nil
    let identifier = supported.identifier
    if ReservationRegistry.shared.decrement(identifier) {
      if #available(macOS 26.0, *) {
        _ = await AssetInventory.release(reservedLocale: supported)
      }
    }
  }
}

/// Builds the transcript from final SpeechTranscriber results. Runs are the
/// attributed runs of the result; audio time ranges are relative to the chunk
/// start because each call feeds a fresh analyzer starting at zero.
private func analyzeChunk(locale: Locale, samples: [Float]) async throws -> AppleSpeechTranscript {
  guard #available(macOS 26.0, *) else { throw AppleSpeechError.unsupportedOS() }
  let transcriber = SpeechTranscriber(
    locale: locale,
    transcriptionOptions: [],
    reportingOptions: [],
    attributeOptions: [.audioTimeRange, .transcriptionConfidence])
  guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
    throw AppleSpeechError.localeUnavailable(
      "Apple Speech provides no compatible audio format for \(locale.identifier)")
  }
  guard format.commonFormat == .pcmFormatInt16, format.sampleRate == defaultSampleRate,
        format.channelCount == 1, format.isInterleaved else {
    throw AppleSpeechError.failed("Apple Speech requested an unsupported input format: \(format)")
  }
  try Task.checkCancellation()
  let analyzer = SpeechAnalyzer(
    modules: [transcriber],
    options: SpeechAnalyzer.Options(priority: .userInitiated, modelRetention: .whileInUse))
  try await analyzer.prepareToAnalyze(in: format)

  let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
  let resultsTask = Task { () throws -> [SpeechTranscriber.Result] in
    var results: [SpeechTranscriber.Result] = []
    for try await result in transcriber.results {
      results.append(result)
    }
    return results
  }
  let analysisTask = Task { try await analyzer.start(inputSequence: stream) }

  do {
    var offset = 0
    while offset < samples.count {
      try Task.checkCancellation()
      let count = min(bufferFrames, samples.count - offset)
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else {
        throw AppleSpeechError.failed("Apple Speech could not allocate an audio buffer")
      }
      buffer.frameLength = AVAudioFrameCount(count)
      guard let destination = buffer.int16ChannelData?[0] else {
        throw AppleSpeechError.failed("Apple Speech audio buffer has no Int16 storage")
      }
      for index in 0..<count {
        let value = samples[offset + index]
        let clamped = value.isNaN ? 0.0 : max(-1.0, min(1.0, value))
        destination[index] = Int16((clamped * 32767.0).rounded())
      }
      continuation.yield(AnalyzerInput(buffer: buffer))
      offset += count
    }
    continuation.finish()
    try await analysisTask.value
    try Task.checkCancellation()
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    let results = try await resultsTask.value
    return buildTranscript(results)
  } catch {
    continuation.finish()
    analysisTask.cancel()
    resultsTask.cancel()
    await analyzer.cancelAndFinishNow()
    throw mapError(error)
  }
}

private func buildTranscript(_ results: [SpeechTranscriber.Result]) -> AppleSpeechTranscript {
  var text = ""
  var runs: [AppleSpeechRun] = []
  var confidenceSum = 0.0
  var confidenceWeight = 0.0
  for result in results {
    let attributed = result.text
    text += String(attributed.characters)
    for run in attributed.runs {
      let runText = String(attributed[run.range].characters)
      if runText.isEmpty { continue }
      let range = run.audioTimeRange
      var startMs: Int32 = 0
      var endMs: Int32 = 0
      if let range {
        let start = (CMTimeGetSeconds(range.start) * 1000.0).rounded()
        let end = (CMTimeGetSeconds(range.end) * 1000.0).rounded()
        startMs = Int32(max(0.0, min(Double(Int32.max), start.isFinite ? start : 0.0)))
        endMs = Int32(max(0.0, min(Double(Int32.max), end.isFinite ? end : 0.0)))
      }
      runs.append(AppleSpeechRun(text: runText, startMs: startMs, endMs: endMs))
      if let confidence = run.transcriptionConfidence, confidence.isFinite {
        let weight = Double(max(1, runText.count))
        confidenceSum += confidence * weight
        confidenceWeight += weight
      }
    }
  }
  let confidence: Double? = confidenceWeight > 0 ? confidenceSum / confidenceWeight : nil
  return AppleSpeechTranscript(text: text, runs: runs, confidence: confidence)
}

// MARK: - C ABI used by the Node-API bridge

private final class RecognizerHandle {
  let core: RecognizerCore

  init(core: RecognizerCore) {
    self.core = core
  }
}

/// Owns the C strings handed to the bridge so accessors can return stable
/// `const char *` pointers until `apple_speech_transcript_free`.
private final class TranscriptBox {
  let text: String
  let runs: [AppleSpeechRun]
  let confidence: Double?
  let textC: UnsafeMutablePointer<CChar>?
  let runTextsC: [UnsafeMutablePointer<CChar>?]

  init(transcript: AppleSpeechTranscript) {
    self.text = transcript.text
    self.runs = transcript.runs
    self.confidence = transcript.confidence
    self.textC = cString(transcript.text)
    self.runTextsC = transcript.runs.map { cString($0.text) }
  }

  deinit {
    free(textC)
    for pointer in runTextsC {
      free(pointer)
    }
  }
}

@_cdecl("apple_speech_describe")
public func appleSpeechDescribe(_ outApiVersion: UnsafeMutablePointer<Int32>?,
                                _ outOsVersion: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?,
                                _ outOsBuild: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?) -> Int32 {
  outApiVersion?.pointee = appleSpeechApiVersion
  outOsVersion?.pointee = cString(operatingSystemVersion())
  outOsBuild?.pointee = cString(operatingSystemBuild())
  return appleSpeechStatusOK
}

@_cdecl("apple_speech_free")
public func appleSpeechFree(_ pointer: UnsafeMutableRawPointer?) {
  if let pointer {
    free(pointer)
  }
}

// Static, process-lifetime strings for status names. The bridge copies them
// into JavaScript strings immediately and never frees these pointers.
private func statusCodePointer(_ value: String) -> UnsafePointer<CChar>? {
  guard let pointer = cString(value) else { return nil }
  return UnsafePointer(pointer)
}

private let unsupportedOSCode = statusCodePointer("APPLE_SPEECH_UNSUPPORTED_OS")
private let localeUnavailableCode = statusCodePointer("APPLE_SPEECH_LOCALE_UNAVAILABLE")
private let timeoutCode = statusCodePointer("APPLE_SPEECH_TIMEOUT")
private let failedCode = statusCodePointer("APPLE_SPEECH_FAILED")

@_cdecl("apple_speech_status_code")
public func appleSpeechStatusCode(_ status: Int32) -> UnsafePointer<CChar>? {
  switch status {
  case appleSpeechStatusUnsupportedOS:
    return unsupportedOSCode
  case appleSpeechStatusLocaleUnavailable:
    return localeUnavailableCode
  case appleSpeechStatusTimeout:
    return timeoutCode
  default:
    return failedCode
  }
}

@_cdecl("apple_speech_recognizer_create")
public func appleSpeechRecognizerCreate(_ locale: UnsafePointer<CChar>?,
                                        _ outHandle: UnsafeMutablePointer<UnsafeMutableRawPointer?>?,
                                        _ outError: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?) -> Int32 {
  guard let locale, let identifier = String(validatingUTF8: locale), !identifier.isEmpty, identifier.count <= 128 else {
    outError?.pointee = cString("Apple Speech locale must be a non-empty ASCII identifier")
    return appleSpeechStatusFailed
  }
  let handle = RecognizerHandle(core: RecognizerCore(localeId: identifier))
  outHandle?.pointee = Unmanaged.passRetained(handle).toOpaque()
  return appleSpeechStatusOK
}

@_cdecl("apple_speech_recognizer_open")
public func appleSpeechRecognizerOpen(_ handle: UnsafeMutableRawPointer?,
                                      _ outError: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?) -> Int32 {
  guard let handle else {
    outError?.pointee = cString("Apple Speech recognizer handle is missing")
    return appleSpeechStatusFailed
  }
  let recognizer = Unmanaged<RecognizerHandle>.fromOpaque(handle).takeUnretainedValue()
  switch runBlocking({ try await recognizer.core.open() }) {
  case .success:
    return appleSpeechStatusOK
  case .failure(let error):
    outError?.pointee = cString(error.message)
    return error.status
  }
}

@_cdecl("apple_speech_recognizer_transcribe")
public func appleSpeechRecognizerTranscribe(_ handle: UnsafeMutableRawPointer?,
                                            _ samples: UnsafePointer<Float>?,
                                            _ sampleCount: Int,
                                            _ language: UnsafePointer<CChar>?,
                                            _ timeoutMs: Int32,
                                            _ outTranscript: UnsafeMutablePointer<UnsafeMutableRawPointer?>?,
                                            _ outError: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?) -> Int32 {
  guard let handle else {
    outError?.pointee = cString("Apple Speech recognizer handle is missing")
    return appleSpeechStatusFailed
  }
  guard let samples, sampleCount > 0 else {
    outError?.pointee = cString("Apple Speech samples must contain at least one frame")
    return appleSpeechStatusFailed
  }
  let recognizer = Unmanaged<RecognizerHandle>.fromOpaque(handle).takeUnretainedValue()
  let copy = Array(UnsafeBufferPointer(start: samples, count: sampleCount))
  let languageString = language.flatMap { String(validatingUTF8: $0) }
  switch runBlocking({ try await recognizer.core.transcribe(samples: copy, language: languageString, timeoutMs: timeoutMs) }) {
  case .success(let transcript):
    outTranscript?.pointee = Unmanaged.passRetained(TranscriptBox(transcript: transcript)).toOpaque()
    return appleSpeechStatusOK
  case .failure(let error):
    outError?.pointee = cString(error.message)
    return error.status
  }
}

@_cdecl("apple_speech_recognizer_close")
public func appleSpeechRecognizerClose(_ handle: UnsafeMutableRawPointer?,
                                       _ outError: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?) -> Int32 {
  guard let handle else {
    outError?.pointee = cString("Apple Speech recognizer handle is missing")
    return appleSpeechStatusFailed
  }
  let recognizer = Unmanaged<RecognizerHandle>.fromOpaque(handle).takeUnretainedValue()
  runBlockingVoid { await recognizer.core.close() }
  return appleSpeechStatusOK
}

@_cdecl("apple_speech_recognizer_destroy")
public func appleSpeechRecognizerDestroy(_ handle: UnsafeMutableRawPointer?) {
  guard let handle else { return }
  let recognizer = Unmanaged<RecognizerHandle>.fromOpaque(handle).takeRetainedValue()
  // Release a reservation that the caller never released. close() is idempotent.
  runBlockingVoid { await recognizer.core.close() }
}

private func transcriptBox(_ transcript: UnsafeMutableRawPointer?) -> TranscriptBox? {
  guard let transcript else { return nil }
  return Unmanaged<TranscriptBox>.fromOpaque(transcript).takeUnretainedValue()
}

@_cdecl("apple_speech_transcript_text")
public func appleSpeechTranscriptText(_ transcript: UnsafeMutableRawPointer?) -> UnsafePointer<CChar>? {
  guard let pointer = transcriptBox(transcript)?.textC else { return nil }
  return UnsafePointer(pointer)
}

@_cdecl("apple_speech_transcript_confidence")
public func appleSpeechTranscriptConfidence(_ transcript: UnsafeMutableRawPointer?) -> Double {
  return transcriptBox(transcript)?.confidence ?? Double.nan
}

@_cdecl("apple_speech_transcript_run_count")
public func appleSpeechTranscriptRunCount(_ transcript: UnsafeMutableRawPointer?) -> Int32 {
  return Int32(transcriptBox(transcript)?.runs.count ?? 0)
}

@_cdecl("apple_speech_transcript_run_text")
public func appleSpeechTranscriptRunText(_ transcript: UnsafeMutableRawPointer?, _ index: Int32) -> UnsafePointer<CChar>? {
  guard let box = transcriptBox(transcript), index >= 0, Int(index) < box.runTextsC.count,
        let pointer = box.runTextsC[Int(index)] else { return nil }
  return UnsafePointer(pointer)
}

@_cdecl("apple_speech_transcript_run_start_ms")
public func appleSpeechTranscriptRunStartMs(_ transcript: UnsafeMutableRawPointer?, _ index: Int32) -> Int32 {
  guard let box = transcriptBox(transcript), index >= 0, Int(index) < box.runs.count else { return 0 }
  return box.runs[Int(index)].startMs
}

@_cdecl("apple_speech_transcript_run_end_ms")
public func appleSpeechTranscriptRunEndMs(_ transcript: UnsafeMutableRawPointer?, _ index: Int32) -> Int32 {
  guard let box = transcriptBox(transcript), index >= 0, Int(index) < box.runs.count else { return 0 }
  return box.runs[Int(index)].endMs
}

@_cdecl("apple_speech_transcript_free")
public func appleSpeechTranscriptFree(_ transcript: UnsafeMutableRawPointer?) {
  guard let transcript else { return }
  Unmanaged<TranscriptBox>.fromOpaque(transcript).release()
}
