import SwiftUI
import UIKit

@main
struct LinkupApp: App {
    @StateObject private var mesh = MeshService()
    @StateObject private var audio = AudioService()
    @StateObject private var location = LocationService()
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("name") private var name = ""
    @AppStorage("crew") private var crew = "fred"
    @AppStorage("keepAwake") private var keepAwake = true
    @AppStorage("shareLocation") private var shareLocation = true
    @State private var wasInBackground = false
    @State private var booted = false

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(mesh)
                .environmentObject(audio)
                .environmentObject(location)
                .preferredColorScheme(.dark)
                .tint(M3.primary)
                .onAppear(perform: boot)
        }
        .onChange(of: scenePhase) { phase in
            switch phase {
            case .active:
                UIApplication.shared.isIdleTimerDisabled = keepAwake
                if wasInBackground {
                    wasInBackground = false
                    activate(force: true)   // iOS drops the radio links in the background; rebuild them
                }
            case .background:
                wasInBackground = true
                UIApplication.shared.isIdleTimerDisabled = false
                audio.stopPlayback()
            default:
                break
            }
        }
    }

    private func boot() {
        guard !booted else { return }
        booted = true
        mesh.location = location
        location.sharingEnabled = shareLocation
        let args = ProcessInfo.processInfo.arguments
        if args.contains("-demo") {
            mesh.loadDemo()
            location.start()
            return
        }
        if let i = args.firstIndex(of: "-autotest"), i + 1 < args.count {
            name = args[i + 1]
        }
        activate(force: false)
        if args.contains("-autotest") { mesh.runAutotest() }
    }

    private func activate(force: Bool) {
        UIApplication.shared.isIdleTimerDisabled = keepAwake
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        mesh.start(name: name, crew: crew, force: force)
        if shareLocation { location.start() }
    }
}

struct RootView: View {
    @EnvironmentObject var mesh: MeshService
    @AppStorage("name") private var name = ""

    private var ready: Bool { mesh.isDemo || !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        ZStack {
            if ready {
                ChatView().transition(.opacity)
            } else {
                SetupView().transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.3), value: ready)
    }
}
