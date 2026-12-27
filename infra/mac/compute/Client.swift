import AppKit
import CryptoKit
import Security
import SwiftUI

// Среда задаётся при сборке, ключи и разрешения не переносим между средами.
#if LOCAL_COMPUTE
let serverName = "Локальный стенд"
let origin = "http://localhost:8080"
#else
let serverName = "testmatica.ru"
let origin = "https://testmatica.ru"
#endif
let modelName = "qwen2.5vl:7b"
typealias Object = [String: Any]

enum Failure: Error { case disconnected, invalid, engine, denied, storage }

struct Keys {
  static var query: Object {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "ru.testmatica.analysis",
      kSecAttrAccount as String: origin,
    ]
  }
  static func read() -> String? {
    var q = query
    q[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let bytes = item as? Data
    else { return nil }
    return String(data: bytes, encoding: .utf8)
  }
  static func create() throws -> String {
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
      throw Failure.storage
    }
    let secret = Data(bytes).base64EncodedString()
    var q = query
    q[kSecValueData as String] = Data(secret.utf8)
    q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw Failure.storage }
    return secret
  }
}

final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

@MainActor
final class LocalEngine {
  var process: Process?
  var host = ""
  var loaded = false

  func stop() {
    if let p = process, p.isRunning { p.terminate() }
    process = nil
    loaded = false
  }

  func start(download: Bool) async throws {
    if process?.isRunning == true && loaded { return }
    stop()
    let p = Process()
    let address = "127.0.0.1:\(Int.random(in:49152...65534))"
    host = "http://" + address
    p.executableURL = Bundle.main.resourceURL!.appendingPathComponent("engine/ollama")
    p.arguments = ["serve"]
    p.environment = [
      "HOME": FileManager.default.homeDirectoryForCurrentUser.path, "OLLAMA_HOST": address,
      "OLLAMA_NO_CLOUD": "1", "OLLAMA_NUM_PARALLEL": "1", "OLLAMA_CONTEXT_LENGTH": "8192",
      "OLLAMA_MAX_LOADED_MODELS": "1", "OLLAMA_KEEP_ALIVE": "2m",
    ]
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    try p.run()
    process = p
    for _ in 0..<80 {
      try await Task.sleep(nanoseconds: 250_000_000)
      guard p.isRunning else { throw Failure.engine }
      guard let data = try? await Network.send(host + "/api/tags"),
        let info = try JSONSerialization.jsonObject(with: data) as? Object,
        let models = info["models"] as? [Object]
      else { continue }
      if !models.contains(where: { $0["name"] as? String == modelName }) {
        guard download else { throw Failure.engine }
        let pull = try await Network.send(
          host + "/api/pull", ["model": modelName, "stream": false], timeout: 3600)
        guard let result = try JSONSerialization.jsonObject(with: pull) as? Object,
          result["status"] as? String == "success"
        else { throw Failure.engine }
      }
      loaded = true
      return
    }
    throw Failure.engine
  }

  func profile(_ job: ProfileJob) async throws -> Object {
    guard process?.isRunning == true else { throw Failure.engine }
    let answer = try await Network.send(host + "/api/chat", job.input(), timeout: 150)
    guard let result = try JSONSerialization.jsonObject(with: answer) as? Object,
      result["done_reason"] as? String == "stop",
      let content = (result["message"] as? Object)?["content"] as? String
    else { throw Failure.invalid }
    return try job.submission(Data(content.utf8))
  }

  func infer(_ data: Data) async throws -> String {
    guard process?.isRunning == true,
      let obj = try JSONSerialization.jsonObject(with: data) as? Object,
      let messages = obj["messages"] as? [Object], messages.count == 2,
      let instructions = messages[0]["content"] as? String,
      let parts = messages[1]["content"] as? [Object], parts.count == 2,
      let text = parts[0]["text"] as? String,
      let image = (parts[1]["image_url"] as? Object)?["url"] as? String,
      image.hasPrefix("data:image/jpeg;base64,"),
      let format = (obj["response_format"] as? Object)?["json_schema"] as? Object,
      let schema = format["schema"] as? Object
    else { throw Failure.invalid }
    let input: [Object] = [
      ["role": "system", "content": instructions],
      [
        "role": "user", "content": text,
        "images": [String(image.dropFirst("data:image/jpeg;base64,".count))],
      ],
    ]
    let answer = try await Network.send(
      host + "/api/chat",
      [
        "model": modelName, "messages": input,
        "stream": false, "format": schema, "options": ["temperature": 0, "num_predict": min(512, max(256, obj["max_tokens"] as? Int ?? 256))],
      ], timeout: 180)
    guard let result = try JSONSerialization.jsonObject(with: answer) as? Object,
      result["done_reason"] as? String == "stop",
      let content = (result["message"] as? Object)?["content"] as? String
    else { throw Failure.invalid }
    guard obj["screen_evidence"] as? Int == 1,
      let jpeg = Data(base64Encoded: String(image.dropFirst("data:image/jpeg;base64,".count)))
    else { return content }
    let verify = obj["verify_number"] as? Bool
    return await Task.detached(priority: .utility) {
      ScreenEvidence.check(content, jpeg: jpeg, task: text, verify: verify)
    }.value
  }
}

@MainActor
enum Network {
  static let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.connectionProxyDictionary = [:]
    return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
  }()
  static func send(
    _ address: String, _ body: Object? = nil, key: String? = nil, timeout: Double = 35
  ) async throws -> Data {
    guard let url = URL(string: address) else { throw Failure.invalid }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    if let key { request.setValue(key, forHTTPHeaderField: "X-Device-Key") }
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    let (bytes, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw Failure.disconnected }
    if http.statusCode == 403 { throw Failure.denied }
    guard (200...299).contains(http.statusCode) else { throw Failure.invalid }
    return bytes
  }
}

struct Offer: Decodable, Identifiable {
  let id, scope: String
  let remaining: Int
  let joined: Bool
}
struct Lease: Decodable {
  let unit, token, order: String
  let position, frames: Int
}
struct Signal: Decodable {
  let name: String
  let network, paused: Bool
  let profiles: Bool?
}

@MainActor
final class Agent: ObservableObject {
  @Published var connected: Signal?
  @Published var secret = Keys.read()
  @Published var status = "Ожидание подключения"
  @Published var offers: [Offer] = []
  @Published var current: Lease?
  @Published var profileAuto = UserDefaults.standard.bool(forKey: origin + ".profileAuto") {
    didSet { UserDefaults.standard.set(profileAuto, forKey: origin + ".profileAuto") }
  }
  var profileToken: UUID?
  var profileRetry = Date.distantPast
  @Published var preparing = false
  @Published var ready = UserDefaults.standard.bool(forKey: "modelReady") {
    didSet { UserDefaults.standard.set(ready, forKey: "modelReady") }
  }
  @Published var suspended = false
  @Published var auto = UserDefaults.standard.bool(forKey: origin + ".auto") {
    didSet { UserDefaults.standard.set(auto, forKey: origin + ".auto") }
  }
  @Published var shared = UserDefaults.standard.bool(forKey: origin + ".shared") {
    didSet { UserDefaults.standard.set(shared, forKey: origin + ".shared") }
  }
  var fingerprint: String {
    SHA256.hash(data: Data((secret ?? "").utf8)).map { String(format: "%02x", $0) }.joined()
  }
  let engine = LocalEngine()
  var checking = false
  var retry = Date.distantPast
  var working = false
  var work: Task<Void, Never>?
  var lastUse = Date.distantPast
  let memory = Int(ProcessInfo.processInfo.physicalMemory >> 30)
  var chip: String {
    var size = 0
    sysctlbyname("machdep.cpu.brand_string", nil, &size, nil, 0)
    var chars = [CChar](repeating: 0, count: max(1, size))
    sysctlbyname("machdep.cpu.brand_string", &chars, &size, nil, 0)
    return String(cString: chars)
  }
  func forget() {
    cancelWork()
    let result = SecItemDelete(Keys.query as CFDictionary)
    guard result == errSecSuccess || result == errSecItemNotFound else {
      status = "Не удалось удалить ключ"
      return
    }
    secret = nil
    auto = false
    shared = false
    profileAuto = false
    offers = []
    connected = nil
    status = "Компьютер отключён"
  }
  func connect() {
    do {
      if secret == nil {
        auto = false
        shared = false
        profileAuto = false
        secret = try Keys.create()
      }
      NSWorkspace.shared.open(URL(string: origin + "/dashboard/compute-devices#" + fingerprint)!)
    } catch { status = "Связка ключей недоступна" }
  }
  func call(_ path: String, _ body: Object? = nil) async throws -> Data {
    guard let secret else { throw Failure.denied }
    return try await Network.send(origin + "/api/compute/v1/" + path, body, key: secret)
  }
  func prepare() {
    guard !working, !preparing else { return }
    preparing = true
    status = "Подготовка Qwen · загрузка при необходимости"
    Task {
      defer {
        preparing = false
        engine.stop()
      }
      do {
        try await engine.start(download: true)
        ready = true
        status = "Модель готова"
      } catch { status = "Не удалось подготовить Qwen" }
    }
  }
  func decide(_ id: String, _ action: String) {
    Task {
      do {
        _ = try await call("orders/" + id + "/" + action, [:])
        if action == "leave" && current?.order == id { cancelWork() }
        await poll()
      } catch { status = "Заявка недоступна" }
    }
  }
  func release(_ lease: Lease) async {
    _ = try? await call("units/" + lease.unit + "/release", ["token": lease.token])
  }
  func releaseProfile(_ token: UUID) async {
    _ = try? await call("profiles/release", ["token": token.uuidString])
  }
  func cancelWork() {
    if let token = profileToken { Task { await releaseProfile(token) } }
    profileToken = nil
    if let lease = current { Task { await release(lease) } }
    work?.cancel()
    current = nil
    engine.stop()
  }
  func poll() async {
    guard secret != nil, !checking else { return }
    checking = true
    defer { checking = false }
    do {
      let bytes = try await call(
        "heartbeat", ["chip": chip, "ram": memory, "version": "0.9.0", "auto": auto])
      let signal = try JSONDecoder().decode(Signal.self, from: bytes)
      connected = signal
      if signal.profiles != true && profileToken != nil { cancelWork() }
      if signal.paused || suspended {
        if !preparing { cancelWork() }
        status = "Пауза"
        return
      }
      if let lease = current {
        _ = try await call("units/" + lease.unit + "/renew", ["token": lease.token])
      }
      offers = try JSONDecoder().decode([Offer].self, from: try await call("orders"))
      guard !working, !preparing, Date() >= retry else { return }
      if Date().timeIntervalSince(lastUse) > 120 { engine.stop() }
      guard ready else {
        status = "Подготовьте модель для первого запуска"
        return
      }
      let mode = auto ? (shared && signal.network ? "all" : "personal") : "off"
      let data = try await call("claim?automatic=" + mode, [:])
      guard let lease = try JSONDecoder().decode(Lease?.self, from: data) else {
        status = "Ожидание заявок"
        // Сначала личные заявки. Паспорта обрабатываем только по отдельному выбору владельца Mac.
        if profileAuto && signal.profiles == true && !suspended && Date() >= profileRetry {
          await claimProfile()
        }
        return
      }
      // Пока шёл запрос, человек мог выключить автоприём или поставить Mac на паузу.
      let manual = offers.contains(where: { $0.id == lease.order && $0.joined })
      if suspended || (!manual && (!auto || (mode == "all" && !shared))) {
        await release(lease)
        return
      }
      current = lease
      working = true
      work = Task { await process(lease) }
    } catch Failure.denied {
      connected = nil
      offers = []
      cancelWork()
      status = "Подтвердите подключение в браузере или проверьте доступ"
    } catch { status = "Нет связи с очередью" }
  }
  func claimProfile() async {
    do {
      let data = try await call("profiles/claim", [:])
      guard let job = try JSONDecoder().decode(ProfileJob?.self, from: data) else { return }
      guard !suspended, profileAuto, secret != nil, !working, !preparing else {
        await releaseProfile(job.token)
        return
      }
      profileToken = job.token
      working = true
      work = Task {
        defer {
          profileToken = nil
          working = false
          lastUse = Date()
        }
        do {
          try Task.checkCancellation()
          status = "Паспорт задачи · " + job.title
          try await engine.start(download: false)
          try Task.checkCancellation()
          let answer = try await engine.profile(job)
          try Task.checkCancellation()
          _ = try await call("profiles/submit", answer)
          if !Task.isCancelled { status = "Паспорт · " + job.title + " · результат отправлен" }
        } catch {
          engine.stop()
          if !Task.isCancelled {
            await releaseProfile(job.token)
            profileRetry = Date().addingTimeInterval(60)
            status = "Паспорт не обработан · повтор через минуту"
          }
        }
      }
    } catch {
      profileRetry = Date().addingTimeInterval(60)
      status = "Очередь паспортов временно недоступна"
    }
  }

  func process(_ lease: Lease) async {
    defer {
      current = nil
      working = false
      lastUse = Date()
    }
    do {
      try Task.checkCancellation()
      try await engine.start(download: false)
      let path = "units/" + lease.unit + "/"
      for index in lease.position..<lease.frames {
        try Task.checkCancellation()
        status = "Заявка №" + lease.order.suffix(6) + " · кадр \(index+1) из \(lease.frames)"
        let frame = try await call(path + "frame", ["token": lease.token])
        try Task.checkCancellation()
        let result = try await engine.infer(frame)
        try Task.checkCancellation()
        _ = try await call(
          path + "checkpoint", ["token": lease.token, "position": index, "observation": result])
      }
      status = "Задание обработано"
    } catch {
      engine.stop()
      if !Task.isCancelled {
        await release(lease)
        status = "Проверка прервана · повтор через минуту"
        retry = Date().addingTimeInterval(60)
      }
    }
  }
}
