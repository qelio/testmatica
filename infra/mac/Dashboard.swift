import SwiftUI

private let green = Color(red:0.09,green:0.53,blue:0.32)

private func duration(_ seconds:Int) -> String {
    if seconds >= 3600 { return String(format:"%d:%02d:%02d",seconds/3600,seconds/60%60,seconds%60) }
    return String(format:"%02d:%02d",seconds/60,seconds%60)
}

struct Dashboard: View {
    @ObservedObject var agent: Agent
    @State private var selection: String?
    @Environment(\.colorScheme) var scheme
    var accent: Color { scheme == .dark ? .mint : green }
    var jobs: [Request] { agent.requests.filter{$0.state != "offline"} }
    var current: Request? { jobs.first{$0.id == selection} ?? jobs.first }
    var offline: Bool { agent.requests.contains{$0.state=="offline"} || agent.notice.hasPrefix("Нет связи") }

    func status(_ job:Request) -> String {
        switch job.state {
        case "waiting": return "Ждёт решения"
        case "preparing": return "Подготовка кадров"
        case "ready": return agent.activeID == job.id ? "Идёт анализ" : "В очереди"
        case "done": return "Завершено"
        case "error": return "Ошибка"
        case "paused": return "На паузе"
        case "blocked": return "Доступ закрыт"
        default: return "Проверка"
        }
    }

    var body: some View {
        VStack(spacing:0) {
            HStack(spacing:11) {
                Image(nsImage:agent.logo).resizable().frame(width:38,height:38)
                VStack(alignment:.leading,spacing:2) {
                    Text("ТестМатика").font(.system(size:17,weight:.bold))
                    Text("ИИ-прокторинг").font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                Circle().fill(offline ? Color.orange : accent).frame(width:7,height:7)
                Text(offline ? "Нет связи с очередью" : agent.updated == nil ? "Подключение…" : "Локальная очередь").font(.callout)
                Divider().frame(height:18)
                Button(action:agent.poll){ Image(systemName:"arrow.clockwise") }.help("Обновить")
                Menu {
                    Button(agent.paused ? "Продолжить очередь" : "Не начинать следующие заявки",action:agent.toggle)
                    Divider()
                    Button("Выйти после текущего прохода",action:agent.quit)
                } label: { Image(systemName:"ellipsis.circle") }.menuStyle(.borderlessButton).fixedSize()
            }.padding(.horizontal,20).frame(height:66)
            Divider()
            HStack(spacing:0) {
                VStack(alignment:.leading,spacing:12) {
                    HStack { Text("Заявки").font(.headline); Spacer();Text("\(jobs.count)").foregroundStyle(.secondary) }.padding(.horizontal,7)
                    ScrollView {
                        VStack(spacing:6) {
                            ForEach(jobs) { job in
                                Button { selection=job.id } label: {
                                    VStack(alignment:.leading,spacing:7) {
                                        HStack {
                                            Image(systemName:job.id == "archive" ? "archivebox" : "doc.text")
                                            Text(job.title).fontWeight(.semibold).lineLimit(1)
                                            Spacer()
                                        }
                                        HStack {
                                            Text(status(job)).foregroundStyle(job.state=="error" ? Color.red : accent)
                                            Spacer()
                                            Text("\(job.checked) / \(job.count)").monospacedDigit()
                                        }.font(.caption)
                                    }.padding(11).background(current?.id==job.id ? accent.opacity(0.13) : Color.clear,in:RoundedRectangle(cornerRadius:10))
                                }.buttonStyle(.plain)
                            }
                        }
                    }
                    Divider()
                    Label("Qwen2.5-VL 7B", systemImage:"cpu").fontWeight(.medium)
                    Text(agent.activeID == nil ? "Ожидание на Mac" : "Обработка на Mac").font(.caption).foregroundStyle(.secondary)
                }.padding(14).frame(width:208).background(accent.opacity(0.035))
                Divider()
                if let job=current { detail(job) }
                else {
                    VStack(spacing:12){
                        Image(systemName:"tray").font(.largeTitle).foregroundStyle(accent)
                        Text(offline ? "Очередь недоступна" : "Заявок пока нет").font(.headline)
                        Text(offline ? "Проверьте Docker Desktop и режим Mac." : "Новые заявки появятся здесь для одобрения.").foregroundStyle(.secondary)
                    }.frame(maxWidth:.infinity,maxHeight:.infinity)
                }
            }
            Divider()
            HStack {
                Text(agent.paused ? "Новые заявки приостановлены" : agent.notice.isEmpty ? "После закрытия окна приложение продолжит работу" : agent.notice).lineLimit(1)
                Spacer()
                if let date=agent.updated { Text("Обновлено"); Text(date,style:.time).monospacedDigit() }
            }.font(.caption).foregroundStyle(.secondary).padding(.horizontal,18).frame(height:32)
        }.tint(green).background(Color(nsColor:.windowBackgroundColor))
    }

    func metric(_ label:String,_ value:String) -> some View {
        VStack(alignment:.leading,spacing:5) {
            Text(label).foregroundStyle(.secondary).font(.caption)
            Text(value).font(.system(size:17,weight:.semibold)).monospacedDigit()
        }.frame(maxWidth:.infinity,alignment:.leading)
    }

    func detail(_ job:Request) -> some View {
        VStack(alignment:.leading,spacing:14) {
            HStack {
                Text(job.title).font(.title2.bold())
                Spacer()
                Text(status(job)).font(.caption.bold()).foregroundStyle(accent).padding(.horizontal,10).padding(.vertical,5)
                    .background(accent.opacity(0.12),in:Capsule())
            }
            HStack(spacing:16) {
                metric("Попытки","\(job.checked) из \(job.count)")
                Divider()
                metric("Длительность",duration(job.seconds))
                if let list=job.attempts {
                    Divider()
                    metric("Фрагменты","\(list.reduce(0){$0+$1.parts})")
                    Divider()
                    metric("Кадры проверены","\(list.reduce(0){$0+$1.frames})")
                }
            }.frame(height:42).padding(14).background(Color(nsColor:.controlBackgroundColor),in:RoundedRectangle(cornerRadius:10))
            if let list=job.attempts {
                HStack { Text("Ход проверки").font(.headline); Spacer()
                    if let active=list.first(where:{!$0.done}),let total=active.total,total>0 {
                        Text("Текущая попытка · \(active.frames) из \(total) кадров").foregroundStyle(.secondary).font(.callout)
                    }
                }
                if let step=job.step,job.state=="error" || job.state=="paused" || step.contains("подготовка"){Text(step).foregroundStyle(.secondary)}
                VStack(spacing:0) {
                    line("Попытка","Запись","Задания","Кадры","Состояние").foregroundStyle(.secondary).font(.caption).frame(height:30).background(Color.secondary.opacity(0.07))
                    ScrollView {
                        VStack(spacing:0) {
                            ForEach(list.indices,id:\.self) { i in
                                let a=list[i]
                                let active=i==list.firstIndex(where:{!$0.done})
                                line("№ \(i+1)",duration(a.seconds),a.tasks>0 ? "\(a.tasks)" : "—",a.frames>0 ? "\(a.frames)" : "—",a.done ? "Готово" : active ? status(job) : "Ожидает")
                                    .foregroundStyle(active ? accent : Color.primary)
                                    .frame(height:33).background(active ? accent.opacity(0.07) : Color.clear)
                                if active,let total=a.total,total>0 {
                                    ProgressView(value:min(Double(a.frames)/Double(total),1)).controlSize(.small)
                                }
                                Divider()
                            }
                        }
                    }
                }.background(Color(nsColor:.controlBackgroundColor)).clipShape(RoundedRectangle(cornerRadius:9))
            } else {
                Text("Заявка · "+job.id).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                ProgressView(value:Double(job.checked),total:Double(max(job.count,1)))
                if job.state=="waiting" { Text("Подготовка записей начнётся после вашего одобрения.") }
                Spacer()
            }
            HStack {
                if job.hasReport==true {
                    Button(action:agent.showReport){Label("Открыть отчёт",systemImage:"doc.text.magnifyingglass")}.buttonStyle(.borderedProminent)
                }
                Spacer()
                if job.id=="archive" && job.state=="ready" {
                    Button(action:agent.pauseArchive){Label("Приостановить",systemImage:"pause")}
                }
                if ["waiting","error","paused"].contains(job.state) {
                    Button("Отклонить",role:.destructive){ agent.decide(job,false) }
                    Button(job.state=="waiting" ? "Одобрить" : "Продолжить"){agent.decide(job,true)}.buttonStyle(.borderedProminent)
                }
            }.controlSize(.large)
        }.padding(20).frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.topLeading)
    }

    func line(_ name:String,_ time:String,_ tasks:String,_ frames:String,_ phase:String) -> some View {
        HStack(spacing:6) {
            Text(name).frame(maxWidth:.infinity,alignment:.leading)
            Text(time).frame(width:75,alignment:.leading)
            Text(tasks).frame(width:72,alignment:.leading)
            Text(frames).frame(width:65,alignment:.leading)
            Text(phase).frame(width:148,alignment:.leading)
        }.monospacedDigit().padding(.horizontal,12)
    }
}
