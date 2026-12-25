import AppKit
import SwiftUI

struct Attempt: Decodable {
    let seconds, parts, tasks, frames: Int
    let total: Int?
    let done: Bool
}

struct Request: Decodable, Identifiable {
    let attempts: [Attempt]?
    let step: String?
    let hasReport: Bool?
    let title, id, state: String
    let seconds, count, checked: Int
}

final class Agent: NSObject, NSApplicationDelegate, ObservableObject {
    let icon = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    var window: NSWindow!
    var checking = false, running = false
    @Published var paused = false
    @Published var notice = ""
    @Published var requests: [Request] = []
    @Published var updated: Date?
    @Published var activeID: String?
    var retry = Date.distantPast
    let logo = NSImage(contentsOf: Bundle.main.url(forResource:"icon", withExtension:"svg")!) ??
        NSImage(contentsOf:Bundle.main.url(forResource:"apple-icon",withExtension:"png")!)!
    let home = FileManager.default.homeDirectoryForCurrentUser
    var report: URL { home.appendingPathComponent("Library/Application Support/Testmatica Review/10M.html") }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let mark = NSImage(contentsOf: Bundle.main.url(forResource:"gecko", withExtension:"svg")!)!
        mark.isTemplate = true
        mark.size = NSSize(width:19,height:19)
        icon.button?.image = mark
        icon.button?.imagePosition = .imageOnly
        icon.button?.toolTip = "ТестМатика · ИИ-прокторинг"
        icon.button?.target = self
        icon.button?.action = #selector(showWindow)
        window = NSWindow(contentRect:NSRect(x:0,y:0,width:900,height:605),
                          styleMask:[.titled,.closable,.miniaturizable,.resizable], backing:.buffered, defer:false)
        window.title = "ТестМатика · ИИ-прокторинг"
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView:Dashboard(agent:self))
        window.contentMinSize = NSSize(width:780,height:510)
        window.setContentSize(NSSize(width:900,height:605))
        window.center()
        window.setFrameAutosaveName("ReviewMain")
        showWindow()
        poll()
        if CommandLine.arguments.contains("--preview-window") {
            DispatchQueue.main.asyncAfter(deadline:.now()+7) {
                self.window.performClose(nil)
                self.icon.button?.performClick(nil)
            }
            DispatchQueue.main.asyncAfter(deadline:.now()+29) {
                guard let view=self.window.contentView, self.window.isVisible,
                      let bitmap=view.bitmapImageRepForCachingDisplay(in:view.bounds) else {return}
                view.cacheDisplay(in:view.bounds,to:bitmap)
                try? bitmap.representation(using:.png, properties:[:])?.write(
                    to:self.report.deletingLastPathComponent().appendingPathComponent("window.png"),options:.atomic)
            }
        }
        Timer.scheduledTimer(withTimeInterval: 12, repeats: true) { _ in self.poll() }
    }

    @objc func showWindow() {
        NSApp.activate(ignoringOtherApps:true)
        window.makeKeyAndOrderFront(nil)
        poll()
    }
    func applicationShouldHandleReopen(_ sender:NSApplication, hasVisibleWindows:Bool) -> Bool {
        showWindow()
        return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication) -> Bool { false }

    func execute(_ action: String, _ key: String, _ done: @escaping (Data?) -> Void) {
        let runner = Bundle.main.resourceURL!.appendingPathComponent("runner.py")
        DispatchQueue.global(qos:.utility).async {
            let proc = Process(), pipe = Pipe()
            proc.executableURL = URL(fileURLWithPath:"/usr/bin/python3")
            proc.arguments = ["-B", runner.path, action, key]
            proc.standardOutput = pipe
            proc.standardError = FileHandle.nullDevice
            proc.standardInput = FileHandle.nullDevice
            var data: Data?
            do {
                try proc.run()
                let result = pipe.fileHandleForReading.readDataToEndOfFile()
                proc.waitUntilExit()
                if proc.terminationStatus == 0 { data = result }
            } catch {}
            let answer = data
            DispatchQueue.main.async { done(answer) }
        }
    }

    @objc func poll() {
        if checking { return }
        checking = true
        execute("list","") { data in
            self.checking = false
            guard let data, let jobs = try? JSONDecoder().decode([Request].self, from:data) else {
                self.notice = "Нет связи · проверьте Docker и режим Mac"
                return
            }
            if self.notice.hasPrefix("Нет связи") { self.notice = "" }
            self.requests = jobs
            self.updated = Date()
            if !self.running && !self.paused && Date() >= self.retry,
               let next = jobs.first(where: {$0.state == "ready"}) {
                self.running = true
                self.activeID = next.id
                self.execute("run",next.id) { result in
                    self.running = false
                    self.activeID = nil
                    if next.id == "archive" {
                        self.notice = result == nil ? "Проверка остановлена · см. причину в заявке" : ""
                    } else {
                        self.notice = result == nil ? "Проверьте очередь · повтор через минуту" : "Проход завершён"
                    }
                    self.retry = Date().addingTimeInterval(result == nil ? 60 : 0)
                    self.poll()
                }
            }
        }
    }

    @objc func pauseArchive() { execute("pause","archive") { _ in self.notice="Останавливаем после кадра"; self.poll() } }
    @objc func toggle() { paused.toggle(); poll() }
    @objc func showReport() { NSWorkspace.shared.open(report) }
    func decide(_ job:Request, _ yes:Bool) {
        let id = job.id
        let alert = NSAlert()
        alert.messageText = yes ? "Запустить анализ на этом Mac?" : (id == "archive" ? "Удалить локальную заявку и отчёт?" : "Отклонить заявку?")
        alert.informativeText = "\(job.title)\nПопыток · \(job.count)\nЗаявка · \(job.id)"
        alert.addButton(withTitle:"Отмена")
        alert.addButton(withTitle:yes ? "Одобрить" : "Отклонить")
        NSApp.activate(ignoringOtherApps:true)
        if alert.runModal() == .alertSecondButtonReturn {
            execute(yes ? "approve" : "reject", id) { data in
                self.notice = data == nil ? "Заявка изменилась или недоступна" : (yes ? "Одобрено" : "Отклонено")
                self.retry = .distantPast
                self.poll()
            }
        }
    }
    @objc func quit() {
        paused = true
        if !running { NSApp.terminate(nil); return }
        notice = "Выход после обработки"
        Timer.scheduledTimer(withTimeInterval:2,repeats:true){ _ in if !self.running { NSApp.terminate(nil) } }
    }
}

@main
struct ReviewApp {
    static func main() {
        let app = NSApplication.shared
        let agent = Agent()
        app.setActivationPolicy(.accessory)
        app.delegate = agent
        withExtendedLifetime(agent) { app.run() }
    }
}
