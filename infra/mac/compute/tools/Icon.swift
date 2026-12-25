import AppKit

// Сборка значка для Finder и Dock из фирменного векторного ресурса сайта.
// Для малых размеров увеличиваем буквы.
let logo = NSImage(contentsOfFile: CommandLine.arguments[1])!
let folder = URL(fileURLWithPath: CommandLine.arguments[2])
let ink = NSColor(srgbRed: 0.045, green: 0.22, blue: 0.165, alpha: 1)

func render(_ pixels: Int) -> Data {
  let picture = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  let context = NSGraphicsContext(bitmapImageRep: picture)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = context
  let scale = CGFloat(pixels) / 1024
  context.cgContext.scaleBy(x: scale, y: scale)
  let small = pixels <= 64
  // Система добавляет поля и тень сама. Заполняем всю плитку одним рисунком.
  let tile = NSRect(x: 0, y: 0, width: 1024, height: 1024)
  logo.draw(in: tile)
  let rect = small
    ? NSRect(x: 462, y: 36, width: 520, height: 374)
    : NSRect(x: 496, y: 36, width: 486, height: 329)
  let badge = NSBezierPath(roundedRect: rect, xRadius: 92, yRadius: 92)
  NSColor.white.setStroke()
  badge.lineWidth = 28
  badge.stroke()
  NSGradient(starting: NSColor(srgbRed: 0.075, green: 0.34, blue: 0.245, alpha: 1), ending: ink)!
    .draw(in: badge, angle: -75)
  let font = NSFont.systemFont(ofSize: small ? 261 : 226, weight: .heavy)
  let title = NSAttributedString(
    string: "ИИ", attributes: [.font: font, .foregroundColor: NSColor.white, .kern: -6])
  title.draw(
    at: NSPoint(
      x: rect.midX - title.size().width / 2,
      y: rect.midY - font.capHeight / 2 + font.descender))
  NSGraphicsContext.restoreGraphicsState()
  return picture.representation(using: .png, properties: [:])!
}
for size in [16, 32, 128, 256, 512] {
  for density in [1, 2] {
    let file = "icon_\(size)x\(size)" + (density == 2 ? "@2x" : "") + ".png"
    try render(size * density).write(to: folder.appendingPathComponent(file))
  }
}
