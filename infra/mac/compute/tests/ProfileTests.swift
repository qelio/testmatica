import Foundation

/// Проверяем только преобразование данных. Приложение, движок и сеть не запускаются.
@main
struct ProfileTests {
  static func main() throws {
    let token = UUID()
    let job = ProfileJob(
      kind: "task_profile", token: token,
      prompt: .init(
        exam: "ege", number: 9, instruction: "Назови навыки.",
        fragments: ["Сравните суммы.", "Найдите все чётные значения."],
        choices: ["чётность", "сравнение сумм", "недостаточно данных"]))
    let input = try job.input()
    let body = try JSONSerialization.data(withJSONObject: input)
    precondition(!String(decoding: body, as: UTF8.self).contains(token.uuidString))
    precondition(input["model"] as? String == "qwen2.5vl:7b")
    let messages = input["messages"] as! [[String: String]]
    precondition(messages.count == 2 && messages[1]["images"] == nil)
    let user = try JSONSerialization.jsonObject(with: Data(messages[1]["content"]!.utf8)) as! [String: Any]
    precondition(Set(user.keys) == ["exam", "number", "statement"])
    precondition((user["statement"] as! [String: String])["2"] == job.prompt.fragments[1])
    let valid = Data(#"{"skills":["сравнение сумм","чётность"],"evidence":1}"#.utf8)
    let answer = try job.submission(valid)
    precondition(Set(answer.keys) == ["token", "indices", "evidence"])
    precondition(answer["token"] as? String == token.uuidString)
    precondition(answer["indices"] as? [Int] == [2, 1])
    let unsure = try job.submission(Data(#"{"skills":["недостаточно данных"],"evidence":2}"#.utf8))
    precondition(unsure["indices"] as? [Int] == [3])
    for text in [
      #"{"skills":["сравнение сумм","сравнение сумм"],"evidence":1}"#,
      #"{"skills":["чётность","недостаточно данных"],"evidence":1}"#,
      #"{"skills":["новый навык"],"evidence":1}"#,
      #"{"skills":[],"evidence":1}"#,
      #"{"skills":["чётность"],"evidence":3}"#,
      #"{"skills":["чётность"],"evidence":true}"#,
      #"{"skills":["чётность"],"evidence":1,"text":"лишнее"}"#,
    ] {
      let result = try? job.submission(Data(text.utf8))
      precondition(result == nil)
    }
    let wrong = ProfileJob(kind: "frame", token: token, prompt: job.prompt)
    let invalid = try? wrong.input()
    precondition(invalid == nil)
    print("Контракт паспортов проверен")
  }
}
