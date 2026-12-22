import AppKit
import Foundation
import WebKit

// MARK: - CLI Types

enum Paper {
    case a4
    case letter

    var portraitSize: NSSize {
        switch self {
        case .a4: return NSSize(width: 595, height: 842)
        case .letter: return NSSize(width: 612, height: 792)
        }
    }

    static func parse(_ raw: String) -> Paper? {
        switch raw {
        case "A4": return .a4
        case "Letter": return .letter
        default: return nil
        }
    }
}

enum Orientation {
    case portrait
    case landscape

    static func parse(_ raw: String) -> Orientation? {
        switch raw {
        case "portrait": return .portrait
        case "landscape": return .landscape
        default: return nil
        }
    }
}

enum Margins {
    case narrow
    case normal
    case wide

    var points: CGFloat {
        switch self {
        case .narrow: return 34.0
        case .normal: return 51.0
        case .wide: return 74.0
        }
    }

    static func parse(_ raw: String) -> Margins? {
        switch raw {
        case "narrow": return .narrow
        case "normal": return .normal
        case "wide": return .wide
        default: return nil
        }
    }
}

struct CLIOptions {
    let inputURL: URL
    let outputURL: URL
    let paper: Paper
    let orientation: Orientation
    let margins: Margins
}

func failUsage(_ message: String, code: Int32 = 2) -> Never {
    FileHandle.standardError.write(Data("pdf_exporter: \(message)\n".utf8))
    FileHandle.standardError.write(
        Data(
            "Usage: pdf_exporter --input <temp_html_path> --output <temp_pdf_path> --paper <A4|Letter> --orientation <portrait|landscape> --margins <narrow|normal|wide>\n"
                .utf8
        )
    )
    exit(code)
}

func parseCLIArguments() -> CLIOptions {
    var inputPath: String?
    var outputPath: String?
    var paperRaw: String?
    var orientationRaw: String?
    var marginsRaw: String?

    let args = Array(CommandLine.arguments.dropFirst())
    var i = 0

    func requireValue(for flag: String) -> String {
        i += 1
        guard i < args.count, !args[i].hasPrefix("--") else {
            failUsage("missing value for flag \(flag)")
        }
        return args[i]
    }

    while i < args.count {
        let arg = args[i]
        switch arg {
        case "--input":
            guard inputPath == nil else { failUsage("duplicate flag \(arg)") }
            inputPath = requireValue(for: arg)
        case "--output":
            guard outputPath == nil else { failUsage("duplicate flag \(arg)") }
            outputPath = requireValue(for: arg)
        case "--paper":
            guard paperRaw == nil else { failUsage("duplicate flag \(arg)") }
            paperRaw = requireValue(for: arg)
        case "--orientation":
            guard orientationRaw == nil else { failUsage("duplicate flag \(arg)") }
            orientationRaw = requireValue(for: arg)
        case "--margins":
            guard marginsRaw == nil else { failUsage("duplicate flag \(arg)") }
            marginsRaw = requireValue(for: arg)
        default:
            failUsage("unknown or malformed argument: \(arg)")
        }
        i += 1
    }

    guard let inputPath else { failUsage("missing required flag --input") }
    guard let outputPath else { failUsage("missing required flag --output") }
    guard let paperRaw else { failUsage("missing required flag --paper") }
    guard let orientationRaw else { failUsage("missing required flag --orientation") }
    guard let marginsRaw else { failUsage("missing required flag --margins") }

    guard let paper = Paper.parse(paperRaw) else {
        failUsage("invalid --paper value: \(paperRaw) (expected A4|Letter)")
    }
    guard let orientation = Orientation.parse(orientationRaw) else {
        failUsage("invalid --orientation value: \(orientationRaw) (expected portrait|landscape)")
    }
    guard let margins = Margins.parse(marginsRaw) else {
        failUsage("invalid --margins value: \(marginsRaw) (expected narrow|normal|wide)")
    }

    let inputURL = URL(fileURLWithPath: inputPath).standardizedFileURL
    let outputURL = URL(fileURLWithPath: outputPath).standardizedFileURL

    guard FileManager.default.fileExists(atPath: inputURL.path) else {
        failUsage("input file does not exist: \(inputURL.path)")
    }
    guard FileManager.default.isReadableFile(atPath: inputURL.path) else {
        failUsage("input file is not readable: \(inputURL.path)")
    }

    return CLIOptions(
        inputURL: inputURL,
        outputURL: outputURL,
        paper: paper,
        orientation: orientation,
        margins: margins
    )
}

// MARK: - Navigation & Print Delegate

final class PDFExportDelegate: NSObject, WKNavigationDelegate {
    private let inputStandardizedPath: String
    private let inputResolvedPath: String
    private let outputURL: URL
    private let webView: WKWebView
    private let window: NSWindow
    private let paper: Paper
    private let orientation: Orientation
    private let margins: Margins
    private var printStarted = false
    private var finished = false
    private var activeOperation: NSPrintOperation?

    init(
        inputURL: URL,
        outputURL: URL,
        webView: WKWebView,
        window: NSWindow,
        paper: Paper,
        orientation: Orientation,
        margins: Margins
    ) {
        self.inputStandardizedPath = inputURL.standardizedFileURL.path
        self.inputResolvedPath = inputURL.resolvingSymlinksInPath().standardizedFileURL.path
        self.outputURL = outputURL
        self.webView = webView
        self.window = window
        self.paper = paper
        self.orientation = orientation
        self.margins = margins
        super.init()
    }

    func startTimeout() {
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 25.0) { [weak self] in
            guard let self, !self.finished else { return }
            FileHandle.standardError.write(
                Data("pdf_exporter: timed out after 25.0 seconds waiting for PDF export\n".utf8)
            )
            exit(1)
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }

        switch url.scheme?.lowercased() {
        case "data":
            decisionHandler(.allow)
        case "about":
            decisionHandler(url.absoluteString == "about:blank" ? .allow : .cancel)
        case "file":
            let standardized = url.standardizedFileURL.path
            let resolved = url.resolvingSymlinksInPath().standardizedFileURL.path
            let allowed = (standardized == inputStandardizedPath) || (resolved == inputResolvedPath)
            decisionHandler(allowed ? .allow : .cancel)
        default:
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            self?.performPrint()
        }
    }

    func webView(
        _ webView: WKWebView,
        didFail navigation: WKNavigation!,
        withError error: Error
    ) {
        fail("navigation failed: \(error.localizedDescription)")
    }

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        fail("provisional navigation failed: \(error.localizedDescription)")
    }

    private func performPrint() {
        guard !finished, !printStarted else { return }
        printStarted = true

        let baseSize = paper.portraitSize
        let physicalSize: NSSize =
            (orientation == .landscape)
            ? NSSize(width: baseSize.height, height: baseSize.width)
            : baseSize

        let printInfo = (NSPrintInfo.shared.copy() as? NSPrintInfo) ?? NSPrintInfo()
        printInfo.paperSize = physicalSize
        printInfo.orientation = (orientation == .landscape) ? .landscape : .portrait
        printInfo.topMargin = margins.points
        printInfo.bottomMargin = margins.points
        printInfo.leftMargin = margins.points
        printInfo.rightMargin = margins.points
        printInfo.jobDisposition = .save
        printInfo.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = outputURL
        printInfo.isHorizontallyCentered = false
        printInfo.isVerticallyCentered = false
        printInfo.horizontalPagination = .fit
        printInfo.verticalPagination = .automatic

        let operation = webView.printOperation(with: printInfo)
        operation.showsPrintPanel = false
        operation.showsProgressPanel = false
        activeOperation = operation

        operation.runModal(
            for: window,
            delegate: self,
            didRun: #selector(printOperationDidRun(_:success:contextInfo:)),
            contextInfo: nil
        )
    }

    @objc private func printOperationDidRun(
        _ printOperation: NSPrintOperation,
        success: Bool,
        contextInfo: UnsafeMutableRawPointer?
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.activeOperation = nil
            guard success else {
                self.fail("printOperation failed")
                return
            }
            self.validateAndExit()
        }
    }

    private func validateAndExit() {
        guard !finished else { return }
        let path = outputURL.path

        guard FileManager.default.fileExists(atPath: path) else {
            fail("output PDF was not created: \(path)")
            return
        }

        guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
              let size = attrs[.size] as? Int64,
              size > 0
        else {
            fail("output PDF is empty: \(path)")
            return
        }

        guard let handle = try? FileHandle(forReadingFrom: outputURL) else {
            fail("could not open output PDF for verification: \(path)")
            return
        }
        defer { try? handle.close() }

        let header = (try? handle.read(upToCount: 5)) ?? Data()
        guard header == Data("%PDF-".utf8) else {
            fail("output file is not a valid PDF (missing %PDF- header)")
            return
        }

        finished = true
        window.orderOut(nil)
        exit(0)
    }

    private func fail(_ message: String) {
        guard !finished else { return }
        finished = true
        FileHandle.standardError.write(Data("pdf_exporter: \(message)\n".utf8))
        window.orderOut(nil)
        exit(1)
    }
}

// MARK: - Main

func main() -> Never {
    let options = parseCLIArguments()

    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)

    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    if #available(macOS 11.0, *) {
        let prefs = WKWebpagePreferences()
        prefs.allowsContentJavaScript = false
        configuration.defaultWebpagePreferences = prefs
    }

    let baseSize = options.paper.portraitSize
    let frameSize: NSSize =
        (options.orientation == .landscape)
        ? NSSize(width: baseSize.height, height: baseSize.width)
        : baseSize

    let webView = WKWebView(
        frame: NSRect(origin: .zero, size: frameSize),
        configuration: configuration
    )

    let window = NSWindow(
        contentRect: NSRect(x: -10000, y: -10000, width: frameSize.width, height: frameSize.height),
        styleMask: [.borderless],
        backing: .buffered,
        defer: false
    )
    window.alphaValue = 0
    window.contentView = webView
    window.orderOut(nil)

    let delegate = PDFExportDelegate(
        inputURL: options.inputURL,
        outputURL: options.outputURL,
        webView: webView,
        window: window,
        paper: options.paper,
        orientation: options.orientation,
        margins: options.margins
    )
    webView.navigationDelegate = delegate

    delegate.startTimeout()
    webView.loadFileURL(
        options.inputURL,
        allowingReadAccessTo: options.inputURL.deletingLastPathComponent()
    )

    withExtendedLifetime(delegate) {
        app.run()
    }
    exit(0)
}

main()
