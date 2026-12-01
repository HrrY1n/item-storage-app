import AVFoundation
import Capacitor
import CoreImage
import EventKit
import EventKitUI
import ImageIO
import PhotosUI
import SwiftUI
import UIKit
import Vision

final class ItemBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        if #available(iOS 26, *), UIDevice.current.userInterfaceIdiom == .phone, let webView {
            // Keep SwiftUI controls alongside WebKit's own scroll and accessibility hierarchy.
            let container = UIView(frame: webView.frame)
            view = container
            container.addSubview(webView)
            webView.translatesAutoresizingMaskIntoConstraints = false
            NSLayoutConstraint.activate([
                webView.leadingAnchor.constraint(equalTo: container.leadingAnchor),
                webView.trailingAnchor.constraint(equalTo: container.trailingAnchor),
                webView.topAnchor.constraint(equalTo: container.topAnchor),
                webView.bottomAnchor.constraint(equalTo: container.bottomAnchor)
            ])
        }
        bridge?.registerPluginInstance(ItemToolsPlugin())
        bridge?.registerPluginInstance(ItemTabBarPlugin())
    }
}

@objc(ItemToolsPlugin)
final class ItemToolsPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate,
                             UIImagePickerControllerDelegate, UINavigationControllerDelegate,
                             UIAdaptivePresentationControllerDelegate, EKEventEditViewDelegate {
    let identifier = "ItemToolsPlugin"
    let jsName = "ItemTools"
    let pluginMethods: [CAPPluginMethod] = ["pickImage", "pickDate", "qrCode", "calendarEvent", "haptic"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    @MainActor private lazy var selectionFeedback: UISelectionFeedbackGenerator = {
        if #available(iOS 17.5, *), let view = bridge?.viewController?.view { return .init(view: view) }
        return .init()
    }()
    @MainActor private lazy var notificationFeedback: UINotificationFeedbackGenerator = {
        if #available(iOS 17.5, *), let view = bridge?.viewController?.view { return .init(view: view) }
        return .init()
    }()

    @objc func haptic(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            switch call.getString("kind") {
            case "selection": self.selectionFeedback.selectionChanged()
            case "success": self.notificationFeedback.notificationOccurred(.success)
            default: call.reject("不支持的触觉反馈"); return
            }
            call.resolve()
        }
    }
    private var pending: CAPPluginCall?
    private var sticker = false
    private var scanning = false
    private var eventStore: EKEventStore?

    private func begin(_ call: CAPPluginCall) -> UIViewController? {
        guard pending == nil, let host = bridge?.viewController, host.presentedViewController == nil else {
            call.reject("请先关闭当前弹窗")
            return nil
        }
        pending = call
        return host
    }

    private func finish(_ result: [String: Any] = [:]) {
        let call = pending
        pending = nil
        eventStore = nil
        call?.resolve(result)
    }

    private func fail(_ message: String) {
        let call = pending
        pending = nil
        call?.reject(message)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish() }

    @objc func pickImage(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let host = self.begin(call) else { return }
            let mode = call.getString("mode") ?? "photo"
            self.scanning = mode == "scan"
            self.sticker = mode == "sticker"
            if self.sticker {
                guard #available(iOS 17, *) else { self.fail("制作贴纸需要 iOS 17 或更高版本"); return }
            }
            if mode == "photo" || !UIImagePickerController.isSourceTypeAvailable(.camera) {
                self.showPhotos(on: host)
            } else if self.sticker || self.scanning {
                let choices = UIAlertController(title: self.scanning ? "扫描物品二维码" : "制作贴纸", message: nil, preferredStyle: .actionSheet)
                choices.addAction(UIAlertAction(title: "拍摄物品", style: .default) { _ in self.showCamera(on: host) })
                choices.addAction(UIAlertAction(title: "从相册选择", style: .default) { _ in self.showPhotos(on: host) })
                choices.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in self.finish() })
                choices.popoverPresentationController?.sourceView = host.view
                choices.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
                host.present(choices, animated: true)
                choices.presentationController?.delegate = self
            } else {
                self.showCamera(on: host)
            }
        }
    }

    private func showPhotos(on host: UIViewController) {
        var config = PHPickerConfiguration()
        config.selectionLimit = 1
        config.filter = .images
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        host.present(picker, animated: true)
        picker.presentationController?.delegate = self
    }

    private func showCamera(on host: UIViewController) {
        AVCaptureDevice.requestAccess(for: .video) { allowed in
            DispatchQueue.main.async {
                guard allowed else { self.fail("未获准使用相机，可从相册选择或在设置中允许相机访问"); return }
                let picker = UIImagePickerController()
                picker.sourceType = .camera
                picker.delegate = self
                host.present(picker, animated: true)
            }
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true) { self.finish() }
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        let image = info[.originalImage] as? UIImage
        picker.dismiss(animated: true) {
            guard let image, image.size.width > 0, image.size.height > 0 else { self.fail("照片读取失败"); return }
            let scale = min(1, 1600 / max(image.size.width, image.size.height))
            let size = CGSize(width: max(1, image.size.width * scale), height: max(1, image.size.height * scale))
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let upright = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
            guard let pixels = upright.cgImage else { self.fail("照片读取失败"); return }
            self.process(pixels)
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true) {
            guard let provider = results.first?.itemProvider else { self.finish(); return }
            provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1600]
                guard let url, let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                      let pixels = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
                    DispatchQueue.main.async { self.fail("照片读取失败") }; return
                }
                DispatchQueue.main.async { self.process(pixels) }
            }
        }
    }

    private func process(_ pixels: CGImage) {
        let cutout = sticker
        let readCode = scanning
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                if readCode {
                    let request = VNDetectBarcodesRequest()
                    request.symbologies = [.qr]
                    try VNImageRequestHandler(cgImage: pixels).perform([request])
                    guard let code = request.results?.compactMap({ $0.payloadStringValue }).first else { throw MediaError.noSubject }
                    DispatchQueue.main.async { self.finish(["code": code]) }
                    return
                }
                var output = pixels
                if cutout {
                    guard #available(iOS 17, *) else { throw MediaError.noSubject }
                    let handler = VNImageRequestHandler(cgImage: pixels)
                    let request = VNGenerateForegroundInstanceMaskRequest()
                    try handler.perform([request])
                    guard let mask = request.results?.first, !mask.allInstances.isEmpty else { throw MediaError.noSubject }
                    let buffer = try mask.generateMaskedImage(ofInstances: mask.allInstances, from: handler, croppedToInstancesExtent: true)
                    let image = CIImage(cvPixelBuffer: buffer)
                    guard let rendered = CIContext().createCGImage(image, from: image.extent) else { throw MediaError.noSubject }
                    output = rendered
                }
                let image = UIImage(cgImage: output)
                guard let data = cutout ? image.pngData() : image.jpegData(compressionQuality: 0.85) else { throw MediaError.encoding }
                let result: [String: Any] = ["base64": data.base64EncodedString(), "mime": cutout ? "image/png" : "image/jpeg",
                                             "width": output.width, "height": output.height]
                DispatchQueue.main.async { self.finish(result) }
            } catch {
                DispatchQueue.main.async { self.fail(readCode ? "没有识别到二维码，请对准物品二维码重试" : cutout ? "未能提取主体，请选择主体清晰的照片" : "无法读取这张照片") }
            }
        }
    }

    private enum MediaError: Error { case noSubject, encoding }

    private func dayFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    @objc func pickDate(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            guard let host = self.begin(call) else { return }
            let format = self.dayFormatter()
            let value = call.getString("value") ?? ""
            let minimum = call.getString("min").flatMap(format.date(from:)) ?? Date.distantPast
            let maximum = call.getString("max").flatMap(format.date(from:)) ?? Date.distantFuture
            guard minimum <= maximum else { self.fail("日期范围无效"); return }
            let selection = min(max(format.date(from: value) ?? Date(), minimum), maximum)

            let complete: ([String: Any]) -> Void = { [weak self, weak host] result in
                guard let self, self.pending === call, let sheet = host?.presentedViewController,
                      !sheet.isBeingDismissed else { return }
                sheet.dismiss(animated: !UIAccessibility.isReduceMotionEnabled) { self.finish(result) }
            }
            let picker = ItemDateSheet(title: call.getString("label") ?? "选择日期", selection: selection,
                                       range: minimum...maximum, canClear: !value.isEmpty,
                                       cancel: { complete([:]) }, clear: { complete(["value": ""]) },
                                       confirm: { complete(["value": format.string(from: $0)]) })
            let controller = UIHostingController(rootView: picker)
            controller.modalPresentationStyle = .pageSheet
            controller.sheetPresentationController?.detents = [.medium(), .large()]
            if host.traitCollection.preferredContentSizeCategory.isAccessibilityCategory {
                controller.sheetPresentationController?.selectedDetentIdentifier = .large
            }
            controller.sheetPresentationController?.prefersGrabberVisible = true
            host.present(controller, animated: !UIAccessibility.isReduceMotionEnabled)
            controller.presentationController?.delegate = self
        }
    }

    @objc func qrCode(_ call: CAPPluginCall) {
        guard let text = call.getString("text"), let filter = CIFilter(name: "CIQRCodeGenerator") else {
            call.reject("无法生成二维码"); return
        }
        filter.setValue(Data(text.utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let code = filter.outputImage else { call.reject("内容太长，无法生成二维码"); return }
        let framed = code.composited(over: CIImage(color: .white).cropped(to: code.extent.insetBy(dx: -4, dy: -4)))
        let enlarged = framed.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        guard let cg = CIContext().createCGImage(enlarged, from: enlarged.extent), let data = UIImage(cgImage: cg).pngData() else {
            call.reject("无法生成二维码"); return
        }
        call.resolve(["base64": data.base64EncodedString()])
    }

    @objc func calendarEvent(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let host = self.begin(call) else { return }
            let store = EKEventStore()
            self.eventStore = store
            func presentEditor() {
                let editor = EKEventEditViewController()
                let event = EKEvent(eventStore: store)
                let day = call.getString("date").flatMap(self.dayFormatter().date(from:)) ?? Date()
                event.startDate = day
                event.endDate = Calendar.current.date(byAdding: .day, value: 1, to: day)
                event.isAllDay = true
                event.title = call.getString("title")
                editor.eventStore = store
                editor.event = event
                editor.editViewDelegate = self
                host.present(editor, animated: true)
            }
            if #available(iOS 17, *) { presentEditor() }
            else {
                store.requestAccess(to: .event) { allowed, _ in DispatchQueue.main.async {
                    if allowed { presentEditor() } else { self.fail("请在设置中允许日历访问") }
                } }
            }
        }
    }

    func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
        controller.dismiss(animated: true) { self.finish(["saved": action == .saved]) }
    }
}

private struct ItemDateSheet: View {
    let title: String
    @State var selection: Date
    let range: ClosedRange<Date>
    let canClear: Bool
    let cancel: () -> Void
    let clear: () -> Void
    let confirm: (Date) -> Void
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                Text(title)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                DatePicker(title, selection: $selection, in: range, displayedComponents: .date)
                    .labelsHidden()
                    .datePickerStyle(.wheel)
                    .environment(\.calendar, Calendar(identifier: .gregorian))
                    .environment(\.locale, Locale(identifier: "zh_CN"))
                if canClear {
                    Button("清除日期", action: clear)
                        .frame(minHeight: 44)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 24)
            .frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom) {
            Group {
                if typeSize.isAccessibilitySize {
                    VStack(spacing: 12) { actions }
                } else {
                    HStack(spacing: 12) { actions }
                }
            }
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity)
            .background(Color(uiColor: .systemBackground))
        }
    }

    @ViewBuilder private var actions: some View {
        let cancelButton = Button("取消", role: .cancel, action: cancel)
        let confirmButton = Button("确定") { confirm(selection) }
        if #available(iOS 26.0, *), !reduceTransparency {
            cancelButton.buttonStyle(.glass).controlSize(.large)
            confirmButton.buttonStyle(.glassProminent).controlSize(.large)
        } else {
            cancelButton.buttonStyle(.bordered).controlSize(.large)
            confirmButton.buttonStyle(.borderedProminent).controlSize(.large)
        }
    }
}
