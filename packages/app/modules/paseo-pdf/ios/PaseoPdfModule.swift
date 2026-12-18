import ExpoModulesCore
import PDFKit
import UIKit

public final class PaseoPdfModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PaseoPdf")
    View(PaseoPdfView.self) {
      Events("onPageResult")
      AsyncFunction("loadPdf") { (view: PaseoPdfView, input: Data) throws in
        try view.load(input)
      }
      Prop("pageIndex") { (view: PaseoPdfView, index: Int) in
        view.setPage(index)
      }
    }
  }
}

private enum PdfError: Error {
  case invalidDocument
}

private struct Frame {
  let count: Int
  let image: CGImage
}

// Render only the page contents. No PDFView, navigation, actions or annotation UI.
private func render(_ input: Data, index: Int) -> Frame? {
  guard let document = PDFDocument(data: input), !document.isLocked,
        (1...500).contains(document.pageCount), (0..<document.pageCount).contains(index),
        let page = document.page(at: index)?.pageRef else { return nil }

  let rect = page.getBoxRect(.mediaBox)
  guard (1...14400).contains(rect.width), (1...14400).contains(rect.height),
        rect.origin.x.isFinite, rect.origin.y.isFinite else { return nil }
  let rotated = page.rotationAngle % 180 != 0
  let scale = 2048 / max(rect.width, rect.height)
  let width = max(1, Int((rotated ? rect.height : rect.width) * scale))
  let height = max(1, Int((rotated ? rect.width : rect.height) * scale))
  guard let context = CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
  ) else { return nil }
  let bounds = CGRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height))
  context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
  context.fill(bounds)
  let transform = page.getDrawingTransform(.mediaBox, rect: bounds, rotate: 0, preserveAspectRatio: true)
  guard [transform.a, transform.b, transform.c, transform.d, transform.tx, transform.ty]
    .allSatisfy({ $0.isFinite }) else { return nil }
  context.concatenate(transform)
  context.drawPDFPage(page)
  guard let image = context.makeImage() else { return nil }
  return Frame(count: document.pageCount, image: image)
}

final class PaseoPdfView: ExpoView {
  private static let worker = DispatchQueue(label: "sh.paseo.pdf", qos: .userInitiated)
  let onPageResult = EventDispatcher()
  private var input: Data?
  private var page = 0
  private var generation = 0
  private var task: DispatchWorkItem?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    layer.contentsGravity = .resizeAspect
    isUserInteractionEnabled = false
  }

  func load(_ bytes: Data) throws {
    guard (8...8 * 1024 * 1024).contains(bytes.count),
          String(decoding: bytes.prefix(8), as: UTF8.self)
            .range(of: #"^%PDF-[0-9]\.[0-9]"#, options: .regularExpression) != nil
    else { throw PdfError.invalidDocument }
    input = bytes
    update()
  }

  func setPage(_ index: Int) {
    if page == index { return }
    page = index
    update()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    update()
  }

  private func update() {
    generation += 1
    task?.cancel()
    task = nil
    layer.contents = nil
    guard window != nil, let bytes = input else { return }
    let current = generation
    let index = page
    let work = DispatchWorkItem { [weak self] in
      let frame = autoreleasepool { render(bytes, index: index) }
      DispatchQueue.main.async { [weak self] in
        guard let view = self, view.generation == current else { return }
        view.task = nil
        view.layer.contents = frame?.image
        view.onPageResult([
          "page": index,
          "count": frame?.count ?? 0,
          "width": frame?.image.width ?? 0,
          "height": frame?.image.height ?? 0
        ])
      }
    }
    task = work
    Self.worker.async(execute: work)
  }
}
