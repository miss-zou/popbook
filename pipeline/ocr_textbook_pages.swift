import Foundation
import PDFKit
import CoreGraphics
import Vision

// High-speed macOS native PDFKit + Apple Vision batch OCR + BSDB Orange Anchor extractor.
// Uses exact same mediaBox/rotation rendering geometry as render_pdf_page.swift
// so normalized [x1, y1, x2, y2] (top-left origin) aligns 1:1 with rendered page JPEGs.
//
// Usage:
//   ocr_textbook_pages <pdf_path> <pages_csv> <out_json_path> [target_width_px=1400] [concurrency=4]

struct OCRLine: Encodable {
    let t: String
    let b: [Double]
    let c: Double
}

struct OrangeMarker: Encodable {
    let b: [Double]
    let kind: String      // "dot" or "num" or "unknown"
    let label: String     // optional OCR label if recognized on crop
    let fill_ratio: Double
}

struct PageOCRResult: Encodable {
    let pdf_page: Int
    let width_px: Int
    let height_px: Int
    let rotation: Int
    let footer_y: Double?
    let orange_markers: [OrangeMarker]
    let ocr_lines: [OCRLine]
}

struct BatchOCROutput: Encodable {
    let pdf_path: String
    let total_pdf_pages: Int
    let elapsed_ms: Double
    let pages: [PageOCRResult]
}

@inline(__always)
func round4(_ v: Double) -> Double {
    let clamped = max(0.0, min(1.0, v))
    return (clamped * 10000.0).rounded() / 10000.0
}

@inline(__always)
func round3(_ v: Double) -> Double {
    return (v * 1000.0).rounded() / 1000.0
}

struct RenderedPage {
    let cgImage: CGImage
    let pixels: [UInt8]
    let width: Int
    let height: Int
    let rotation: Int
}

func renderPage(_ page: PDFPage, targetWidth: Int) -> RenderedPage? {
    let mediaBox = page.bounds(for: .mediaBox)
    let rot = ((page.rotation % 360) + 360) % 360
    let effWidthPt = (rot == 90 || rot == 270) ? mediaBox.height : mediaBox.width
    let effHeightPt = (rot == 90 || rot == 270) ? mediaBox.width : mediaBox.height
    guard effWidthPt > 1.0 && effHeightPt > 1.0 else { return nil }

    let scale = CGFloat(targetWidth) / effWidthPt
    let outW = targetWidth
    let outH = max(1, Int((effHeightPt * scale).rounded()))
    let bytesPerRow = outW * 4
    var pixels = [UInt8](repeating: 255, count: bytesPerRow * outH)

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bitmapInfo = CGImageAlphaInfo.noneSkipLast.rawValue

    var cgImageOut: CGImage? = nil
    pixels.withUnsafeMutableBytes { rawBuf in
        guard let basePtr = rawBuf.baseAddress else { return }
        guard let ctx = CGContext(
            data: basePtr,
            width: outW,
            height: outH,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: colorSpace,
            bitmapInfo: bitmapInfo
        ) else { return }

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

        cgImageOut = ctx.makeImage()
    }

    guard let cgImage = cgImageOut else { return nil }
    return RenderedPage(cgImage: cgImage, pixels: pixels, width: outW, height: outH, rotation: rot)
}

// Detect BSDB green dotted footer line near y in [0.915, 0.945]
func detectFooterLineY(pixels: [UInt8], width: Int, height: Int) -> Double? {
    let yStart = Int(Double(height) * 0.915)
    let yEnd = Int(Double(height) * 0.945)
    let xStart = Int(Double(width) * 0.10)
    let xEnd = Int(Double(width) * 0.88)
    let stride = width * 4

    var bestY = -1
    var bestCount = 0
    for y in yStart..<yEnd {
        let rowOff = y * stride
        var greenCnt = 0
        for x in Swift.stride(from: xStart, to: xEnd, by: 2) {
            let off = rowOff + x * 4
            let r = Int(pixels[off])
            let g = Int(pixels[off + 1])
            let b = Int(pixels[off + 2])
            // BSDB sage/olive green dotted line: G > R, G > B, light-mid saturation
            if g > 140 && g < 235 && (g - r) >= 8 && (g - b) >= 18 && r > 110 {
                greenCnt += 1
            }
        }
        if greenCnt > bestCount {
            bestCount = greenCnt
            bestY = y
        }
    }
    if bestCount >= 35 && bestY > 0 {
        return round4(Double(bestY) / Double(height))
    }
    return nil
}

// Detect BSDB orange bullets (●) and orange exercise numerals (1., 2., ..., 12.)
// Downsamples to 2x2 grid for ultra-fast connected-component labeling (< 1ms).
func detectOrangeMarkers(pixels: [UInt8], width: Int, height: Int, cgImage: CGImage) -> [OrangeMarker] {
    let step = 2
    let gw = width / step
    let gh = height / step
    let stride = width * 4

    // Scan left margin [0.055..0.195] and middle-column start [0.46..0.58]
    // Top-bottom [0.075..0.915]
    let yMinG = Int(Double(gh) * 0.075)
    let yMaxG = Int(Double(gh) * 0.915)
    let bands: [(Int, Int)] = [
        (Int(Double(gw) * 0.055), Int(Double(gw) * 0.205)),
        (Int(Double(gw) * 0.440), Int(Double(gw) * 0.600))
    ]

    var mask = [UInt8](repeating: 0, count: gw * gh)
    for (x0, x1) in bands {
        for gy in yMinG..<yMaxG {
            let py = gy * step
            let rowOff = py * stride
            let maskRow = gy * gw
            for gx in x0..<x1 {
                let px = gx * step
                let off = rowOff + px * 4
                let r = Int(pixels[off])
                let g = Int(pixels[off + 1])
                let b = Int(pixels[off + 2])
                // BSDB signature orange/amber: high R, mid G, low B
                if r >= 175 && g >= 65 && g <= 185 && b <= 95 && (r - b) >= 105 && (r - g) >= 28 {
                    mask[maskRow + gx] = 1
                }
            }
        }
    }

    // Connected components with horizontal merge radius of 5 grid cells (~10px) so "1" + "." or "10." stay one marker!
    var visited = [UInt8](repeating: 0, count: gw * gh)
    var rawBoxes: [(minX: Int, minY: Int, maxX: Int, maxY: Int, count: Int)] = []
    var stack: [Int] = []
    stack.reserveCapacity(512)

    for (x0, x1) in bands {
        for gy in yMinG..<yMaxG {
            for gx in x0..<x1 {
                let idx = gy * gw + gx
                if mask[idx] == 0 || visited[idx] != 0 { continue }
                visited[idx] = 1
                stack.removeAll(keepingCapacity: true)
                stack.append(idx)
                var minX = gx, maxX = gx, minY = gy, maxY = gy, cnt = 0
                while let cur = stack.popLast() {
                    let cy = cur / gw
                    let cx = cur % gw
                    cnt += 1
                    if cx < minX { minX = cx }
                    if cx > maxX { maxX = cx }
                    if cy < minY { minY = cy }
                    if cy > maxY { maxY = cy }
                    // Neighbor search: ±3 vertically, ±6 horizontally (bridges digit + period)
                    let ny0 = max(yMinG, cy - 3)
                    let ny1 = min(yMaxG - 1, cy + 3)
                    let nx0 = max(x0, cx - 6)
                    let nx1 = min(x1 - 1, cx + 6)
                    for ny in ny0...ny1 {
                        let nRow = ny * gw
                        for nx in nx0...nx1 {
                            let nIdx = nRow + nx
                            if mask[nIdx] != 0 && visited[nIdx] == 0 {
                                visited[nIdx] = 1
                                stack.append(nIdx)
                            }
                        }
                    }
                }
                if cnt >= 18 {
                    rawBoxes.append((minX, minY, maxX, maxY, cnt))
                }
            }
        }
    }

    var markers: [OrangeMarker] = []
    for box in rawBoxes {
        let bx1 = Double(box.minX * step) / Double(width)
        let by1 = Double(box.minY * step) / Double(height)
        let bx2 = Double((box.maxX + 1) * step) / Double(width)
        let by2 = Double((box.maxY + 1) * step) / Double(height)
        let bw = bx2 - bx1
        let bh = by2 - by1
        // Filter size: BSDB markers have height in [0.011, 0.032], width in [0.010, 0.055]
        if bh < 0.010 || bh > 0.034 || bw < 0.009 || bw > 0.058 { continue }
        let areaGrid = max(1, (box.maxX - box.minX + 1) * (box.maxY - box.minY + 1))
        let fillRatio = Double(box.count) / Double(areaGrid)
        // Reject hollow orange answer boxes (□ / ○) which have fill_ratio ~ 0.08..0.22
        if fillRatio < 0.27 { continue }

        // Check clean white margin immediately to the left (avoid orange pixels inside illustrations)
        let checkX1 = max(0, box.minX * step - Int(Double(width) * 0.018))
        let checkX2 = max(checkX1 + 1, box.minX * step - 4)
        let checkY1 = max(0, box.minY * step)
        let checkY2 = min(height - 1, (box.maxY + 1) * step)
        var nonWhiteLeft = 0
        var totalLeft = 0
        for py in Swift.stride(from: checkY1, to: checkY2, by: 2) {
            let rowOff = py * stride
            for px in Swift.stride(from: checkX1, to: checkX2, by: 2) {
                let off = rowOff + px * 4
                let r = Int(pixels[off]), g = Int(pixels[off + 1]), b = Int(pixels[off + 2])
                totalLeft += 1
                if r < 232 || g < 232 || b < 232 {
                    nonWhiteLeft += 1
                }
            }
        }
        if totalLeft > 0 && Double(nonWhiteLeft) / Double(totalLeft) > 0.14 {
            continue
        }

        // Also check top strip isn't continuous illustration color
        let checkAboveY1 = max(0, box.minY * step - 12)
        let checkAboveY2 = max(checkAboveY1 + 1, box.minY * step - 4)
        var nonWhiteAbove = 0
        var totalAbove = 0
        for py in Swift.stride(from: checkAboveY1, to: checkAboveY2, by: 2) {
            let rowOff = py * stride
            for px in Swift.stride(from: box.minX * step, to: min(width, (box.maxX + 1) * step), by: 2) {
                let off = rowOff + px * 4
                let r = Int(pixels[off]), g = Int(pixels[off + 1]), b = Int(pixels[off + 2])
                totalAbove += 1
                if r < 230 || g < 230 || b < 230 {
                    nonWhiteAbove += 1
                }
            }
        }
        if totalAbove > 0 && Double(nonWhiteAbove) / Double(totalAbove) > 0.25 {
            continue
        }

        // Distinguish orange bullet dot (●) vs orange exercise number (1., 2., ...)
        // Orange dot is circular (aspectPx ~ 0.80..1.28) with high fill ratio (>= 0.58)
        let aspectPx = (bw * Double(width)) / max(1.0, bh * Double(height))
        let kind = (fillRatio >= 0.58 && aspectPx >= 0.78 && aspectPx <= 1.28 && bw <= 0.036) ? "dot" : "num"

        markers.append(OrangeMarker(
            b: [round4(bx1), round4(by1), round4(bx2), round4(by2)],
            kind: kind,
            label: "",
            fill_ratio: round3(fillRatio)
        ))
    }

    markers.sort { a, b in
        if abs(a.b[1] - b.b[1]) > 0.015 {
            return a.b[1] < b.b[1]
        }
        return a.b[0] < b.b[0]
    }
    return markers
}

func runVisionOCR(cgImage: CGImage) -> [OCRLine] {
    var extracted: [(text: String, x1: Double, y1: Double, x2: Double, y2: Double, conf: Double)] = []
    let req = VNRecognizeTextRequest { request, _ in
        guard let observations = request.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let text = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }
            let bb = obs.boundingBox
            // Vision origin is bottom-left; convert to top-left origin [x1, y1, x2, y2]
            let x1 = Double(bb.minX)
            let y1 = 1.0 - Double(bb.maxY)
            let x2 = Double(bb.maxX)
            let y2 = 1.0 - Double(bb.minY)
            if x2 <= x1 || y2 <= y1 { continue }
            extracted.append((text, x1, y1, x2, y2, Double(top.confidence)))
        }
    }
    req.recognitionLevel = .accurate
    req.recognitionLanguages = ["zh-Hans", "en-US"]
    req.usesLanguageCorrection = true

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    do {
        try handler.perform([req])
    } catch {
        return []
    }

    extracted.sort { a, b in
        let midA = (a.y1 + a.y2) * 0.5
        let midB = (b.y1 + b.y2) * 0.5
        let minH = min(a.y2 - a.y1, b.y2 - b.y1)
        let rowTol = max(0.012, minH * 0.65)
        if abs(midA - midB) > rowTol {
            return midA < midB
        }
        return a.x1 < b.x1
    }

    return extracted.map { item in
        OCRLine(
            t: item.text,
            b: [round4(item.x1), round4(item.y1), round4(item.x2), round4(item.y2)],
            c: round3(item.conf)
        )
    }
}

func parsePageNumbers(_ csv: String, maxPage: Int) -> [Int] {
    var seen = Set<Int>()
    var pages: [Int] = []
    for part in csv.split(separator: ",") {
        let trimmed = part.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.contains("-") {
            let bounds = trimmed.split(separator: "-").compactMap { Int($0) }
            if bounds.count == 2 {
                let lo = max(1, bounds[0])
                let hi = min(maxPage, bounds[1])
                if lo <= hi {
                    for p in lo...hi where !seen.contains(p) {
                        seen.insert(p)
                        pages.append(p)
                    }
                }
            }
        } else if let p = Int(trimmed), p >= 1, p <= maxPage, !seen.contains(p) {
            seen.insert(p)
            pages.append(p)
        }
    }
    return pages
}

let t0 = CFAbsoluteTimeGetCurrent()
let args = CommandLine.arguments
guard args.count >= 4 else {
    fputs("Usage: ocr_textbook_pages <pdf_path> <pages_csv> <out_json_path> [target_width_px=1400] [concurrency=4]\n", stderr)
    exit(1)
}

let pdfPath = args[1]
let pagesCsv = args[2]
let outPath = args[3]
let targetWidth = args.count >= 5 ? max(800, min(3000, Int(args[4]) ?? 1400)) : 1400
let concurrency = args.count >= 6 ? max(1, min(12, Int(args[5]) ?? 4)) : 4

guard FileManager.default.fileExists(atPath: pdfPath),
      let doc = PDFDocument(url: URL(fileURLWithPath: pdfPath)) else {
    fputs("Error: Failed to open PDF at '\(pdfPath)'\n", stderr)
    exit(2)
}

let totalPages = doc.pageCount
let requestedPages = parsePageNumbers(pagesCsv, maxPage: totalPages)
guard !requestedPages.isEmpty else {
    fputs("Error: No valid pages in '\(pagesCsv)' (totalPages=\(totalPages))\n", stderr)
    exit(3)
}

let ocrQueue = DispatchQueue(label: "popbook.vision.ocr", attributes: .concurrent)
let inflightSem = DispatchSemaphore(value: concurrency)
let group = DispatchGroup()
let lock = NSLock()
var resultsByPage = [Int: PageOCRResult]()

for p1 in requestedPages {
    inflightSem.wait()
    var rendered: RenderedPage? = nil
    autoreleasepool {
        if let page = doc.page(at: p1 - 1) {
            rendered = renderPage(page, targetWidth: targetWidth)
        }
    }
    guard let rp = rendered else {
        inflightSem.signal()
        continue
    }
    group.enter()
    ocrQueue.async {
        defer {
            inflightSem.signal()
            group.leave()
        }
        autoreleasepool {
            let lines = runVisionOCR(cgImage: rp.cgImage)
            let footerY = detectFooterLineY(pixels: rp.pixels, width: rp.width, height: rp.height)
            let markers = detectOrangeMarkers(pixels: rp.pixels, width: rp.width, height: rp.height, cgImage: rp.cgImage)
            let res = PageOCRResult(
                pdf_page: p1,
                width_px: rp.width,
                height_px: rp.height,
                rotation: rp.rotation,
                footer_y: footerY,
                orange_markers: markers,
                ocr_lines: lines
            )
            lock.lock()
            resultsByPage[p1] = res
            lock.unlock()
        }
    }
}

group.wait()

let orderedResults = requestedPages.compactMap { resultsByPage[$0] }
let elapsedMs = ((CFAbsoluteTimeGetCurrent() - t0) * 1000.0 * 100.0).rounded() / 100.0

let payload = BatchOCROutput(
    pdf_path: pdfPath,
    total_pdf_pages: totalPages,
    elapsed_ms: elapsedMs,
    pages: orderedResults
)

let encoder = JSONEncoder()
do {
    let data = try encoder.encode(payload)
    let outURL = URL(fileURLWithPath: outPath)
    try FileManager.default.createDirectory(at: outURL.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: outURL, options: .atomic)
    let summary = "{\"ok\":true,\"pages\":\(orderedResults.count),\"elapsedMs\":\(elapsedMs),\"outPath\":\"\(outPath)\"}"
    print(summary)
} catch {
    fputs("Error: Failed to encode/write JSON to '\(outPath)': \(error)\n", stderr)
    exit(4)
}
