import SwiftUI
import UIKit

struct SetupView: View {
    @EnvironmentObject var mesh: MeshService
    @EnvironmentObject var location: LocationService
    @AppStorage("name") private var savedName = ""
    @AppStorage("crew") private var savedCrew = "fred"
    @AppStorage("keepAwake") private var keepAwake = true
    @AppStorage("shareLocation") private var shareLocation = true
    @State private var name = ""
    @State private var crew = "fred"

    private var canStart: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        ZStack {
            ScreenBackground()
            ScrollView {
                VStack(spacing: 28) {
                    hero
                    VStack(spacing: 12) {
                        FilledField(label: "Your name", icon: "person.fill", text: $name, placeholder: "e.g. Harsh", lowercase: false)
                        FilledField(label: "Crew code", icon: "number", text: $crew, placeholder: "fred", lowercase: true)
                        Text("Everyone in your group types the same crew code. Only phones with that code can join your chat.")
                            .font(M3.rounded(13, .medium))
                            .foregroundColor(M3.onSurfaceVariant)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 6)
                    }
                    startButton
                    HStack(spacing: 10) {
                        FeatureTile(icon: "bubble.left.and.bubble.right.fill", title: "Group chat")
                        FeatureTile(icon: "mic.fill", title: "Push to talk")
                        FeatureTile(icon: "location.north.fill", title: "Friend finder")
                    }
                }
                .padding(.horizontal, 22)
                .padding(.top, 44)
                .padding(.bottom, 30)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .onAppear {
            name = savedName
            crew = savedCrew
        }
    }

    private var hero: some View {
        VStack(spacing: 14) {
            ZStack {
                Circle().fill(M3.primary.opacity(0.08)).frame(width: 156, height: 156)
                Circle().fill(M3.primary.opacity(0.14)).frame(width: 116, height: 116)
                Circle()
                    .fill(LinearGradient(colors: [M3.primary, Color(hex: 0x6FD3A8)], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 80, height: 80)
                    .shadow(color: M3.primary.opacity(0.5), radius: 24, x: 0, y: 6)
                Image(systemName: "dot.radiowaves.left.and.right")
                    .font(.system(size: 32, weight: .heavy))
                    .foregroundColor(M3.onPrimary)
            }
            Text("Linkup")
                .font(M3.rounded(46, .heavy))
                .foregroundColor(M3.onSurface)
            Text("Text and talk to your crew when there's no network at all. Phone to phone, no internet.")
                .font(M3.rounded(16, .medium))
                .multilineTextAlignment(.center)
                .foregroundColor(M3.onSurfaceVariant)
                .padding(.horizontal, 10)
        }
    }

    private var startButton: some View {
        Button(action: start) {
            HStack(spacing: 10) {
                Text("Join the crew").font(M3.rounded(18, .heavy))
                Image(systemName: "arrow.right").font(.system(size: 17, weight: .heavy))
            }
            .foregroundColor(canStart ? M3.onPrimary : M3.onSurfaceVariant)
            .frame(maxWidth: .infinity)
            .frame(height: 58)
            .background(Capsule().fill(canStart ? M3.primary : M3.surfaceHigh))
        }
        .buttonStyle(PressScale())
        .disabled(!canStart)
    }

    private func start() {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty else { return }
        savedCrew = MeshCore.normalizeCrew(crew)
        savedName = n
        UIApplication.shared.isIdleTimerDisabled = keepAwake
        location.sharingEnabled = shareLocation
        if shareLocation { location.start() }
        mesh.start(name: n, crew: savedCrew, force: true)
    }
}

struct FilledField: View {
    let label: String
    let icon: String
    @Binding var text: String
    let placeholder: String
    let lowercase: Bool

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .heavy))
                .foregroundColor(M3.primary)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 3) {
                Text(label.uppercased())
                    .font(M3.rounded(11, .heavy))
                    .tracking(0.8)
                    .foregroundColor(M3.onSurfaceVariant)
                TextField("", text: $text, prompt: Text(placeholder).foregroundColor(M3.onSurfaceVariant.opacity(0.55)))
                    .font(M3.rounded(19, .semibold))
                    .foregroundColor(M3.onSurface)
                    .textInputAutocapitalization(lowercase ? .never : .words)
                    .autocorrectionDisabled()
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 14)
        .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(M3.surfaceHigh))
    }
}

private struct FeatureTile: View {
    let icon: String
    let title: String

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: icon)
                .font(.system(size: 19, weight: .bold))
                .foregroundColor(M3.primary)
            Text(title)
                .font(M3.rounded(12, .bold))
                .foregroundColor(M3.onSurfaceVariant)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 16)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(M3.surfaceContainer))
    }
}

struct SettingsView: View {
    @EnvironmentObject var mesh: MeshService
    @EnvironmentObject var location: LocationService
    @Environment(\.dismiss) private var dismiss
    @AppStorage("name") private var name = ""
    @AppStorage("crew") private var crew = "fred"
    @AppStorage("keepAwake") private var keepAwake = true
    @AppStorage("shareLocation") private var shareLocation = true
    @State private var editName = ""
    @State private var editCrew = ""
    @State private var confirmClear = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name", text: $editName)
                    TextField("Crew code", text: $editCrew)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("You")
                } footer: {
                    Text("Changing the crew code moves you to a different group.")
                }
                .listRowBackground(M3.surfaceContainer)

                Section {
                    Toggle("Keep screen awake", isOn: $keepAwake)
                    Toggle("Share my location with crew", isOn: $shareLocation)
                } footer: {
                    Text("Linkup only works while it's open on screen: iPhone pauses it when locked. Turn brightness down and bring a power bank.")
                }
                .listRowBackground(M3.surfaceContainer)

                Section {
                    Label("Test it tonight in airplane mode", systemImage: "airplane")
                    Label("Bluetooth and Wi-Fi switched on", systemImage: "antenna.radiowaves.left.and.right")
                    Label("Agree a meeting spot as a backup", systemImage: "mappin.and.ellipse")
                } header: {
                    Text("Before you go")
                }
                .listRowBackground(M3.surfaceContainer)

                Section {
                    Button(role: .destructive) { confirmClear = true } label: {
                        Text("Clear chat on this phone")
                    }
                }
                .listRowBackground(M3.surfaceContainer)
            }
            .scrollContentBackground(.hidden)
            .background(M3.background.ignoresSafeArea())
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        save()
                        dismiss()
                    }
                    .fontWeight(.bold)
                }
            }
            .confirmationDialog("Clear all messages on this phone?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Clear", role: .destructive) { mesh.clearHistory() }
            }
            .onAppear {
                editName = name
                editCrew = crew
            }
        }
        .tint(M3.primary)
        .preferredColorScheme(.dark)
    }

    private func save() {
        let n = editName.trimmingCharacters(in: .whitespacesAndNewlines)
        if !n.isEmpty { name = n }
        crew = MeshCore.normalizeCrew(editCrew)
        UIApplication.shared.isIdleTimerDisabled = keepAwake
        location.sharingEnabled = shareLocation
        if shareLocation { location.start() }
        mesh.start(name: name, crew: crew, force: true)
    }
}
