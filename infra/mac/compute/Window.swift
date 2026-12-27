import AppKit
import SwiftUI

struct Panel: View {
  @ObservedObject var agent: Agent
  @State private var confirm = false
  @State private var forget = false
  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      HStack {
        Image(nsImage: NSImage(contentsOf: Bundle.main.url(forResource: "AnalysisMark", withExtension: "png")!)!)
          .resizable().frame(width: 36, height: 36)
        VStack(alignment: .leading) {
          Text("ТестМатика ИИ-анализ").font(.title2.bold())
          Text(agent.connected?.name ?? serverName).foregroundStyle(.secondary)
        }
        Spacer()
        Circle().fill(agent.connected == nil ? Color.orange : Color.green).frame(
          width: 7, height: 7)
        Text(agent.connected == nil ? "Нет подключения" : "В сети")
        Menu {
          Button("Мои устройства") {
            NSWorkspace.shared.open(URL(string: origin + "/dashboard/compute-devices")!)
          }
          if agent.secret != nil { Button("Забыть подключение") { forget = true } }
          Button("Завершить приложение") { NSApp.terminate(nil) }
        } label: {
          Image(systemName: "ellipsis.circle")
        }.menuStyle(.borderlessButton).frame(width: 32)
      }
      GroupBox {
        HStack(spacing: 16) {
          Label(agent.chip, systemImage: "cpu")
          Text("\(agent.memory) ГБ")
          Divider()
          Text("Qwen2.5-VL · 7B")
          Spacer()
          if agent.ready {
            Label("Готова", systemImage: "checkmark.circle").foregroundStyle(.green)
          } else {
            Button(agent.preparing ? "Загрузка…" : "Подготовить модель") { confirm = true }
              .disabled(agent.preparing || agent.connected == nil)
          }
        }.padding(9).frame(height: 40)
      }
      HStack(alignment: .top, spacing: 16) {
        VStack(alignment: .leading, spacing: 12) {
          Text("Режим работы").font(.headline)
          Toggle("Автоприём заявок", isOn: $agent.auto).toggleStyle(.switch).controlSize(.small)
          Text(
            agent.auto
              ? "Свои заявки принимаются автоматически." : "Подтверждайте каждую заявку вручную."
          )
          .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          if agent.connected?.network == true && agent.auto {
            Toggle("Также заявки сети", isOn: $agent.shared)
          }
          if agent.connected?.profiles == true {
            Toggle("Автоприём паспортов", isOn: $agent.profileAuto)
              .toggleStyle(.switch).controlSize(.small)
            Text("Когда нет заявок, Mac разбирает текст открытых задач ЕГЭ и ОГЭ.")
              .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          }
          Divider()
          Text("Только на этом Mac").fontWeight(.medium)
          Text(
            "Настройка хранится на компьютере. Отключение автоприёма не прерывает текущее задание."
          )
          .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
          Spacer()
          if agent.connected != nil {
            Button(agent.suspended ? "Продолжить работу" : "Пауза на этом Mac") {
              agent.suspended.toggle()
              if agent.suspended {
                agent.cancelWork()
                agent.status = "Пауза на этом Mac"
              } else {
                Task { await agent.poll() }
              }
            }.disabled(agent.preparing)
          }
        }.padding(14).frame(width: 235, alignment: .leading).background(
          .quaternary, in: RoundedRectangle(cornerRadius: 12))
        VStack(alignment: .leading, spacing: 10) {
          HStack {
            Text("Заявки").font(.headline)
            Text(String(agent.offers.count)).foregroundStyle(.secondary)
            Spacer()
            Button {
              Task { await agent.poll() }
            } label: {
              Image(systemName: "arrow.clockwise")
            }.buttonStyle(.plain)
          }
          Divider()
          if agent.connected == nil {
            Spacer()
            VStack(spacing: 12) {
              Image(systemName: "laptopcomputer").font(.system(size: 36)).foregroundStyle(
                .secondary)
              Text("Подключите этот Mac").font(.headline)
              Text("Войдите в ТестМатику и сверьте код в браузере.")
                .foregroundStyle(.secondary)
              if agent.secret != nil {
                Text(agent.fingerprint.prefix(10).uppercased()).font(.title3.monospaced().bold())
              }
              Button("Подключить") { agent.connect() }.buttonStyle(.borderedProminent)
            }.frame(maxWidth: .infinity)
            Spacer()
          } else {
            if agent.offers.isEmpty { Text("Нет доступных заявок").foregroundStyle(.secondary) }
            ScrollView {
              ForEach(agent.offers) { o in
                HStack {
                  VStack(alignment: .leading) {
                    Text(
                      "№" + o.id.suffix(6) + " · " + (o.scope == "network" ? "Сеть" : "Моя заявка")
                    ).bold()
                    Text("Осталось кадров · \(o.remaining)").foregroundStyle(.secondary)
                  }
                  Spacer()
                  if agent.current?.order == o.id {
                    ProgressView().controlSize(.small)
                  } else if !o.joined {
                    Button("Принять") { agent.decide(o.id, "join") }.disabled(!agent.ready)
                  }
                  Button(o.joined || agent.current?.order == o.id ? "Выйти" : "Пропустить") {
                    agent.decide(o.id, "leave")
                  }
                }.padding(.vertical, 4)
                Divider()
              }
            }
          }
        }.frame(maxWidth: .infinity)
      }
      Divider()
      HStack {
        Text(agent.status).foregroundStyle(.secondary)
        Spacer()
        Text("0.9.0").foregroundStyle(.secondary)
      }
    }.padding(20).frame(minWidth: 760, minHeight: 480).tint(.green)
      .alert("Забыть подключение?", isPresented: $forget) {
        Button("Отмена", role: .cancel) {}
        Button("Удалить локальный ключ", role: .destructive) { agent.forget() }
      } message: {
        Text(
          "Для повторного подключения потребуется сверить новый код. Старый ключ отзовите в разделе «Мои устройства»."
        )
      }
      .alert("Подготовить Qwen2.5-VL?", isPresented: $confirm) {
        Button("Отмена", role: .cancel) {}
        Button("Подготовить") { agent.prepare() }
      } message: {
        Text(
          "Если модель отсутствует, потребуется скачать около 6 ГБ. Обработка начнётся только после получения задания."
        )
      }
  }
}

@MainActor
final class Delegate: NSObject, NSApplicationDelegate {
  let agent = Agent()
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: 805, height: 510),
    styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
  func applicationDidFinishLaunching(_ note: Notification) {
    let mark = NSImage(contentsOf: Bundle.main.url(forResource: "gecko", withExtension: "svg")!)!
    mark.isTemplate = true
    mark.size = NSSize(width: 19, height: 19)
    item.button?.image = mark
    item.button?.target = self
    item.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
    item.button?.action = #selector(statusClick(_:))
    let menu = NSMenu()
    let main = NSMenu()
    menu.addItem(withTitle: "ТестМатика ИИ-анализ", action: nil, keyEquivalent: "").submenu = main
    let open = main.addItem(
      withTitle: "Открыть ИИ-анализ", action: #selector(show), keyEquivalent: "0")
    open.target = self
    main.addItem(.separator())
    main.addItem(withTitle: "Скрыть", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    main.addItem(
      withTitle: "Завершить ИИ-анализ", action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q")
    let windows = NSMenu(title: "Окно")
    menu.addItem(withTitle: "Окно", action: nil, keyEquivalent: "").submenu = windows
    windows.addItem(
      withTitle: "Свернуть", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windows.addItem(
      withTitle: "Закрыть", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    NSApp.mainMenu = menu
    NSApp.windowsMenu = windows
    window.title = "ТестМатика ИИ-анализ"
    window.isReleasedWhenClosed = false
    window.contentView = NSHostingView(rootView: Panel(agent: agent))
    window.center()
    show()
    Task {
      while !Task.isCancelled {
        await agent.poll()
        try? await Task.sleep(nanoseconds: 5_000_000_000)
      }
    }
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    show()
    return false
  }
  @objc func statusClick(_ button: NSStatusBarButton) {
    let event = NSApp.currentEvent
    if event?.type == .rightMouseUp || event?.modifierFlags.contains(.control) == true {
      let menu = NSMenu()
      let quit = menu.addItem(
        withTitle: "Завершить приложение", action: #selector(NSApplication.terminate(_:)),
        keyEquivalent: "q")
      quit.target = NSApp
      menu.popUp(positioning: nil, at: NSPoint(x: button.bounds.minX, y: button.bounds.maxY), in: button)
    } else {
      show()
    }
  }

  @objc func show() {
    if window.isMiniaturized { window.deminiaturize(nil) }
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
  }
  func applicationWillTerminate(_ note: Notification) { agent.cancelWork() }
}

@main
struct ComputeApp {
  @MainActor static func main() {
    let app = NSApplication.shared
    let delegate = Delegate()
    app.setActivationPolicy(.regular)
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
  }
}
