import Foundation

/// Принимаем только текст и закрытый словарь. Модель, схема и адрес задаются приложением.
struct ProfileJob: Decodable {
  struct Prompt: Decodable {
    let exam: String
    let number: Int
    let instruction: String
    let fragments, choices: [String]
  }

  private struct Selection: Decodable {
    let skills: [String]
    let evidence: Int
  }

  enum Invalid: Error { case input, output }
  let kind: String
  let token: UUID
  let prompt: Prompt
  var title: String { (prompt.exam == "ege" ? "ЕГЭ" : "ОГЭ") + " №" + String(prompt.number) }

  func input() throws -> [String: Any] {
    guard kind == "task_profile", ["ege", "oge"].contains(prompt.exam),
      (1...(prompt.exam == "ege" ? 27 : 16)).contains(prompt.number),
      (1...2500).contains(prompt.instruction.count),
      (1...128).contains(prompt.fragments.count),
      prompt.fragments.allSatisfy({ (1...200).contains($0.count) }),
      prompt.fragments.reduce(0, { $0 + $1.count }) <= 2500,
      (2...33).contains(prompt.choices.count),
      prompt.choices.allSatisfy({ (1...40).contains($0.count) }),
      Set(prompt.choices).count == prompt.choices.count,
      prompt.choices.last == "недостаточно данных"
    else { throw Invalid.input }
    var fragments: [String: String] = [:]
    for (i, text) in prompt.fragments.enumerated() { fragments[String(i + 1)] = text }
    let task: [String: Any] = [
      "exam": prompt.exam, "number": prompt.number, "statement": fragments,
    ]
    let text = try JSONSerialization.data(withJSONObject: task, options: [.sortedKeys])
    let messages = [
      ["role": "system", "content": prompt.instruction],
      ["role": "user", "content": String(decoding: text, as: UTF8.self)],
    ]
    let schema: [String: Any] = [
      "type": "object", "required": ["skills", "evidence"], "additionalProperties": false,
      "properties": [
        "skills": [
          "type": "array", "items": ["type": "string", "enum": prompt.choices],
          "minItems": 1, "maxItems": 3,
        ],
        "evidence": ["type": "integer", "enum": Array(1...prompt.fragments.count)],
      ],
    ]
    return [
      "model": "qwen2.5vl:7b", "messages": messages, "format": schema, "stream": false,
      "options": ["temperature": 0, "num_ctx": 4096, "num_predict": 160],
    ]
  }

  /// Ни исходная реплика модели, ни фрагменты условия не возвращаются на сервер.
  func submission(_ data: Data) throws -> [String: Any] {
    guard data.count <= 2048,
      let object = try JSONSerialization.jsonObject(with: data) as? [String: Any], object.count == 2
    else { throw Invalid.output }
    let result = try JSONDecoder().decode(Selection.self, from: data)
    guard (1...3).contains(result.skills.count), Set(result.skills).count == result.skills.count,
      result.evidence > 0, result.evidence <= prompt.fragments.count,
      result.skills.count == 1 || !result.skills.contains("недостаточно данных")
    else { throw Invalid.output }
    let indices = try result.skills.map { skill in
      guard let index = prompt.choices.firstIndex(of: skill) else { throw Invalid.output }
      return index + 1
    }
    return ["token": token.uuidString, "indices": indices, "evidence": result.evidence]
  }
}
