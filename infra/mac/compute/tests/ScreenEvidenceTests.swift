import Foundation

/// Локальные регрессии без записей, сети, Qwen и доступа к аккаунту.
@main
struct ScreenEvidenceTests {
  static func main() throws {
    precondition(ScreenEvidence.source("https://giga.chat/sessions/test") == "giga.chat")
    precondition(ScreenEvidence.source("• chat.deepseek.com") == "chat.deepseek.com")
    precondition(ScreenEvidence.source("google.com/search?q=demo") == "google.com")
    for title in ["giga.chat.example.org", "giga.chat@other.test", "доклад chatgpt.com",
                  "google.com/mail", "file:///giga.chat", "https://docs.google.com/"] {
      precondition(ScreenEvidence.source(title) == nil)
    }

    precondition(ScreenEvidence.source("% inf-ege.sdamgia.ru/test") == "inf-ege.sdamgia.ru")
    precondition(ScreenEvidence.source("°= inf-ege.sdamgia.ru/path") == "inf-ege.sdamgia.ru")
    precondition(ScreenEvidence.singleAnswer("0142", lines: ["Ответ: 0142"]))
    for lines in [["0142", "42"], ["Номер 0142"], ["01 42"], ["0142.0"], ["142"], ["0142", "0142"]] {
      precondition(!ScreenEvidence.singleAnswer("0142", lines: lines))
    }
    precondition(ScreenEvidence.isFormula("=если(сумм(a1:c1)=1;2;3)"))
    precondition(!ScreenEvidence.isFormula("=если(сумм(a1:c1)"))
    precondition(ScreenEvidence.formulaMatch("=СУМM(A1:C2)", "=СУММ(A1:C2)"))
    precondition(!ScreenEvidence.formulaMatch("=СУММ(А1:C2)", "=СУММ(A1:C2)"))
    precondition(!ScreenEvidence.formulaMatch("=СУММ(A1:F2)", "=СУММ(A1:Ф2)"))
    let statement = "Исполнитель перемещается между клетками прямоугольного поля"
    precondition(ScreenEvidence.supports(statement, number: 18,
      lines: ["Исполнитель перемещается между клетками", "Задание 18"]))
    precondition(!ScreenEvidence.supports(statement, number: 18, lines: ["Задание №9", statement]))
    precondition(!ScreenEvidence.supports(statement, number: 18,
      lines: ["Задание 18", "Решите задачу по таблице"]))
    precondition(!ScreenEvidence.supports("", number: 18, lines: [statement]))

    func check(_ input: [String: String]) throws -> [String: Any] {
      let raw = String(decoding: try JSONSerialization.data(withJSONObject: input), as: UTF8.self)
      let response = ScreenEvidence.check(raw, jpeg: Data(), task: "{}")
      return try JSONSerialization.jsonObject(with: Data(response.utf8)) as! [String: Any]
    }
    let unknown = try check(["category": "search", "activity": "solution", "external_digits": "123"])
    precondition(unknown["category"] as? String == "uncertain")
    precondition(unknown["activity"] as? String == "other")
    precondition(unknown["external_digits"] as? String == "")
    let chat = try check(["category": "ai_chat", "activity": "copied", "action": "use"])
    precondition(chat["category"] as? String == "ai_chat" && chat["action"] as? String == "open")
    let notice = try check(["category": "ai_chat", "action": "notification"])
    precondition(notice["action"] as? String == "notification")
    let sheet = try check(["category": "normal", "application": "LibreOffice Calc",
      "activity": "workspace", "method": "formula", "snippet": "=A1+B1"])
    precondition(sheet["method"] as? String == "" && sheet["snippet"] as? String == "")
    print("Сверка экрана прошла проверку")
  }
}
