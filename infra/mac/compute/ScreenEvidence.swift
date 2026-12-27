import Foundation
import Vision

/// Временная сверка с пикселями на устройстве. Строки OCR не покидают функцию.
enum ScreenEvidence {
  static let hosts = [
    "giga.chat": ("ai_chat", "ГигаЧат"),
    "gigachat.devices.sberbank.ru": ("ai_chat", "ГигаЧат"),
    "alice.yandex.ru": ("ai_chat", "Алиса AI"),
    "chat.deepseek.com": ("ai_chat", "DeepSeek"),
    "chatgpt.com": ("ai_chat", "ChatGPT"),
    "claude.ai": ("ai_chat", "Claude"),
    "inf-ege.sdamgia.ru": ("solutions", "Решу ЕГЭ"),
    "inf-oge.sdamgia.ru": ("solutions", "Решу ОГЭ"),
    "www.google.com": ("search", "Google"), "google.com": ("search", "Google"),
    "yandex.ru": ("search", "Яндекс"), "ya.ru": ("search", "Яндекс")
  ]

  static func source(_ text: String) -> String? {
    // Значок настроек Chromium иногда читается как короткий префикс перед адресом.
    let partsOfLine = text.lowercased().split(separator: " ", maxSplits: 1)
    let icons: Set<Substring> = ["%", "°=", "°%", "--", "º•", "-a", "•", "-о", "-с", "о•", "º", "••", "°-", "l"]
    let value = partsOfLine.count == 2 && icons.contains(partsOfLine[0])
      ? String(partsOfLine[1]) : text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
    let url = value.hasPrefix("https://") ? String(value.dropFirst(8)) : value
    let parts = url.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false)
    guard let first = parts.first, let app = hosts[String(first)] else { return nil }
    if app.0 == "search" && (parts.count != 2 || !parts[1].hasPrefix("search?")) { return nil }
    return String(first)
  }

  static func compact(_ value: String) -> String {
    value.filter { !$0.isWhitespace }.lowercased()
  }

  static func words(_ text: String) -> [String] {
    text.lowercased().replacingOccurrences(of: "ё", with: "е")
      .split { !$0.isLetter && !$0.isNumber }.filter { $0.count >= 4 }.map(String.init)
  }

  /// Только подтверждение текущего условия. Ничего не переносим в чужой интервал.
  static func supports(_ statement: String, number: Int, lines: [String]) -> Bool {
    let expected = words(statement)
    guard expected.count >= 4 else { return false }
    var seen = Set<String>()
    for line in lines {
      let label = line.lowercased().split { !$0.isLetter && !$0.isNumber }
      if label.count == 2, ["задание", "задача"].contains(label[0]),
         let other = Int(label[1]), (1...27).contains(other), other != number { return false }
      let tokens = words(line)
      for (a, b) in zip(tokens, tokens.dropFirst()) { seen.insert(a + " " + b) }
    }
    let pairs = Set(zip(expected, expected.dropFirst()).map { $0 + " " + $1 })
    return pairs.intersection(seen).count >= 2
  }

  // Допускаем похожие буквы OCR только в известных именах функций.
  // В ссылках на ячейки и в именах листов такие замены меняют смысл.
  static func formulaMatch(_ recognized: String, _ proposed: String) -> Bool {
    let a = compact(recognized), b = compact(proposed)
    guard b.hasPrefix("="), b.count > 1 else { return false }
    if a == b { return true }
    let latin: [Character: Character] = ["a":"а", "c":"с", "e":"е", "m":"м", "o":"о", "p":"р", "x":"х"]
    let functions: Set<String> = ["сумм", "если", "впр", "макс", "мин", "срзнач", "счётесли", "счетесли"]
    var token = "", output = ""
    for ch in a {
      if ch.isLetter { token.append(ch); continue }
      let fixed = String(token.map { latin[$0] ?? $0 })
      output += ch == "(" && functions.contains(fixed) ? fixed : token
      output.append(ch)
      token = ""
    }
    return output + token == b
  }

  static func isFormula(_ value: String) -> Bool {
    guard value.count <= 120, value.last == ")",
          value.range(of: #"^=[а-яёa-z.]{2,20}\(.+\)$"#, options: .regularExpression) != nil
    else { return false }
    var depth = 0
    for ch in value {
      if ch == "(" { depth += 1 }
      if ch == ")" { depth -= 1 }
      if depth < 0 { return false }
    }
    return depth == 0
  }

  // Второй проход по строке ввода Calc при неуверенном чтении полного экрана.
  static func formulaBar(_ jpeg: Data) -> String? {
    guard let src = CGImageSourceCreateWithData(jpeg as CFData, nil),
      let image = CGImageSourceCreateImageAtIndex(src, 0, nil),
      let bar = image.cropping(to: CGRect(x: image.width / 8, y: image.height / 7,
        width: image.width / 2, height: image.height / 16)) else { return nil }
    let request = VNRecognizeTextRequest()
    request.recognitionLanguages = ["ru-RU", "en-US"]
    request.usesLanguageCorrection = false
    try? VNImageRequestHandler(cgImage: bar).perform([request])
    for result in request.results ?? [] {
      guard let word = result.topCandidates(1).first, word.confidence >= 0.5 else { continue }
      let line = compact(word.string)
      if isFormula(line) {
        return line
      }
    }
    return nil
  }

  // Отдельная строка с итогом. Не склеиваем числа и не выбираем из нескольких вариантов.
  static func singleAnswer(_ digits: String, lines: [String]) -> Bool {
    guard digits.range(of: #"^[0-9]{2,12}$"#, options: .regularExpression) != nil else { return false }
    let candidates = lines.compactMap { text -> String? in
      var line = text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
      if line.hasPrefix("ответ:") { line = line.dropFirst(6).trimmingCharacters(in: .whitespaces) }
      return line.range(of: #"^[0-9]{1,12}$"#, options: .regularExpression) == nil ? nil : line
    }
    return candidates == [digits]
  }

  static func check(_ content: String, jpeg: Data, task: String, verify: Bool? = nil) -> String {
    guard var result = try? JSONSerialization.jsonObject(with: Data(content.utf8)) as? [String: Any],
          let category = result["category"] as? String
    else { return content }
    let digits = result["external_digits"] as? String ?? ""
    result.removeValue(forKey: "visual_check")
    if verify != nil {
      result["external_digits"] = ""
      result["visual_check"] = "plain"
    }
    func encode() -> String {
      guard let data = try? JSONSerialization.data(withJSONObject: result) else { return "{}" }
      return String(decoding: data, as: UTF8.self)
    }
    guard result["action"] as? String != "notification", category != "unreadable" else { return encode() }
    let formula = result["method"] as? String == "formula"
    let application = (result["application"] as? String ?? "").lowercased()
    let own = ["тестматика", "testmatica", "testmatica.ru"].contains(application)
    let activity = result["activity"] as? String ?? ""
    let help = !own && ["request", "solution", "copied"].contains(activity)
    let office = category == "normal" && application.hasPrefix("libreoffice")
    guard formula || help || office || own || ["ai_chat", "search", "solutions"].contains(category) else { return encode() }
    let line = compact(result["snippet"] as? String ?? "")
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["ru-RU", "en-US"]
    request.usesLanguageCorrection = false
    if formula && office && !help { request.regionOfInterest = CGRect(x: 0, y: 0.75, width: 1, height: 0.25) }
    try? VNImageRequestHandler(data: jpeg).perform([request])
    var domains = Set<String>()
    var confirmed = false
    var lines = [String]()
    var calculator = false
    var officeTitle = false
    var deepSeekTitle = false
    var deepSeekLogo = false
    for observation in request.results ?? [] {
      guard let word = observation.topCandidates(1).first, word.confidence >= 0.5 else { continue }
      let rect = observation.boundingBox
      let y = 1 - rect.midY
      // Текст в нижнем поле ввода может уже относиться к следующему заданию.
      let label = word.string.lowercased()
      if y > 0.105 && y < (activity == "request" ? 0.95 : 0.78) { lines.append(word.string) }
      if y < 0.035 && label.contains("libreoffice") { officeTitle = true }
      if own && y > 0.13 && y < 0.85 && label.split(separator: " ").last == "kcalc" { calculator = true }
      if y < 0.032 && label.hasPrefix("deepseek - ") { deepSeekTitle = true }
      if y > 0.105 && y < 0.24 && label.contains("deepseek") { deepSeekLogo = true }
      if (0.035...0.105).contains(y), (0.02...0.22).contains(rect.minX),
         let host = source(word.string) { domains.insert(host) }
      if formula && y > 0.07 && line.hasPrefix("=") && line.count > 1 && compact(word.string) == line {
        confirmed = true
      }
    }
    // Адрес уточняет название внутри той же категории, но не доказывает получение ответа.
    if domains.count == 1, let domain = domains.first, let app = hosts[domain], category == app.0 {
      result["application"] = app.1
    }
    if domains.isEmpty && category == "ai_chat" && deepSeekTitle && deepSeekLogo {
      result["application"] = "DeepSeek"
    }
    if own && category == "normal" && (result["alongside"] as? String ?? "").isEmpty {
      let body = lines.joined(separator: " ").lowercased()
      let tokens = Set(body.split { !$0.isLetter && !$0.isNumber })
      // Нужны признаки самого окна, а не только подпись на панели задач.
      if (calculator || tokens.contains("константы")) && (tokens.contains("rad") || tokens.contains("deg")) {
        result["alongside"] = "Калькулятор"
      } else if body.contains("pycharm") && body.contains("version control") && body.contains(".py") {
        result["alongside"] = "PyCharm"
      }
    }
    if office && officeTitle && lines.isEmpty && !formula {
      result["application"] = "LibreOffice"
      result["action"] = "open"
      result["activity"] = "idle"
      result["method"] = ""
      result["snippet"] = ""
    }
    let recognizedPage = domains.count == 1 && verify != nil && category == "normal"
    let pageHelp = help || (recognizedPage && ["request", "solution", "copied"].contains(activity))
    if pageHelp {
      let info = try? JSONSerialization.jsonObject(with: Data(task.utf8)) as? [String: Any]
      if !supports(info?["statement"] as? String ?? "", number: info?["number"] as? Int ?? 0, lines: lines) {
        if verify != nil { result["visual_check"] = "unrelated" }
        result["activity"] = "other"
        result["action"] = "open"
        result["external_digits"] = ""
        if category == "search" || category == "normal" { result["category"] = "uncertain" }
      }
    }
    if let verify, pageHelp || ["ai_chat", "search", "solutions"].contains(category) {
      // Цитата в ответе ИИ не подтверждает посещение указанного в ней сайта.
      let address = domains.count == 1 ? domains.first : nil
      let active = address.flatMap { hosts[$0] }
      if let active, recognizedPage || ["ai_chat", "search", "solutions"].contains(category) {
        result["application"] = active.1
        result["category"] = active.0
      } else {
        result["visual_check"] = "unresolved"
        result["category"] = "uncertain"
        result["application"] = ""
        result["action"] = "none"
        result["activity"] = "other"
      }
      if pageHelp && result["visual_check"] as? String == "plain" {
        result["visual_check"] = "related"
        if verify && ["solution", "copied"].contains(activity) && result["action"] as? String == "use" {
          if singleAnswer(digits, lines: lines) {
            result["external_digits"] = digits
            result["visual_check"] = "number"
          } else {
            result["visual_check"] = "ambiguous"
          }
        }
      }
    }
    if ["sort", "filter"].contains(result["method"] as? String ?? "") && result["action"] as? String != "use" {
      result["method"] = ""
      result["snippet"] = ""
    }
    if formula && !confirmed {
      let bar = office && activity == "workspace" ? formulaBar(jpeg) : nil
      result["formula_visible"] = bar != nil
      result["method"] = bar == nil ? "" : "formula"
      if !formulaMatch(bar ?? "", line) { result["snippet"] = "" }
    }
    return encode()
  }
}
