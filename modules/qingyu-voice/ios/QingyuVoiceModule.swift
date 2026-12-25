import AVFoundation
import UIKit
import ExpoModulesCore

private enum VoiceFailure: Error {
  case unavailable
  case invalidFormat
}

public final class QingyuVoiceModule: Module {
  private let audio = DispatchQueue(label: "com.lumitalk.voice", qos: .userInitiated)
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var observer: NSObjectProtocol?
  private var routeObserver: NSObjectProtocol?
  private var graphObserver: NSObjectProtocol?
  private var canSwitch = false
  private var activeId = 0
  private var capturing = false
  private var reconfiguring = false
  private var foreground = true
  private var epoch = 0
  private var queuedSamples = 0
  private var originalSession: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private var savedBrightness: CGFloat?
  private let playbackFormat = AVAudioFormat(standardFormatWithSampleRate: 24_000, channels: 1)!

  public func definition() -> ModuleDefinition {
    Name("QingyuVoice")
    Events("onPcm", "onAudioFailure", "onOutputChange")

    // Only installed Apple enhanced voices. Do not allow third-party extensions
    // or silently fall back to the default language for a local-only passage.
    AsyncFunction("localVoiceIds") { () -> [String] in
      AVSpeechSynthesisVoice.speechVoices()
        .filter { voice in
          let lang = voice.language.lowercased()
          return voice.identifier.hasPrefix("com.apple.") &&
            (lang.hasPrefix("zh-") || lang.hasPrefix("cmn-")) &&
            voice.quality.rawValue >= AVSpeechSynthesisVoiceQuality.enhanced.rawValue
        }
        .sorted { $0.quality.rawValue > $1.quality.rawValue }
        .map { $0.identifier }
    }

    AsyncFunction("getWindowBrightness") { () -> Double in
      let level: CGFloat = Thread.isMainThread
        ? UIScreen.main.brightness
        : DispatchQueue.main.sync { UIScreen.main.brightness }
      return Double(max(0.08, min(1.0, level)))
    }

    AsyncFunction("setWindowBrightness") { (value: Double) -> Bool in
      let clamped = CGFloat(max(0.08, min(1.0, value)))
      DispatchQueue.main.async {
        if self.savedBrightness == nil {
          self.savedBrightness = UIScreen.main.brightness
        }
        UIScreen.main.brightness = clamped
      }
      return true
    }

    AsyncFunction("resetWindowBrightness") { () -> Bool in
      DispatchQueue.main.async {
        if let prev = self.savedBrightness {
          UIScreen.main.brightness = prev
          self.savedBrightness = nil
        }
      }
      return true
    }

    AsyncFunction("startInput") { (id: Int) in
      // Expo serializes these operations on a worker queue. Read UIKit before
      // acquiring the audio queue, without moving audio startup onto the UI thread.
      let phone = Thread.isMainThread
        ? UIDevice.current.userInterfaceIdiom == .phone
        : DispatchQueue.main.sync { UIDevice.current.userInterfaceIdiom == .phone }
      try self.audio.sync {
        self.canSwitch = phone
        guard self.foreground else { throw VoiceFailure.unavailable }
        do {
          self.stopInput()
          self.activeId = id
          try self.openSession()
          try self.attachMic(id: id)
          self.reportRoute()
        } catch {
          self.releaseSession()
          throw error
        }
      }
    }
    AsyncFunction("stopInput") { (id: Int) in
      self.audio.sync {
        if self.activeId == id { self.stopInput() }
      }
    }
    AsyncFunction("setSpeaker") { (id: Int, enabled: Bool) -> Bool in
      self.audio.sync {
        guard self.activeId == id, self.outputRoute() != "system" else { return false }
        do {
          try AVAudioSession.sharedInstance().overrideOutputAudioPort(enabled ? .speaker : .none)
          self.reportRoute()
          return true
        } catch {
          return false
        }
      }
    }
    Function("enqueue") { (id: Int, encoded: String) in
      self.audio.async {
        guard self.activeId == id else { return }
        self.play(encoded)
      }
    }
    Function("interrupt") { (id: Int) in
      self.audio.async {
        if self.activeId == id { self.clearPlayback() }
      }
    }
    AsyncFunction("close") { (id: Int) in
      self.audio.sync {
        if self.activeId == id { self.releaseSession() }
      }
    }
    OnAppEntersBackground {
      self.audio.sync {
        self.foreground = false
        self.fail("BACKGROUND")
      }
    }
    OnAppEntersForeground { self.audio.sync { self.foreground = true } }
    OnDestroy { self.audio.sync { self.releaseSession() } }
  }

  private func outputRoute() -> String {
    guard canSwitch else { return "system" }
    switch AVAudioSession.sharedInstance().currentRoute.outputs.first?.portType {
    case .builtInReceiver: return "receiver"
    case .builtInSpeaker: return "speaker"
    default: return "system"
    }
  }

  private func reportRoute() {
    guard activeId != 0 else { return }
    sendEvent("onOutputChange", ["id": activeId, "data": outputRoute()])
  }

  private func openSession() throws {
    if engine?.isRunning == true { return }
    guard engine == nil else { throw VoiceFailure.unavailable }
    let session = AVAudioSession.sharedInstance()
    originalSession = (session.category, session.mode, session.categoryOptions)
    try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth])
    try session.setActive(true)
    // A temporary override yields to plugged-in headsets and Bluetooth.
    if outputRoute() == "receiver" { try? session.overrideOutputAudioPort(.speaker) }
    let graph = AVAudioEngine()
    engine = graph
    // Voice processing runs echo cancellation in the same graph as the speaker.
    try graph.inputNode.setVoiceProcessingEnabled(true)
    let speaker = AVAudioPlayerNode()
    player = speaker
    graph.attach(speaker)
    graph.connect(speaker, to: graph.mainMixerNode, format: playbackFormat)
    routeObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification, object: session, queue: nil
    ) { [weak self, weak graph] _ in
      self?.audio.async { [weak self, weak graph] in
        guard let self, let graph, self.engine === graph else { return }
        self.reportRoute()
      }
    }
    graphObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: graph, queue: nil
    ) { [weak self, weak graph] _ in
      self?.audio.async { [weak self, weak graph] in
        guard let self, let graph, self.engine === graph, !graph.isRunning else { return }
        // A change in headset sample rate can stop the graph. Keep mute intact.
        self.reconfiguring = true
        let resumeInput = self.capturing
        self.stopInput()
        self.clearPlayback()
        do {
          if resumeInput { try self.attachMic(id: self.activeId) }
          else { try graph.start() }
          self.reconfiguring = false
          self.reportRoute()
        } catch {
          self.reconfiguring = false
          self.fail("INTERRUPTED")
        }
      }
    }
    observer = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: session, queue: nil
    ) { [weak self, weak graph] note in
      guard let kind = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            kind == AVAudioSession.InterruptionType.began.rawValue else { return }
      self?.audio.async { [weak self, weak graph] in
        guard let self, let graph, self.engine === graph else { return }
        self.fail("INTERRUPTED")
      }
    }
  }

  private func attachMic(id: Int) throws {
    guard let graph = engine else { throw VoiceFailure.unavailable }
    let mic = graph.inputNode
    let source = mic.outputFormat(forBus: 0)
    guard source.sampleRate > 0, source.channelCount > 0,
          let pcm = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: false),
          let converter = AVAudioConverter(from: source, to: pcm) else { throw VoiceFailure.invalidFormat }
    mic.isVoiceProcessingInputMuted = false
    mic.installTap(onBus: 0, bufferSize: 1024, format: source) { [weak self] buffer, _ in
      let frames = AVAudioFrameCount(ceil(Double(buffer.frameLength) * 16_000 / source.sampleRate)) + 32
      guard let output = AVAudioPCMBuffer(pcmFormat: pcm, frameCapacity: frames) else { return }
      var hasData = true
      var error: NSError?
      let status = converter.convert(to: output, error: &error) { _, flag in
        if hasData {
          hasData = false
          flag.pointee = .haveData
          return buffer
        }
        flag.pointee = .noDataNow
        return nil
      }
      if status == .error {
        self?.audio.async { [weak self] in
          if self?.activeId == id { self?.fail("CAPTURE") }
        }
        return
      }
      guard output.frameLength > 0, let samples = output.int16ChannelData else { return }
      let data = Data(bytes: samples[0], count: Int(output.frameLength) * 2)
      self?.audio.async { [weak self] in
        guard let self, self.capturing, self.activeId == id else { return }
        self.sendEvent("onPcm", ["id": id, "data": data.base64EncodedString()])
      }
    }
    capturing = true
    if !graph.isRunning {
      graph.prepare()
      try graph.start()
    }
  }

  private func play(_ encoded: String) {
    if reconfiguring || (engine != nil && engine?.isRunning != true) {
      return
    }
    guard let player, engine?.isRunning == true,
          let data = Data(base64Encoded: encoded), data.count > 0, data.count.isMultiple(of: 2),
          queuedSamples + data.count / 2 <= 24_000 * 120,
          let buffer = AVAudioPCMBuffer(pcmFormat: playbackFormat, frameCapacity: AVAudioFrameCount(data.count / 2)),
          let channel = buffer.floatChannelData?[0] else {
      fail("PLAYBACK")
      return
    }
    let samples = data.count / 2
    buffer.frameLength = AVAudioFrameCount(samples)
    data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
      for i in 0..<samples {
        let sample = bytes.loadUnaligned(fromByteOffset: i * 2, as: Int16.self)
        channel[i] = Float(Int16(littleEndian: sample)) / 32768
      }
    }
    let generation = epoch
    queuedSamples += samples
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      self?.audio.async { [weak self] in
        guard let self, self.epoch == generation else { return }
        self.queuedSamples -= samples
      }
    }
    if !player.isPlaying { player.play() }
  }

  private func clearPlayback() {
    epoch += 1
    queuedSamples = 0
    player?.stop()
  }

  private func stopInput() {
    guard capturing else { return }
    capturing = false
    engine?.inputNode.removeTap(onBus: 0)
    engine?.inputNode.isVoiceProcessingInputMuted = true
  }

  private func releaseSession() {
    activeId = 0
    reconfiguring = false
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    if let routeObserver { NotificationCenter.default.removeObserver(routeObserver) }
    if let graphObserver { NotificationCenter.default.removeObserver(graphObserver) }
    routeObserver = nil
    graphObserver = nil
    stopInput()
    clearPlayback()
    engine?.stop()
    player = nil
    engine = nil
    if let (category, mode, options) = originalSession {
      let session = AVAudioSession.sharedInstance()
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      try? session.setCategory(category, mode: mode, options: options)
      originalSession = nil
    }
  }

  private func fail(_ code: String) {
    let id = activeId
    guard id != 0 else { return }
    releaseSession()
    sendEvent("onAudioFailure", ["id": id, "code": code])
  }
}
