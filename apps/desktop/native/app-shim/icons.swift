import AppKit

let output = CommandLine.arguments[1]
let kind = CommandLine.arguments[2]
let sizes = [16, 32, 128, 256, 512]
for size in sizes {
    for scale in 1...2 {
        let pixels = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels,
            pixelsHigh: pixels, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
            isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        let context = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        let s = CGFloat(pixels)
        let card = NSBezierPath(roundedRect: NSRect(x: s * 0.06, y: s * 0.06,
            width: s * 0.88, height: s * 0.88), xRadius: s * 0.2, yRadius: s * 0.2)
        (kind == "notes" ? NSColor.systemOrange : NSColor.systemIndigo).setFill()
        card.fill()
        NSColor.white.setFill()
        if kind == "notes" {
            for row in 0..<3 {
                NSBezierPath(roundedRect: NSRect(x: s * 0.25, y: s * (0.30 + Double(row) * 0.16),
                    width: s * (row == 0 ? 0.34 : 0.50), height: s * 0.065),
                    xRadius: s * 0.03, yRadius: s * 0.03).fill()
            }
        } else {
            for column in 0..<3 {
                NSBezierPath(roundedRect: NSRect(x: s * (0.23 + Double(column) * 0.20), y: s * 0.28,
                    width: s * 0.14, height: s * (column == 1 ? 0.45 : 0.31)),
                    xRadius: s * 0.04, yRadius: s * 0.04).fill()
            }
        }
        NSGraphicsContext.restoreGraphicsState()
        let suffix = scale == 2 ? "@2x" : ""
        let file = URL(fileURLWithPath: output).appendingPathComponent("icon_\(size)x\(size)\(suffix).png")
        try bitmap.representation(using: .png, properties: [:])!.write(to: file)
    }
}
