import Foundation
import PDFKit
import CoreGraphics
import ImageIO

// Popbook High-Speed macOS Native PDF Page -> White-Background JPEG Renderer
// Usage:
//   render_pdf_page <pdf_path> <1_based_page_num> <out_jpg_path> [target_width_px=1024] [jpeg_quality=0.82]

let startTime = CFAbsoluteTimeGetCurrent()
let args = CommandLine.arguments

guard args.count >= 4 else {
    fputs("Usage: render_pdf_page <pdf_path> <1_based_page_num> <out_jpg_path> [target_width_px=1024] [jpeg_quality=0.82]\n", stderr)
    exit(1)
}

let pdfPath = args[1]
guard let pageNum = Int(args[2]), pageNum >= 1 else {
    fputs("Error: <1_based_page_num> must be a positive integer, got '\(args[2])'\n", stderr)
    exit(1)
}
let outJpgPath = args[3]
let targetWidth = args.count >= 5 ? (Int(args[4]) ?? 1024) : 1024
let jpegQuality = args.count >= 6 ? max(0.1, min(1.0, Double(args[5]) ?? 0.82)) : 0.82

guard targetWidth >= 64 && targetWidth <= 4096 else {
    fputs("Error: target_width_px (\(targetWidth)) must be in [64, 4096]\n", stderr)
    exit(1)
}

let pdfURL = URL(fileURLWithPath: pdfPath)
guard FileManager.default.fileExists(atPath: pdfPath),
      let doc = PDFDocument(url: pdfURL) else {
    fputs("Error: Failed to open PDF at '\(pdfPath)'\n", stderr)
    exit(2)
}

let totalPages = doc.pageCount
guard pageNum <= totalPages, let page = doc.page(at: pageNum - 1) else {
    fputs("Error: Page \(pageNum) out of range (1...\(totalPages)) for '\(pdfPath)'\n", stderr)
    exit(3)
}

let mediaBox = page.bounds(for: .mediaBox)
let rot = ((page.rotation % 360) + 360) % 360
let effWidthPt = (rot == 90 || rot == 270) ? mediaBox.height : mediaBox.width
let effHeightPt = (rot == 90 || rot == 270) ? mediaBox.width : mediaBox.height

guard effWidthPt > 1.0 && effHeightPt > 1.0 else {
    fputs("Error: Invalid PDF page mediaBox dimensions (\(effWidthPt)x\(effHeightPt))\n", stderr)
    exit(4)
}

let scale = CGFloat(targetWidth) / effWidthPt
let outW = targetWidth
let outH = max(1, Int((effHeightPt * scale).rounded()))

let colorSpace = CGColorSpaceCreateDeviceRGB()
let bitmapInfo = CGImageAlphaInfo.noneSkipLast.rawValue

guard let ctx = CGContext(
    data: nil,
    width: outW,
    height: outH,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: colorSpace,
    bitmapInfo: bitmapInfo
) else {
    fputs("Error: Failed to allocate CGContext (\(outW)x\(outH))\n", stderr)
    exit(5)
}

// Pure white background to eliminate transparent alpha blackouts in scanned/layered PDFs
ctx.setFillColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 1.0)
ctx.fill(CGRect(x: 0, y: 0, width: outW, height: outH))

ctx.interpolationQuality = .high
ctx.setAllowsAntialiasing(true)
ctx.setShouldAntialias(true)

ctx.saveGState()
ctx.scaleBy(x: scale, y: scale)
if rot == 0 {
    ctx.translateBy(x: -mediaBox.origin.x, y: -mediaBox.origin.y)
}
page.draw(with: .mediaBox, to: ctx)
ctx.restoreGState()

guard let cgImage = ctx.makeImage() else {
    fputs("Error: Failed to extract CGImage from context\n", stderr)
    exit(6)
}

let outURL = URL(fileURLWithPath: outJpgPath)
let parentDir = outURL.deletingLastPathComponent()
do {
    try FileManager.default.createDirectory(at: parentDir, withIntermediateDirectories: true)
} catch {
    fputs("Error: Failed to create output directory '\(parentDir.path)': \(error)\n", stderr)
    exit(7)
}

let tmpPath = outJpgPath + ".tmp.\(ProcessInfo.processInfo.processIdentifier)"
let tmpURL = URL(fileURLWithPath: tmpPath)

guard let dest = CGImageDestinationCreateWithURL(tmpURL as CFURL, "public.jpeg" as CFString, 1, nil) else {
    fputs("Error: Failed to create JPEG image destination at '\(tmpPath)'\n", stderr)
    exit(8)
}

let options: [CFString: Any] = [
    kCGImageDestinationLossyCompressionQuality: jpegQuality
]
CGImageDestinationAddImage(dest, cgImage, options as CFDictionary)

guard CGImageDestinationFinalize(dest) else {
    try? FileManager.default.removeItem(at: tmpURL)
    fputs("Error: Failed to finalize JPEG write to '\(tmpPath)'\n", stderr)
    exit(9)
}

do {
    if FileManager.default.fileExists(atPath: outJpgPath) {
        try FileManager.default.removeItem(at: outURL)
    }
    try FileManager.default.moveItem(at: tmpURL, to: outURL)
} catch {
    try? FileManager.default.removeItem(at: tmpURL)
    fputs("Error: Failed to move rendered JPEG into place '\(outJpgPath)': \(error)\n", stderr)
    exit(10)
}

let elapsedMs = (CFAbsoluteTimeGetCurrent() - startTime) * 1000.0
let attrs = try? FileManager.default.attributesOfItem(atPath: outJpgPath)
let fileBytes = (attrs?[.size] as? NSNumber)?.intValue ?? 0

let summary: [String: Any] = [
    "ok": true,
    "pdfPage": pageNum,
    "totalPages": totalPages,
    "widthPx": outW,
    "heightPx": outH,
    "bytes": fileBytes,
    "elapsedMs": round(elapsedMs * 100.0) / 100.0,
    "outPath": outJpgPath
]

if let jsonData = try? JSONSerialization.data(withJSONObject: summary, options: [.sortedKeys]),
   let jsonStr = String(data: jsonData, encoding: .utf8) {
    print(jsonStr)
}
