import Foundation
import PDFKit
import AppKit
import Vision

// Reusable macOS native PDFKit + Apple Vision CLI engine for Popbook Textbook Pipeline
// Subcommands:
//   info <pdf_path>
//   ocr <pdf_path> <pages_spec>          (e.g., "1-8" or "1,5,10,20")
//   scan_units <pdf_path>                (fast top-band OCR across all pages to locate "第X单元" & print page numbers)
//   slice <pdf_path> <pdf_page_1based> <out_png> [scale=2.2] [crop=x,y,w,h normalized 0..1 top-left origin]

func parsePagesSpec(_ spec: String, maxPage: Int) -> [Int] {
    var result: [Int] = []
    for part in spec.split(separator: ",") {
        let trimmed = part.trimmingCharacters(in: .whitespaces)
        if trimmed.contains("-") {
            let bounds = trimmed.split(separator: "-").compactMap { Int($0) }
            if bounds.count == 2 {
                let lo = max(1, bounds[0])
                let hi = min(maxPage, bounds[1])
                if lo <= hi {
                    result.append(contentsOf: lo...hi)
                }
            }
        } else if let p = Int(trimmed), p >= 1, p <= maxPage {
            result.append(p)
        }
    }
    return result
}

func renderPageCGImage(_ page: PDFPage, scale: CGFloat, cropNormalized: CGRect? = nil) -> CGImage? {
    let mediaBox = page.bounds(for: .mediaBox)
    let fullW = Int(mediaBox.width * scale)
    let fullH = Int(mediaBox.height * scale)
    guard fullW > 0, fullH > 0 else { return nil }

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: fullW,
        height: fullH,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: fullW, height: fullH))
    ctx.saveGState()
    ctx.scaleBy(x: scale, y: scale)
    ctx.translateBy(x: -mediaBox.origin.x, y: -mediaBox.origin.y)
    page.draw(with: .mediaBox, to: ctx)
    ctx.restoreGState()

    guard let fullImg = ctx.makeImage() else { return nil }
    if let crop = cropNormalized {
        let cx = max(0, min(CGFloat(fullW - 1), crop.origin.x * CGFloat(fullW)))
        let cy = max(0, min(CGFloat(fullH - 1), crop.origin.y * CGFloat(fullH)))
        let cw = max(1, min(CGFloat(fullW) - cx, crop.size.width * CGFloat(fullW)))
        let ch = max(1, min(CGFloat(fullH) - cy, crop.size.height * CGFloat(fullH)))
        return fullImg.cropping(to: CGRect(x: cx, y: cy, width: cw, height: ch))
    }
    return fullImg
}

func recognizeChineseText(_ cgImage: CGImage, fast: Bool = false) -> [String] {
    var lines: [String] = []
    let req = VNRecognizeTextRequest { request, _ in
        guard let obs = request.results as? [VNRecognizedTextObservation] else { return }
        // Sort top-to-bottom (Vision y=0 is bottom)
        let sorted = obs.sorted { a, b in
            if abs(a.boundingBox.midY - b.boundingBox.midY) > 0.018 {
                return a.boundingBox.midY > b.boundingBox.midY
            }
            return a.boundingBox.minX < b.boundingBox.minX
        }
        for o in sorted {
            if let top = o.topCandidates(1).first {
                lines.append(top.string)
            }
        }
    }
    req.recognitionLevel = fast ? .fast : .accurate
    req.recognitionLanguages = ["zh-Hans", "en-US"]
    req.usesLanguageCorrection = !fast
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try? handler.perform([req])
    return lines
}

func savePNG(_ cgImage: CGImage, to outPath: String) -> Bool {
    let rep = NSBitmapImageRep(cgImage: cgImage)
    guard let pngData = rep.representation(using: .png, properties: [:]) else { return false }
    let url = URL(fileURLWithPath: outPath)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    do {
        try pngData.write(to: url)
        return true
    } catch {
        return false
    }
}

let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("Usage: pdf_engine <info|ocr|scan_units|slice> <pdf_path> ...\n", stderr)
    exit(1)
}

let cmd = args[1]
let pdfPath = args[2]
guard let doc = PDFDocument(url: URL(fileURLWithPath: pdfPath)) else {
    fputs("Failed to open PDF: \(pdfPath)\n", stderr)
    exit(2)
}

let pageCount = doc.pageCount

if cmd == "info" {
    var embeddedTextPages = 0
    var sampleW: Double = 0
    var sampleH: Double = 0
    for i in 0..<min(pageCount, 12) {
        if let p = doc.page(at: i) {
            if i == min(2, pageCount - 1) {
                let b = p.bounds(for: .mediaBox)
                sampleW = Double(b.width)
                sampleH = Double(b.height)
            }
            if let s = p.string, s.trimmingCharacters(in: .whitespacesAndNewlines).count > 10 {
                embeddedTextPages += 1
            }
        }
    }
    let out: [String: Any] = [
        "pdfPath": pdfPath,
        "pageCount": pageCount,
        "sampleWidthPt": round(sampleW * 10) / 10,
        "sampleHeightPt": round(sampleH * 10) / 10,
        "embeddedTextSamplePages": embeddedTextPages
    ]
    if let data = try? JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys]),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
} else if cmd == "ocr" {
    let spec = args.count >= 4 ? args[3] : "1-6"
    let pages = parsePagesSpec(spec, maxPage: pageCount)
    var results: [[String: Any]] = []
    for p1 in pages {
        guard let page = doc.page(at: p1 - 1) else { continue }
        let embedded = page.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        var ocrLines: [String] = []
        if let img = renderPageCGImage(page, scale: 1.6) {
            ocrLines = recognizeChineseText(img, fast: false)
        }
        results.append([
            "pdfPage": p1,
            "embeddedText": embedded,
            "ocrLines": ocrLines
        ])
    }
    if let data = try? JSONSerialization.data(withJSONObject: results, options: [.prettyPrinted]),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
} else if cmd == "scan_units" {
    // Scan top 28% and bottom 10% of every page at accurate/moderate resolution to extract unit headers, lesson titles & print page numbers!
    var hits: [[String: Any]] = []
    for p1 in 1...pageCount {
        guard let page = doc.page(at: p1 - 1) else { continue }
        var topLines: [String] = []
        var bottomLines: [String] = []
        if let topImg = renderPageCGImage(page, scale: 1.5, cropNormalized: CGRect(x: 0, y: 0, width: 1, height: 0.30)) {
            topLines = recognizeChineseText(topImg, fast: false)
        }
        if let botImg = renderPageCGImage(page, scale: 1.5, cropNormalized: CGRect(x: 0, y: 0.90, width: 1, height: 0.10)) {
            bottomLines = recognizeChineseText(botImg, fast: true)
        }
        let joinedTop = topLines.joined(separator: " | ")
        let joinedBot = bottomLines.joined(separator: " | ")
        hits.append([
            "pdfPage": p1,
            "top": joinedTop,
            "bottom": joinedBot
        ])
    }
    if let data = try? JSONSerialization.data(withJSONObject: hits, options: [.prettyPrinted]),
       let str = String(data: data, encoding: .utf8) {
        print(str)
    }
} else if cmd == "slice" {
    guard args.count >= 5, let p1 = Int(args[3]) else {
        fputs("Usage: pdf_engine slice <pdf_path> <pdf_page_1based> <out_png> [scale] [x,y,w,h]\n", stderr)
        exit(3)
    }
    let outPng = args[4]
    let scale = args.count >= 6 ? CGFloat(Double(args[5]) ?? 2.2) : 2.2
    var cropRect: CGRect? = nil
    if args.count >= 7 {
        let nums = args[6].split(separator: ",").compactMap { Double($0) }
        if nums.count == 4 {
            cropRect = CGRect(x: nums[0], y: nums[1], width: nums[2], height: nums[3])
        }
    }
    guard p1 >= 1, p1 <= pageCount, let page = doc.page(at: p1 - 1),
          let cgImg = renderPageCGImage(page, scale: scale, cropNormalized: cropRect) else {
        fputs("Failed to render page \(p1)\n", stderr)
        exit(4)
    }
    if savePNG(cgImg, to: outPng) {
        print("Saved \(outPng) (\(cgImg.width)x\(cgImg.height))")
    } else {
        fputs("Failed to write PNG: \(outPng)\n", stderr)
        exit(5)
    }
}
