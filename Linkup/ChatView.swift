import SwiftUI
import UIKit

struct ChatView: View {
    @EnvironmentObject var mesh: MeshService
    @EnvironmentObject var audio: AudioService
    @EnvironmentObject var location: LocationService

    @State private var draft = ""
    @State private var showCrew = ProcessInfo.processInfo.arguments.contains("-showCrew")
    @State private var showSettings = false
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            TopBar(showCrew: $showCrew, showSettings: $showSettings)
            if let err = mesh.lastError { ErrorBanner(text: err) }
            MessageList()
            Composer(draft: $draft, typing: $typing)
        }
        .background(ScreenBackground())
        .sheet(isPresented: $showCrew) {
            CrewView()
                .environmentObject(mesh)
                .environmentObject(location)
        }
        .sheet(isPresented: $showSettings) {
            SettingsView()
                .environmentObject(mesh)
                .environmentObject(location)
        }
    }
}

// MARK: - Top bar

private struct TopBar: View {
    @EnvironmentObject var mesh: MeshService
    @Binding var showCrew: Bool
    @Binding var showSettings: Bool

    private var linked: Bool { mesh.connectedCount > 0 }

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Linkup")
                    .font(M3.rounded(30, .heavy))
                    .foregroundColor(M3.onSurface)
                HStack(spacing: 5) {
                    Image(systemName: "number").font(.system(size: 11, weight: .heavy))
                    Text(mesh.crew).font(M3.rounded(13, .bold))
                    Text("· offline mesh").font(M3.rounded(13, .medium))
                }
                .foregroundColor(M3.onSurfaceVariant)
            }
            Spacer(minLength: 8)
            Button { showCrew = true } label: { statusPill }
                .buttonStyle(PressScale())
            Button { showSettings = true } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundColor(M3.onSurface)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(M3.surfaceHigh))
            }
            .buttonStyle(PressScale())
        }
        .padding(.horizontal, 20)
        .padding(.top, 6)
        .padding(.bottom, 12)
    }

    private var statusPill: some View {
        HStack(spacing: 7) {
            PulseDot(color: linked ? M3.primary : M3.warning)
            if linked {
                HStack(spacing: -8) {
                    ForEach(nearbyFaces) { m in
                        Avatar(name: m.name, key: m.id, size: 24)
                            .overlay(Circle().stroke(M3.primaryContainer, lineWidth: 2))
                    }
                }
            }
            Text(linked ? "\(mesh.connectedCount) linked" : "Searching")
                .font(M3.rounded(14, .bold))
        }
        .padding(.leading, 8)
        .padding(.trailing, 14)
        .frame(height: 44)
        .foregroundColor(linked ? M3.onPrimaryContainer : M3.onSurface)
        .background(Capsule().fill(linked ? M3.primaryContainer : M3.surfaceHigh))
    }

    private var nearbyFaces: [CrewMember] {
        Array(mesh.roster.filter { $0.hops == 0 && mesh.now.timeIntervalSince($0.lastSeen) < 90 }.prefix(3))
    }
}

private struct ErrorBanner: View {
    let text: String
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
            Text(text).font(M3.rounded(13, .medium))
            Spacer(minLength: 0)
        }
        .foregroundColor(M3.onErrorContainer)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 18).fill(M3.errorContainer))
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }
}

// MARK: - Messages

private struct MessageList: View {
    @EnvironmentObject var mesh: MeshService

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 4) {
                    if mesh.messages.isEmpty {
                        EmptyState()
                    }
                    ForEach(Array(mesh.messages.enumerated()), id: \.element.id) { idx, m in
                        MessageRow(packet: m,
                                   mine: m.senderID == mesh.myID,
                                   startsGroup: startsGroup(idx),
                                   endsGroup: endsGroup(idx))
                            .id(m.id)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.top, 4)
                .padding(.bottom, 12)
            }
            .scrollDismissesKeyboard(.interactively)
            .mask(
                VStack(spacing: 0) {
                    LinearGradient(colors: [Color.black.opacity(0), Color.black], startPoint: .top, endPoint: .bottom)
                        .frame(height: 22)
                    Rectangle().fill(Color.black)
                }
            )
            .onChange(of: mesh.messages.last?.id) { _ in
                guard let last = mesh.messages.last else { return }
                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(last.id, anchor: .bottom) }
            }
            .onAppear {
                if let last = mesh.messages.last { proxy.scrollTo(last.id, anchor: .bottom) }
            }
        }
    }

    private func sameRun(_ a: Packet, _ b: Packet) -> Bool {
        a.senderID == b.senderID && abs(b.sentAt.timeIntervalSince(a.sentAt)) < 180
    }

    private func startsGroup(_ i: Int) -> Bool {
        i == 0 || !sameRun(mesh.messages[i - 1], mesh.messages[i])
    }

    private func endsGroup(_ i: Int) -> Bool {
        i == mesh.messages.count - 1 || !sameRun(mesh.messages[i], mesh.messages[i + 1])
    }
}

private struct MessageRow: View {
    let packet: Packet
    let mine: Bool
    let startsGroup: Bool
    let endsGroup: Bool

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if mine {
                Spacer(minLength: 56)
            } else {
                if endsGroup {
                    Avatar(name: packet.senderName, key: packet.senderID, size: 32)
                } else {
                    Color.clear.frame(width: 32, height: 1)
                }
            }
            Bubble(packet: packet, mine: mine, showName: startsGroup && !mine, tail: endsGroup)
            if !mine { Spacer(minLength: 40) }
        }
        .padding(.top, startsGroup ? 10 : 0)
        .transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity))
    }
}

private struct Bubble: View {
    @EnvironmentObject var audio: AudioService
    let packet: Packet
    let mine: Bool
    let showName: Bool
    let tail: Bool

    private var fg: Color { mine ? M3.onPrimaryContainer : M3.onSurface }

    var body: some View {
        VStack(alignment: mine ? .trailing : .leading, spacing: 5) {
            if showName {
                Text(packet.senderName)
                    .font(M3.rounded(13, .heavy))
                    .foregroundColor(M3.avatarColor(for: packet.senderID))
            }
            if packet.kind == .voice {
                voice
            } else {
                Text(packet.text ?? "")
                    .font(.system(size: 16))
                    .foregroundColor(fg)
                    .fixedSize(horizontal: false, vertical: true)
            }
            footer
        }
        .padding(.horizontal, 14)
        .padding(.top, 10)
        .padding(.bottom, 8)
        .background(BubbleShape(mine: mine, tail: tail).fill(mine ? M3.primaryContainer : M3.surfaceHigh))
    }

    private var footer: some View {
        HStack(spacing: 4) {
            if packet.hops > 0 {
                Image(systemName: "point.3.connected.trianglepath.dotted")
                Text("relayed ×\(packet.hops)")
                Text("·")
            }
            Text(packet.sentAt, style: .time)
        }
        .font(M3.rounded(11, .semibold))
        .foregroundColor(fg.opacity(0.6))
    }

    private var voice: some View {
        let playing = audio.playingID == packet.id
        return Button { audio.toggle(packet) } label: {
            HStack(spacing: 10) {
                Image(systemName: playing ? "stop.fill" : "play.fill")
                    .font(.system(size: 15, weight: .heavy))
                    .foregroundColor(mine ? M3.primaryContainer : M3.onPrimary)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(mine ? M3.onPrimaryContainer : M3.primary))
                Waveform(seed: packet.id, color: fg.opacity(playing ? 1 : 0.65), bars: 20)
                Text("0:\(String(format: "%02d", Int((packet.duration ?? 0).rounded())))")
                    .font(M3.rounded(13, .bold).monospacedDigit())
                    .foregroundColor(fg)
            }
        }
        .buttonStyle(PressScale())
    }
}

private struct EmptyState: View {
    var body: some View {
        VStack(spacing: 18) {
            ZStack {
                Circle().fill(M3.primary.opacity(0.12)).frame(width: 120, height: 120)
                Circle().fill(M3.primary.opacity(0.18)).frame(width: 84, height: 84)
                Image(systemName: "dot.radiowaves.left.and.right")
                    .font(.system(size: 38, weight: .bold))
                    .foregroundColor(M3.primary)
            }
            Text("No signal? No problem.")
                .font(M3.rounded(22, .heavy))
                .foregroundColor(M3.onSurface)
            VStack(alignment: .leading, spacing: 14) {
                tip("iphone", "Keep Linkup open on screen. It pauses when the phone locks.")
                tip("antenna.radiowaves.left.and.right", "Bluetooth and Wi-Fi on. Airplane mode is fine.")
                tip("number", "Everyone uses the same crew code.")
                tip("point.3.connected.trianglepath.dotted", "Messages hop phone to phone and catch up when friends come back in range.")
            }
            .padding(18)
            .background(RoundedRectangle(cornerRadius: 24).fill(M3.surfaceContainer))
        }
        .padding(.top, 40)
        .padding(.horizontal, 6)
    }

    private func tip(_ icon: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .bold))
                .foregroundColor(M3.primary)
                .frame(width: 22)
            Text(text)
                .font(M3.rounded(15, .medium))
                .foregroundColor(M3.onSurfaceVariant)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: - Composer

private struct Composer: View {
    @EnvironmentObject var mesh: MeshService
    @EnvironmentObject var audio: AudioService
    @Binding var draft: String
    var typing: FocusState<Bool>.Binding

    @State private var pressing = false

    private let quick: [(String, String)] = [
        ("questionmark.bubble.fill", "Where are you?"),
        ("mappin.and.ellipse", "Meet at the spot"),
        ("hand.thumbsup.fill", "I'm good"),
        ("music.note", "At the front"),
        ("drop.fill", "Water / loo run"),
        ("exclamationmark.triangle.fill", "Lost, come find me"),
        ("figure.walk", "Leaving now"),
    ]

    private var canSend: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(spacing: 12) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(quick.indices, id: \.self) { i in
                        AssistChip(icon: quick[i].0, title: quick[i].1) {
                            UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            mesh.sendText(quick[i].1)
                        }
                    }
                }
                .padding(.horizontal, 16)
            }

            HStack(spacing: 10) {
                TextField("", text: $draft, prompt: Text("Message your crew").foregroundColor(M3.onSurfaceVariant))
                    .font(.system(size: 16))
                    .foregroundColor(M3.onSurface)
                    .focused(typing)
                    .submitLabel(.send)
                    .onSubmit(send)
                    .padding(.horizontal, 18)
                    .frame(height: 50)
                    .background(Capsule().fill(M3.surfaceHighest))
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 19, weight: .heavy))
                        .foregroundColor(canSend ? M3.onPrimary : M3.onSurfaceVariant)
                        .frame(width: 50, height: 50)
                        .background(Circle().fill(canSend ? M3.primary : M3.surfaceHigh))
                }
                .buttonStyle(PressScale())
                .disabled(!canSend)
            }
            .padding(.horizontal, 16)

            TalkButton(pressing: $pressing)
                .padding(.horizontal, 16)
        }
        .padding(.top, 14)
        .padding(.bottom, 10)
        .background(
            RoundedRectangle(cornerRadius: 30, style: .continuous)
                .fill(M3.surfaceContainer)
                .shadow(color: Color.black.opacity(0.45), radius: 18, x: 0, y: -4)
                .ignoresSafeArea(edges: .bottom)
        )
    }

    private func send() {
        guard canSend else { return }
        mesh.sendText(draft)
        draft = ""
    }
}

private struct TalkButton: View {
    @EnvironmentObject var mesh: MeshService
    @EnvironmentObject var audio: AudioService
    @Binding var pressing: Bool

    var body: some View {
        let recording = audio.isRecording
        return ZStack {
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .fill(recording ? M3.error : M3.primary)
                .shadow(color: (recording ? M3.error : M3.primary).opacity(0.35), radius: recording ? 18 : 10, x: 0, y: 4)
            HStack(spacing: 12) {
                ZStack {
                    if recording { PulseDot(color: Color.white) }
                    Image(systemName: recording ? "waveform" : "mic.fill")
                        .font(.system(size: 19, weight: .heavy))
                }
                .frame(width: 28)
                if recording, let start = audio.recordStart {
                    TimelineView(.periodic(from: start, by: 0.25)) { ctx in
                        let secs = min(Int(ctx.date.timeIntervalSince(start)), Int(AudioService.maxSeconds))
                        Text("0:\(String(format: "%02d", secs))  ·  release to send")
                            .font(M3.rounded(17, .heavy).monospacedDigit())
                    }
                } else {
                    Text(audio.micDenied ? "Allow microphone in Settings" : "Hold to talk")
                        .font(M3.rounded(18, .heavy))
                }
            }
            .foregroundColor(recording ? Color.white : M3.onPrimary)
        }
        .frame(height: 62)
        .scaleEffect(pressing ? 0.97 : 1)
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: recording)
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: pressing)
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in
                    guard !pressing else { return }
                    pressing = true
                    UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
                    audio.startRecording()
                }
                .onEnded { _ in
                    pressing = false
                    if let clip = audio.stopRecording() {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        mesh.sendVoice(clip.data, duration: clip.duration)
                    }
                }
        )
        .accessibilityLabel("Hold to talk")
    }
}
