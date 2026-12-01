import AVFoundation
import Capacitor
import CoreImage
import EventKit
import EventKitUI
import ImageIO
import PhotosUI
import UIKit
import Vision

final class ItemBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ItemToolsPlugin())
    }
}

@objc(ItemToolsPlugin)
final class ItemToolsPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate,
                             UIImagePickerControllerDelegate, UINavigationControllerDelegate,
                             UIAdaptivePresentationControllerDelegate, EKEventEditViewDelegate {
    let identifier = "ItemToolsPlugin"
    let jsName = "ItemTools"
    let pluginMethods: [CAPPluginMethod] = ["pickImage", "pickDate", "qrCode", "calendarEvent"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private var pending: CAPPluginCall?
    private var sticker = false
    private var scanning = false
    private var dateWheel: UIDatePicker?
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
        dateWheel = nil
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
        DispatchQueue.main.async {
            guard let host = self.begin(call) else { return }
            let picker = UIDatePicker()
            let format = self.dayFormatter()
            picker.datePickerMode = .date
            picker.preferredDatePickerStyle = .wheels
            picker.locale = Locale(identifier: "zh_CN")
            picker.calendar = Calendar(identifier: .gregorian)
            picker.minimumDate = call.getString("min").flatMap(format.date(from:))
            picker.maximumDate = call.getString("max").flatMap(format.date(from:))
            let initial = format.date(from: call.getString("value") ?? "") ?? Date()
            picker.date = min(max(initial, picker.minimumDate ?? .distantPast), picker.maximumDate ?? .distantFuture)
            let controller = UIViewController()
            controller.view.backgroundColor = .systemBackground
            controller.title = call.getString("label")
            controller.navigationItem.leftBarButtonItem = UIBarButtonItem(title: "取消", style: .plain, target: self, action: #selector(self.cancelDate))
            controller.navigationItem.rightBarButtonItem = UIBarButtonItem(title: "完成", style: .done, target: self, action: #selector(self.confirmDate))
            let clear = UIButton(type: .system)
            clear.setTitle("清除日期", for: .normal)
            clear.isHidden = call.getString("value")?.isEmpty != false
            clear.addTarget(self, action: #selector(self.clearDate), for: .touchUpInside)
            let stack = UIStackView(arrangedSubviews: [picker, clear])
            stack.axis = .vertical
            stack.translatesAutoresizingMaskIntoConstraints = false
            controller.view.addSubview(stack)
            NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: controller.view.safeAreaLayoutGuide.topAnchor),
                stack.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor), stack.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor)])
            self.dateWheel = picker
            let nav = UINavigationController(rootViewController: controller)
            nav.modalPresentationStyle = .pageSheet
            if #available(iOS 16, *) {
                nav.sheetPresentationController?.detents = [.custom { _ in 310 }]
            } else { nav.sheetPresentationController?.detents = [.medium()] }
            nav.sheetPresentationController?.prefersGrabberVisible = true
            host.present(nav, animated: true)
            nav.presentationController?.delegate = self
        }
    }

    @objc private func cancelDate() { dismissDate([:]) }
    @objc private func clearDate() { dismissDate(["value": ""]) }
    @objc private func confirmDate() {
        if let picker = dateWheel { dismissDate(["value": dayFormatter().string(from: picker.date)]) }
    }
    private func dismissDate(_ result: [String: Any]) {
        bridge?.viewController?.dismiss(animated: true) { self.finish(result) }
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
