import AVFoundation
import Foundation
import Speech

private let maximumRecordingMs: Int64 = 10 * 60 * 1_000

private struct Command: Decodable {
  let type: String
  let locale: String?
}

private struct Event: Encodable {
  let type: String
  let status: String?
  let locale: String?
  let elapsedMs: Int64?
  let code: String?
  let message: String?
  let text: String?
  let durationMs: Int64?

  init(type: String, status: String? = nil, locale: String? = nil,
       elapsedMs: Int64? = nil, code: String? = nil, message: String? = nil,
       text: String? = nil, durationMs: Int64? = nil) {
    self.type = type
    self.status = status
    self.locale = locale
    self.elapsedMs = elapsedMs
    self.code = code
    self.message = message
    self.text = text
    self.durationMs = durationMs
  }
}

private func emit(_ event: Event) {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.sortedKeys]
  guard let data = try? encoder.encode(event),
        let line = String(data: data, encoding: .utf8) else { return }
  FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

@MainActor
private final class SpeechHelper {
  private let engine = AVAudioEngine()
  private var locale = "zh-CN"
  private var recognizer: SFSpeechRecognizer?
  private var recognitionTask: SFSpeechRecognitionTask?
  private var audioFile: AVAudioFile?
  private var audioURL: URL?
  private var startedAt: Date?
  private var isRecording = false
  private var isTranscribing = false
  private var durationMs: Int64 = 0
  private var progressTask: Task<Void, Never>?
  private var limitTask: Task<Void, Never>?
  private var shutdownContinuation: CheckedContinuation<Void, Never>?
  private var stopping = false

  func run() async {
    emit(Event(type: "ready"))
    let reader = Task.detached {
      while let line = readLine() {
        guard let data = line.data(using: .utf8),
              let command = try? JSONDecoder().decode(Command.self, from: data) else { continue }
        await self.handle(command)
      }
      await self.cancel()
    }
    await withCheckedContinuation { continuation in
      shutdownContinuation = continuation
    }
    reader.cancel()
  }

  func cancel() async {
    guard !stopping else { return }
    stopping = true
    progressTask?.cancel()
    limitTask?.cancel()
    recognitionTask?.cancel()
    recognitionTask = nil
    stopEngine()
    removeAudio()
    audioFile = nil
    recognizer = nil
    emit(Event(type: "cancelled", locale: locale))
    shutdown()
  }

  func dispose() async {
    await cancel()
  }

  private func handle(_ command: Command) async {
    switch command.type {
    case "start":
      guard !isRecording, !isTranscribing, !stopping else {
        emit(Event(type: "error", code: "audio_failed", message: "A recording is already active."))
        return
      }
      stopping = false
      locale = command.locale == "en-US" ? "en-US" : "zh-CN"
      do {
        try await start(locale: locale)
      } catch let failure as SpeechFailure {
        fail(failure)
      } catch {
        fail(SpeechFailure(code: "audio_failed", message: error.localizedDescription))
      }
    case "stop":
      guard isRecording else {
        emit(Event(type: "error", code: "audio_failed", message: "No recording is active."))
        return
      }
      stopRecording()
    case "cancel", "dispose":
      if command.type == "dispose" {
        await dispose()
      } else {
        await cancel()
      }
    default:
      break
    }
  }

  private func start(locale requestedLocale: String) async throws {
    emit(Event(type: "state", status: "requesting", locale: locale, elapsedMs: 0))
    let microphoneGranted = await AVCaptureDevice.requestAccess(for: .audio)
    guard microphoneGranted else {
      throw SpeechFailure(code: "microphone_denied", message: "Microphone access is denied. Allow it in System Settings > Privacy & Security > Microphone.")
    }
    let speechGranted = await withCheckedContinuation { continuation in
      SFSpeechRecognizer.requestAuthorization { status in
        continuation.resume(returning: status == .authorized)
      }
    }
    guard speechGranted else {
      throw SpeechFailure(code: "speech_denied", message: "Speech recognition access is denied. Allow it in System Settings > Privacy & Security > Speech Recognition.")
    }
    guard let speechRecognizer = SFSpeechRecognizer(locale: Locale(identifier: requestedLocale)) else {
      throw SpeechFailure(code: "recognizer_unavailable", message: "Speech recognition is unavailable for this language.")
    }
    guard speechRecognizer.isAvailable else {
      throw SpeechFailure(code: "recognizer_unavailable", message: "Speech recognition is currently unavailable.")
    }
    if #available(macOS 13.0, *) {
      guard speechRecognizer.supportsOnDeviceRecognition else {
        throw SpeechFailure(code: "offline_unavailable", message: "On-device speech recognition is unavailable for this language. No audio was sent to a cloud service.")
      }
    }
    recognizer = speechRecognizer

    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent("astra-speech-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
    let url = directory.appendingPathComponent("recording.wav")
    audioURL = url
    do {
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        throw SpeechFailure(code: "audio_failed", message: "No usable microphone input is available.")
      }
      audioFile = try AVAudioFile(forWriting: url, settings: format.settings)
      input.installTap(onBus: 0, bufferSize: 4_096, format: format) { [weak self] buffer, _ in
        // AVAudioFile is thread-safe; the callback never waits on the main actor.
        try? self?.audioFile?.write(from: buffer)
      }
      engine.prepare()
      try engine.start()
    } catch {
      removeAudio()
      throw SpeechFailure(code: "audio_failed", message: "Unable to start microphone recording: \(error.localizedDescription)")
    }
    isRecording = true
    startedAt = Date()
    emit(Event(type: "recording", status: "recording", locale: locale, elapsedMs: 0))
    progressTask = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 250_000_000)
        guard let self, self.isRecording, let started = self.startedAt else { return }
        self.emitProgress(started)
      }
    }
    limitTask = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(maximumRecordingMs) * 1_000_000)
      guard let self, self.isRecording, !Task.isCancelled else { return }
      self.stopRecording()
      self.fail(SpeechFailure(code: "timeout", message: "The maximum recording time of 10 minutes was reached."))
    }
  }

  private func stopRecording() {
    guard isRecording else { return }
    isRecording = false
    durationMs = startedAt.map { Int64(Date().timeIntervalSince($0) * 1_000) } ?? 0
    stopEngine()
    guard let url = audioURL else {
      fail(SpeechFailure(code: "audio_failed", message: "The recording file is missing."))
      return
    }
    isTranscribing = true
    emit(Event(type: "state", status: "transcribing", locale: locale, elapsedMs: durationMs))
    guard let recognizer else {
      fail(SpeechFailure(code: "recognizer_unavailable", message: "Speech recognition is unavailable."))
      return
    }
    let request = SFSpeechURLRecognitionRequest(url: url)
    request.shouldReportPartialResults = false
    request.taskHint = .dictation
    if #available(macOS 13.0, *) {
      request.requiresOnDeviceRecognition = true
    }
    recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
      Task { @MainActor in
        guard let self else { return }
        if let result, result.isFinal {
          let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
          self.recognitionTask = nil
          if text.isEmpty {
            self.fail(SpeechFailure(code: "empty_transcript", message: "No speech was recognized."))
          } else {
            emit(Event(type: "result", text: text, durationMs: self.durationMs))
            self.removeAudio()
            self.recognizer = nil
            self.shutdown()
          }
        } else if let error {
          self.recognitionTask = nil
          self.fail(SpeechFailure(code: normalize(error), message: error.localizedDescription))
        }
      }
    }
  }

  private func stopEngine() {
    if engine.isRunning { engine.stop() }
    engine.inputNode.removeTap(onBus: 0)
    if #available(macOS 15.0, *) {
      if let file = audioFile { file.close() }
    }
    audioFile = nil
  }

  private func emitProgress(_ started: Date) {
    let elapsed = min(maximumRecordingMs, Int64(Date().timeIntervalSince(started) * 1_000))
    emit(Event(type: "state", status: "recording", locale: locale, elapsedMs: elapsed))
  }

  private func fail(_ failure: SpeechFailure) {
    guard !stopping else { return }
    stopping = true
    progressTask?.cancel()
    limitTask?.cancel()
    recognitionTask?.cancel()
    recognitionTask = nil
    isRecording = false
    isTranscribing = false
    stopEngine()
    removeAudio()
    recognizer = nil
    emit(Event(type: "error", status: "error", locale: locale,
               elapsedMs: durationMs, code: failure.code, message: failure.message))
    shutdown()
  }

  private func removeAudio() {
    if let audioURL { try? FileManager.default.removeItem(at: audioURL.deletingLastPathComponent()) }
    audioURL = nil
  }

  private func shutdown() {
    shutdownContinuation?.resume()
    shutdownContinuation = nil
  }
}

private struct SpeechFailure: Error {
  let code: String
  let message: String
}

private func normalize(_ error: Error) -> String {
  let nsError = error as NSError
  if nsError.domain == "NSPOSIXErrorDomain" && nsError.code == Int(ENOSPC) { return "audio_failed" }
  if nsError.localizedDescription.localizedCaseInsensitiveContains("on-device") ||
      nsError.localizedDescription.localizedCaseInsensitiveContains("on device") { return "offline_unavailable" }
  return "recognizer_unavailable"
}

private let helper = SpeechHelper()
let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
signal(SIGTERM, SIG_IGN)
termination.setEventHandler {
  Task { @MainActor in await helper.cancel() }
}
termination.resume()
let interruption = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
signal(SIGINT, SIG_IGN)
interruption.setEventHandler {
  Task { @MainActor in await helper.cancel() }
}
interruption.resume()
await helper.run()
