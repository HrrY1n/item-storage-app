import Capacitor
import SwiftUI
import UIKit
import WebKit

private enum LibraryTab: String, CaseIterable {
    case overview, items, categories, search

    var title: String {
        switch self {
        case .overview: "概览"
        case .items: "列表"
        case .categories: "分类"
        case .search: "搜索"
        }
    }

    var symbol: String {
        switch self {
        case .overview: "chart.xyaxis.line"
        case .items: "list.bullet.rectangle"
        case .categories: "square.grid.2x2"
        case .search: "magnifyingglass"
        }
    }
}

private final class TabBarSelection: ObservableObject {
    @Published var tab: LibraryTab?
}

@available(iOS 26, *)
private struct LibraryTabBar: View {
    @ObservedObject var selection: TabBarSelection
    let activate: (String) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast
    @ScaledMetric(relativeTo: .caption2) private var scaledHeight: CGFloat = 56

    var body: some View {
        let height = min(max(scaledHeight, 54), 74)
        let animateSelection = !reduceMotion
        GlassEffectContainer(spacing: 0) {
            HStack(spacing: TabBarHitArea.spacing) {
                HStack(spacing: 0) {
                    ForEach(LibraryTab.allCases, id: \.self) { tab in
                        let selected = selection.tab == tab
                        Button { activate(tab.rawValue) } label: {
                            VStack(spacing: 2) {
                                Image(systemName: tab.symbol)
                                    .font(.system(size: 19, weight: .medium))
                                    .keyframeAnimator(initialValue: CGFloat(1), trigger: selected) { icon, scale in
                                        icon.scaleEffect(animateSelection ? scale : 1)
                                    } keyframes: { _ in
                                        CubicKeyframe(selected ? 1.16 : 1, duration: 0.13)
                                        CubicKeyframe(1, duration: 0.17)
                                    }
                                Text(tab.title).font(.caption2.weight(.medium)).lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .foregroundStyle(selected ? Color.accentColor : Color.primary)
                            .contentShape(Rectangle())
                        }
                        .accessibilityLabel(Text(tab.title))
                        .accessibilityAddTraits(selected ? .isSelected : [])
                        .accessibilityIdentifier("tab-" + tab.rawValue)
                    }
                }
                .buttonStyle(.plain)
                .background {
                    GeometryReader { geometry in
                        if let tab = selection.tab, let index = LibraryTab.allCases.firstIndex(of: tab) {
                            let width = geometry.size.width / CGFloat(LibraryTab.allCases.count)
                            Capsule()
                                .fill(Color.primary.opacity(contrast == .increased ? 0.20 : 0.10))
                                .frame(width: width)
                                .keyframeAnimator(initialValue: CGFloat(1), trigger: tab) { capsule, stretch in
                                    capsule.scaleEffect(x: animateSelection ? stretch : 1, y: 1)
                                } keyframes: { _ in
                                    CubicKeyframe(1.22, duration: 0.12)
                                    CubicKeyframe(1, duration: 0.18)
                                }
                                .offset(x: CGFloat(index) * width)
                                .animation(reduceMotion ? nil : .snappy(duration: 0.30), value: tab)
                        }
                    }
                    .allowsHitTesting(false)
                }
                .padding(4)
                .clipShape(Capsule())
                .modifier(BarSurface(shape: Capsule(), opaque: reduceTransparency || contrast == .increased))
                Button { activate("add") } label: {
                    Image(systemName: "plus").font(.system(size: 22, weight: .medium))
                        .frame(width: height, height: height)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .modifier(BarSurface(shape: Circle(), opaque: reduceTransparency || contrast == .increased))
                .accessibilityLabel("新增物品")
                .accessibilityIdentifier("tab-add")
            }
            .frame(height: height)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .environment(\.layoutDirection, .leftToRight)
    }
}

@available(iOS 26, *)
private struct BarSurface<S: Shape>: ViewModifier {
    let shape: S
    let opaque: Bool

    @ViewBuilder func body(content: Content) -> some View {
        if opaque {
            content.background(Color(uiColor: .systemBackground), in: shape)
                .overlay { shape.stroke(Color.primary.opacity(0.35), lineWidth: 1) }
        } else {
            content.glassEffect(.regular.interactive(), in: shape)
        }
    }
}

// The gap and rounded corners remain available to the list underneath.
private final class TabBarHitArea: UIView {
    static let spacing: CGFloat = 8
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let diameter = bounds.height
        let tabs = CGRect(x: 0, y: 0, width: bounds.width - diameter - Self.spacing, height: diameter)
        let add = CGRect(x: bounds.width - diameter, y: 0, width: diameter, height: diameter)
        return UIBezierPath(roundedRect: tabs, cornerRadius: diameter / 2).contains(point)
            || UIBezierPath(ovalIn: add).contains(point)
    }
}

@objc(ItemTabBarPlugin)
final class ItemTabBarPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ItemTabBarPlugin"
    let jsName = "ItemTabBar"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "setState", returnType: CAPPluginReturnPromise)]
    private let selection = TabBarSelection()
    @MainActor private var hitArea: TabBarHitArea?
    @MainActor private var hosting: UIViewController?
    @MainActor private var visible = false
    @MainActor private var keyboardVisible = false
    private var loadingObserver: NSKeyValueObservation?

    override func load() {
        super.load()
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)),
                                               name: UIResponder.keyboardWillShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)),
                                               name: UIResponder.keyboardWillHideNotification, object: nil)
        loadingObserver = bridge?.webView?.observe(\.isLoading, options: [.new]) { [weak self] _, change in
            guard change.newValue == true else { return }
            DispatchQueue.main.async {
                self?.visible = false
                self?.hitArea?.isHidden = true
            }
        }
    }

    @MainActor @objc private func keyboardChanged(_ note: Notification) {
        keyboardVisible = note.name == UIResponder.keyboardWillShowNotification
        hitArea?.isHidden = !visible || keyboardVisible
    }

    @objc func setState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard #available(iOS 26, *), UIDevice.current.userInterfaceIdiom == .phone,
                  let host = self.bridge?.viewController else {
                call.resolve(["supported": false])
                return
            }
            self.visible = call.getBool("visible") ?? false
            let selected = call.getString("selected").flatMap(LibraryTab.init(rawValue:))
            if self.selection.tab != selected { self.selection.tab = selected }
            if self.visible && self.hitArea == nil { self.install(on: host) }
            let theme = call.getString("theme")
            self.hosting?.overrideUserInterfaceStyle = theme == "dark" ? .dark : theme == "light" ? .light : .unspecified
            self.hitArea?.isHidden = !self.visible || self.keyboardVisible
            call.resolve(["supported": true])
        }
    }

    @available(iOS 26, *)
    @MainActor private func install(on host: UIViewController) {
        let bar = LibraryTabBar(selection: selection) { [weak self] id in
            self?.notifyListeners("action", data: ["id": id])
        }
        let controller = UIHostingController(rootView: bar)
        controller.safeAreaRegions = []
        controller.sizingOptions = .intrinsicContentSize
        let area = TabBarHitArea()
        area.translatesAutoresizingMaskIntoConstraints = false
        host.addChild(controller)
        host.view.addSubview(area)
        let content = controller.view!
        content.isOpaque = false
        content.backgroundColor = .clear
        content.translatesAutoresizingMaskIntoConstraints = false
        area.addSubview(content)
        let safe = host.view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            area.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 12),
            area.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -12),
            area.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -2),
            content.leadingAnchor.constraint(equalTo: area.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: area.trailingAnchor),
            content.topAnchor.constraint(equalTo: area.topAnchor),
            content.bottomAnchor.constraint(equalTo: area.bottomAnchor)
        ])
        controller.didMove(toParent: host)
        hitArea = area
        hosting = controller
    }
}
