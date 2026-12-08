import Foundation
import MultipeerConnectivity
import UIKit
import AudioToolbox

/// Runs MeshCore over Multipeer Connectivity (Bluetooth + peer-to-peer Wi-Fi, no internet or SIM needed).
final class MeshService: NSObject, ObservableObject {
    static let serviceType = "linkup-mesh"

    @Published private(set) var messages: [Packet] = []
    @Published private(set) var roster: [CrewMember] = []
    @Published private(set) var connectedCount = 0
    @Published private(set) var crew = "fred"
    @Published private(set) var lastError: String?
    @Published private(set) var now = Date()
    @Published private(set) var isRunning = false

    let myID: String
    private let core: MeshCore
    private(set) var myName = ""
    private(set) var isDemo = false

    private var peerID: MCPeerID?
    private var session: MCSession?
    private var advertiser: MCNearbyServiceAdvertiser?
    private var browser: MCNearbyServiceBrowser?
    private var linkForPeer: [MCPeerID: String] = [:]
    private var peerForLink: [String: MCPeerID] = [:]
    private var nearby: [MCPeerID: String] = [:]
    private var timer: Timer?
    private var ticks = 0
    private var saveWork: DispatchWorkItem?

    weak var location: LocationService?

    override init() {
        let uid = MeshService.loadOrCreateID()
        myID = uid
        core = MeshCore(myID: uid, name: "", crew: UserDefaults.standard.string(forKey: "crew") ?? "fred")
        super.init()
        core.transmit = { [weak self] data, links in self?.transmit(data, to: links) }
        core.currentLocation = { [weak self] in self?.location?.sharedPoint }
        crew = core.crew
        if let data = try? Data(contentsOf: historyURL), let list = PacketCodec.decodeHistory(data) {
            core.load(history: list)
        }
        publish()
    }

    private static func loadOrCreateID() -> String {
        if let existing = UserDefaults.standard.string(forKey: "uid"), !existing.isEmpty { return existing }
        let fresh = UUID().uuidString
        UserDefaults.standard.set(fresh, forKey: "uid")
        return fresh
    }

    // MARK: Lifecycle

    func start(name rawName: String, crew rawCrew: String, force: Bool = false) {
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !isDemo else { return }
        let crewCode = MeshCore.normalizeCrew(rawCrew)
        if isRunning && !force && name == myName && crewCode == core.crew {
            if connectedCount == 0 { restartRadios() }
            return
        }
        myName = name
        core.configure(name: name, crew: crewCode)
        crew = core.crew
        restartRadios()
        startTimer()
        publish()
    }

    func stop() {
        tearDownRadios()
        timer?.invalidate()
        timer = nil
        isRunning = false
    }

    private func restartRadios() {
        tearDownRadios()
        let peer = MCPeerID(displayName: "lk-" + String(myID.prefix(8)))
        let newSession = MCSession(peer: peer, securityIdentity: nil, encryptionPreference: .required)
        newSession.delegate = self
        let info = ["crew": core.crew, "uid": myID]
        let newAdvertiser = MCNearbyServiceAdvertiser(peer: peer, discoveryInfo: info, serviceType: MeshService.serviceType)
        newAdvertiser.delegate = self
        let newBrowser = MCNearbyServiceBrowser(peer: peer, serviceType: MeshService.serviceType)
        newBrowser.delegate = self
        peerID = peer
        session = newSession
        advertiser = newAdvertiser
        browser = newBrowser
        newAdvertiser.startAdvertisingPeer()
        newBrowser.startBrowsingForPeers()
        isRunning = true
        lastError = nil
    }

    private func tearDownRadios() {
        advertiser?.stopAdvertisingPeer()
        browser?.stopBrowsingForPeers()
        advertiser?.delegate = nil
        browser?.delegate = nil
        session?.delegate = nil
        session?.disconnect()
        for link in peerForLink.keys { core.linkDown(link) }
        linkForPeer.removeAll()
        peerForLink.removeAll()
        nearby.removeAll()
        advertiser = nil
        browser = nil
        session = nil
        peerID = nil
        connectedCount = 0
    }

    private func startTimer() {
        timer?.invalidate()
        let t = Timer(timeInterval: 5, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    private func tick() {
        ticks += 1
        now = Date()
        if ticks % 4 == 0 { core.sendPresence() }                                   // every 20 s
        if ticks % 12 == 0 && isRunning && connectedCount == 0 { restartRadios() }  // alone for a minute: re-scan
        publish()
    }

    // MARK: Sending

    func sendText(_ text: String) {
        guard core.sendText(text) != nil else { return }
        publish()
        scheduleSave()
    }

    func sendVoice(_ data: Data, duration: Double) {
        guard core.sendVoice(data, duration: duration) != nil else { return }
        publish()
        scheduleSave()
    }

    func clearHistory() {
        core.clearHistory()
        publish()
        scheduleSave()
    }

    // MARK: Plumbing

    private func transmit(_ data: Data, to links: [String]) {
        guard let session = session else { return }
        let connected = session.connectedPeers
        let peers = links.compactMap { peerForLink[$0] }.filter { connected.contains($0) }
        guard !peers.isEmpty else { return }
        try? session.send(data, toPeers: peers, with: .reliable)
    }

    private func linkID(for peer: MCPeerID) -> String {
        if let existing = linkForPeer[peer] { return existing }
        let link = UUID().uuidString
        linkForPeer[peer] = link
        peerForLink[link] = peer
        return link
    }

    private func dropLink(_ peer: MCPeerID) {
        guard let link = linkForPeer.removeValue(forKey: peer) else { return }
        peerForLink[link] = nil
        core.linkDown(link)
    }

    private func scheduleInvite(_ peer: MCPeerID, retry: Bool) {
        guard let uid = nearby[peer] else { return }
        // Only one side invites first (the lower ID); the other waits as a fallback.
        let delay: TimeInterval = (myID < uid ? 0.2 : 6) + (retry ? 2 : 0)
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self = self, let session = self.session, let browser = self.browser,
                  self.nearby[peer] != nil, !session.connectedPeers.contains(peer) else { return }
            let context = try? JSONEncoder().encode(["crew": self.core.crew, "uid": self.myID])
            browser.invitePeer(peer, to: session, withContext: context, timeout: 15)
        }
    }

    private func publish() {
        messages = core.messages
        roster = core.roster.values.sorted { $0.lastSeen > $1.lastSeen }
    }

    private func buzz() {
        AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
        UINotificationFeedbackGenerator().notificationOccurred(.success)
    }

    private var documents: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    }

    private var historyURL: URL { documents.appendingPathComponent("linkup-history.plist") }

    private func scheduleSave() {
        guard !isDemo else { return }
        saveWork?.cancel()
        let snapshot = core.messages
        let url = historyURL
        let work = DispatchWorkItem {
            if let data = PacketCodec.encodeHistory(snapshot) { try? data.write(to: url, options: .atomic) }
        }
        saveWork = work
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 1, execute: work)
    }

    // MARK: Test + demo modes (used by the automated simulator checks)

    func runAutotest() {
        var round = 0
        let t = Timer(timeInterval: 4, repeats: true) { [weak self] timer in
            guard let self = self else { timer.invalidate(); return }
            round += 1
            if round <= 6 { self.sendText("autotest \(round) from \(self.myName)") }
            if round >= 15 && round <= 17 { self.sendText("late \(round - 14) from \(self.myName)") }
            if round == 3 { self.sendVoice(Data(repeating: 7, count: 6000), duration: 2) }
            self.writeSelftest()
        }
        RunLoop.main.add(t, forMode: .common)
    }

    private func writeSelftest() {
        let fromOthers = core.messages.filter { $0.senderID != myID }
        let report: [String: Any] = [
            "name": myName,
            "connected": connectedCount,
            "messages": core.messages.count,
            "fromOthers": fromOthers.count,
            "voiceFromOthers": fromOthers.filter { $0.kind == .voice }.count,
            "crew": core.roster.values.map { $0.name },
            "error": lastError ?? "",
        ]
        if let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted]) {
            try? data.write(to: documents.appendingPathComponent("selftest.json"))
        }
    }

    func loadDemo() {
        isDemo = true
        myName = "Harsh"
        core.configure(name: "Harsh", crew: "fred")
        crew = core.crew
        let base = Date().addingTimeInterval(-26 * 60)
        func make(_ sender: String, _ name: String, _ minutes: Double, _ text: String?, voice: Double?, hops: Int) -> Packet {
            var p = Packet(id: UUID(), kind: voice == nil ? .text : .voice, crew: "fred", senderID: sender,
                           senderName: name, sentAt: base.addingTimeInterval(minutes * 60), ttl: 0, hops: hops)
            p.text = text
            if let v = voice {
                p.audio = Data([0])
                p.duration = v
            }
            return p
        }
        core.load(history: [
            make("r", "Riya Mehta", 0, "Reached gate 3, the line is insane", voice: nil, hops: 0),
            make(myID, "Harsh", 1, "We're inside, left of the sound desk", voice: nil, hops: 0),
            make("k", "Kabir", 4, nil, voice: 7, hops: 1),
            make("r", "Riya Mehta", 9, "Where are you?", voice: nil, hops: 2),
            make(myID, "Harsh", 10, "Meet at the spot", voice: nil, hops: 0),
            make(myID, "Harsh", 10.2, "Big flag with the yellow smiley", voice: nil, hops: 0),
            make("a", "Ananya", 18, "Getting water, back in 10", voice: nil, hops: 1),
            make(myID, "Harsh", 20, nil, voice: 4, hops: 0),
            make("k", "Kabir", 24, "He's starting!! front left", voice: nil, hops: 0),
        ])
        let now = Date()
        core.injectRoster(CrewMember(id: "r", name: "Riya Mehta", lastSeen: now.addingTimeInterval(-15), hops: 0,
                                     location: GeoPoint(latitude: 18.98472, longitude: 72.82041, accuracy: 6), locationAt: now))
        core.injectRoster(CrewMember(id: "k", name: "Kabir", lastSeen: now.addingTimeInterval(-40), hops: 1,
                                     location: GeoPoint(latitude: 18.98351, longitude: 72.81942, accuracy: 9), locationAt: now))
        core.injectRoster(CrewMember(id: "a", name: "Ananya", lastSeen: now.addingTimeInterval(-6 * 60), hops: 2))
        connectedCount = 2
        isRunning = true
        publish()
        startTimer()
    }
}

// MARK: - Multipeer delegates

extension MeshService: MCSessionDelegate {
    func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, session === self.session else { return }
            switch state {
            case .connected:
                self.core.linkUp(self.linkID(for: peerID))
            case .notConnected:
                self.dropLink(peerID)
                self.scheduleInvite(peerID, retry: true)
            default:
                break
            }
            self.connectedCount = session.connectedPeers.count
            self.publish()
        }
    }

    func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, session === self.session else { return }
            let event = self.core.receive(data, from: self.linkID(for: peerID))
            if case .message(let p) = event {
                if p.senderID != self.myID && Date().timeIntervalSince(p.sentAt) < 180 { self.buzz() }
                self.scheduleSave()
            }
            self.publish()
        }
    }

    func session(_ session: MCSession, didReceive stream: InputStream, withName streamName: String, fromPeer peerID: MCPeerID) {}

    func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, with progress: Progress) {}

    func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String, fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {}
}

extension MeshService: MCNearbyServiceBrowserDelegate {
    func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID, withDiscoveryInfo info: [String: String]?) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, browser === self.browser else { return }
            guard let info = info, info["crew"] == self.core.crew, let uid = info["uid"], uid != self.myID else { return }
            self.nearby[peerID] = uid
            self.scheduleInvite(peerID, retry: false)
        }
    }

    func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, browser === self.browser else { return }
            self.nearby[peerID] = nil
        }
    }

    func browser(_ browser: MCNearbyServiceBrowser, didNotStartBrowsingForPeers error: Error) {
        DispatchQueue.main.async { [weak self] in
            self?.lastError = "Can't search for your crew. Allow Local Network for Linkup in Settings › Privacy & Security › Local Network, then reopen the app."
        }
    }
}

extension MeshService: MCNearbyServiceAdvertiserDelegate {
    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID,
                    withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, advertiser === self.advertiser, let session = self.session,
                  let context = context,
                  let info = try? JSONDecoder().decode([String: String].self, from: context),
                  info["crew"] == self.core.crew else {
                invitationHandler(false, nil)
                return
            }
            if let uid = info["uid"], self.nearby[peerID] == nil { self.nearby[peerID] = uid }
            invitationHandler(true, session)
        }
    }

    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didNotStartAdvertisingPeer error: Error) {
        DispatchQueue.main.async { [weak self] in
            self?.lastError = "Your phone can't be found by the crew. Check Bluetooth and Wi-Fi are on and Local Network is allowed for Linkup."
        }
    }
}
