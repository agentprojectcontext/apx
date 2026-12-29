import AVFoundation
import ExpoModulesCore
import Speech

public final class ApxDictationModule: Module {
  private var active: Int?
  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var recognizer: SFSpeechRecognizer?
  private var ownsAudio = false

  public func definition() -> ModuleDefinition {
    Name("ApxDictation")
    Events("words")
    AsyncFunction("start") { (session: Int, promise: Promise) in
      guard self.active == nil else { promise.resolve("busy"); return }
      guard let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition else {
        promise.resolve("unavailable"); return
      }
      self.active = session
      SFSpeechRecognizer.requestAuthorization { status in
        DispatchQueue.main.async {
          guard self.active == session else { promise.resolve("cancelled"); return }
          guard status == .authorized else {
            self.close()
            promise.resolve("denied")
            return
          }
          promise.resolve(self.listen(recognizer, session))
        }
      }
    }.runOnQueue(.main)
    AsyncFunction("stop") { (session: Int) in
      guard self.active == session else { return }
      self.stopInput()
      self.request?.endAudio()
    }.runOnQueue(.main)
    AsyncFunction("cancel") { (session: Int) in
      if self.active == session { self.close() }
    }.runOnQueue(.main)
    OnDestroy { DispatchQueue.main.async { self.close() } }
  }

  private func listen(_ recognizer: SFSpeechRecognizer, _ session: Int) -> String {
    guard recognizer.isAvailable else { close(); return "unavailable" }
    let audio = AVAudioSession.sharedInstance()
    do {
      try audio.setCategory(.record, mode: .measurement)
      try audio.setActive(true)
      ownsAudio = true
      let engine = AVAudioEngine()
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else { close(); return "unavailable" }
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.requiresOnDeviceRecognition = true
      request.shouldReportPartialResults = true
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
      self.engine = engine
      self.request = request
      self.recognizer = recognizer
      task = recognizer.recognitionTask(with: request) { [weak self] result, error in
        DispatchQueue.main.async {
          guard let self, self.active == session else { return }
          let text = result?.bestTranscription.formattedString ?? ""
          if result?.isFinal == true { self.end(session, "final", text) }
          else if error != nil { self.end(session, "error", "") }
          else if result != nil { self.words(session, "partial", text) }
        }
      }
      engine.prepare()
      try engine.start()
      return "started"
    } catch {
      close()
      return "unavailable"
    }
  }

  private func words(_ session: Int, _ state: String, _ text: String) {
    sendEvent("words", ["session": session, "state": state, "text": text])
  }

  private func end(_ session: Int, _ state: String, _ text: String) {
    words(session, state, text)
    close()
  }

  private func stopInput() {
    guard let engine else { return }
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    self.engine = nil
  }

  private func close() {
    active = nil
    stopInput()
    task?.cancel()
    task = nil
    request = nil
    recognizer = nil
    if ownsAudio {
      ownsAudio = false
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
  }
}
