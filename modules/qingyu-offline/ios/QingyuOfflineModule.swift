import ExpoModulesCore
import Foundation
import Network
import AVFoundation
import VideoToolbox

// AVPlayer 的 HLS 加载器需要 HTTP。每次打开只暴露该集的本地清单与媒体分段，
// 仅监听回环地址，随机路径随播放会话销毁。服务端没有网络转发能力。
public final class QingyuOfflineModule: Module {
  private let queue = DispatchQueue(label: "com.lumitalk.offline.playback")
  private var sessions = [String: PlaylistSession]()

  public func definition() -> ModuleDefinition {
    Name("QingyuOffline")

    AsyncFunction("supportsVideoAsync") { (codec: String, width: Int, height: Int, fps: Double) -> Bool in
      guard min(width, height) > 0, max(width, height) <= 4096, fps > 0, fps <= 60 else { return false }
      let type: CMVideoCodecType
      switch codec.prefix(4).lowercased() {
      case "avc1", "avc3": type = kCMVideoCodecType_H264
      case "hvc1", "hev1": type = kCMVideoCodecType_HEVC
      case "av01": type = 0x61763031 // 'av01'
      default: return false
      }
      return VTIsHardwareDecodeSupported(type) &&
        AVURLAsset.isPlayableExtendedMIMEType("video/mp4; codecs=\"\(codec)\"")
    }

    AsyncFunction("excludeFromBackupAsync") { () throws -> Void in
      guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
      else { throw CocoaError(.fileNoSuchFile) }
      var folder = documents.resolvingSymlinksInPath().appendingPathComponent("offline-media-v1", isDirectory: true)
      guard folder.resolvingSymlinksInPath().path == folder.path else { throw CocoaError(.fileReadInvalidFileName) }
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try folder.setResourceValues(values)
    }

    AsyncFunction("openAsync") { (id: String, promise: Promise) in
      self.queue.async {
        do {
          let session = try PlaylistSession(id: id, queue: self.queue)
          let token = session.token
          self.sessions[token] = session
          session.start { url in
            if let url {
              promise.resolve(url)
            } else {
              self.sessions.removeValue(forKey: token)?.close()
              promise.reject("ERR_OFFLINE_LISTENER", "无法打开本机播放服务。")
            }
          }
        } catch {
          promise.reject("ERR_OFFLINE_PLAYLIST", "离线文件已丢失或不完整，请重新下载。")
        }
      }
    }

    AsyncFunction("closeAsync") { (url: String, promise: Promise) in
      self.queue.async {
        if let token = URL(string: url)?.pathComponents.dropFirst().first {
          self.sessions.removeValue(forKey: token)?.close()
        }
        promise.resolve(nil)
      }
    }

    OnDestroy {
      self.queue.async {
        for session in self.sessions.values { session.close() }
        self.sessions.removeAll()
      }
    }
  }
}

private final class PlaylistSession {
  let token = UUID().uuidString
  private let directory: URL
  private let listener: NWListener
  private let queue: DispatchQueue
  private var connections = [ObjectIdentifier: NWConnection]()
  private var completion: ((String?) -> Void)?
  private var closed = false

  init(id: String, queue: DispatchQueue) throws {
    guard id.range(of: #"^d[a-z0-9]{8,48}\z"#, options: .regularExpression) != nil,
          let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    else { throw CocoaError(.fileReadInvalidFileName) }
    let folder = documents.resolvingSymlinksInPath().appendingPathComponent("offline-media-v1")
      .appendingPathComponent(id, isDirectory: true)
    guard folder.resolvingSymlinksInPath().path == folder.path,
          FileManager.default.fileExists(atPath: folder.appendingPathComponent("complete.json").path),
          FileManager.default.fileExists(atPath: folder.appendingPathComponent("index.m3u8").path)
    else { throw CocoaError(.fileReadNoSuchFile) }
    self.directory = folder
    self.queue = queue
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    listener = try NWListener(using: parameters)
  }

  func start(_ completion: @escaping (String?) -> Void) {
    self.completion = completion
    listener.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        if let port = self.listener.port {
          self.finish("http://127.0.0.1:\(port.rawValue)/\(self.token)/index.m3u8")
        } else { self.finish(nil) }
      case .failed, .cancelled:
        self.finish(nil)
      default: break
      }
    }
    listener.newConnectionHandler = { [weak self] client in
      guard let self, !self.closed, self.connections.count < 32 else { client.cancel(); return }
      let key = ObjectIdentifier(client)
      self.connections[key] = client
      client.stateUpdateHandler = { [weak self] state in
        switch state {
        case .failed, .cancelled: self?.connections.removeValue(forKey: key)
        default: break
        }
      }
      client.start(queue: self.queue)
      self.receive(client, Data())
      self.queue.asyncAfter(deadline: .now() + 30) { [weak client] in client?.cancel() }
    }
    listener.start(queue: queue)
    queue.asyncAfter(deadline: .now() + 5) { [weak self] in self?.finish(nil) }
  }

  private func finish(_ url: String?) {
    let action = completion
    completion = nil
    action?(url)
  }

  func close() {
    guard !closed else { return }
    closed = true
    finish(nil)
    listener.cancel()
    for client in connections.values { client.cancel() }
    connections.removeAll()
  }

  private func receive(_ client: NWConnection, _ prior: Data) {
    client.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, done, error in
      guard let self, !self.closed, let data, error == nil, prior.count + data.count <= 16384
      else { client.cancel(); return }
      let buffer = prior + data
      if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
        self.respond(client, header: String(decoding: buffer[..<end.lowerBound], as: UTF8.self))
      } else if done { client.cancel() }
      else { self.receive(client, buffer) }
    }
  }

  private func reject(_ client: NWConnection, status: String = "404 Not Found", extra: String = "") {
    let header = "HTTP/1.1 \(status)\r\n\(extra)Content-Length: 0\r\nConnection: close\r\n\r\n"
    client.send(content: Data(header.utf8), completion: .contentProcessed { _ in client.cancel() })
  }

  private func respond(_ client: NWConnection, header: String) {
    let lines = header.components(separatedBy: "\r\n")
    let request = lines[0].split(separator: " ")
    let prefix = "/\(token)/"
    guard request.count == 3, request[0] == "GET" || request[0] == "HEAD",
          request[1].hasPrefix(prefix) else { reject(client); return }
    let name = String(request[1].dropFirst(prefix.count))
    guard name.range(of: #"^(?:(?:index|track\d+)\.m3u8|s\d+\.(?:ts|m4s|mp4|aac|mp3))\z"#,
                     options: .regularExpression) != nil else { reject(client); return }
    let file = directory.appendingPathComponent(name)
    guard file.resolvingSymlinksInPath().path == file.path,
          let data = try? Data(contentsOf: file, options: .mappedIfSafe), !data.isEmpty
    else { reject(client); return }
    var range = 0..<data.count
    var status = "200 OK"
    var extra = ""
    if let line = lines.first(where: { $0.lowercased().hasPrefix("range:") }) {
      let value = line.dropFirst(6).trimmingCharacters(in: .whitespaces).lowercased()
      guard let requested = Self.byteRange(value, size: data.count) else {
        reject(client, status: "416 Range Not Satisfiable", extra: "Content-Range: bytes */\(data.count)\r\n")
        return
      }
      range = requested
      status = "206 Partial Content"
      extra = "Content-Range: bytes \(range.lowerBound)-\(range.upperBound - 1)/\(data.count)\r\n"
    }
    let contentType = ["m3u8": "application/vnd.apple.mpegurl", "ts": "video/mp2t",
                       "aac": "audio/aac", "mp3": "audio/mpeg"][file.pathExtension] ?? "video/mp4"
    let headers = "HTTP/1.1 \(status)\r\nContent-Type: \(contentType)\r\nAccept-Ranges: bytes\r\n" +
      "\(extra)Content-Length: \(range.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
    client.send(content: Data(headers.utf8), completion: .contentProcessed { error in
      guard error == nil, request[0] == "GET" else { client.cancel(); return }
      client.send(content: data[range], completion: .contentProcessed { _ in client.cancel() })
    })
  }

  private static func byteRange(_ value: String, size: Int) -> Range<Int>? {
    guard value.hasPrefix("bytes=") else { return nil }
    let parts = value.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
    guard parts.count == 2 else { return nil }
    if parts[0].isEmpty {
      guard let suffix = Int(parts[1]), suffix > 0 else { return nil }
      return (size - min(suffix, size))..<size
    }
    guard let start = Int(parts[0]), start >= 0, start < size else { return nil }
    if parts[1].isEmpty { return start..<size }
    guard let end = Int(parts[1]), end >= start else { return nil }
    return start..<(min(end, size - 1) + 1)
  }
}
