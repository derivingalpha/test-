import Foundation

// Pure mesh logic: no radios, no UI. The app plugs Multipeer Connectivity into `transmit`,
// and the test harness plugs in a simulated crowd. Keep this file Foundation-only.

enum PacketKind: String, Codable {
    case text
    case voice
    case presence
    case inventory
}

struct GeoPoint: Codable, Equatable {
    var latitude: Double
    var longitude: Double
    var accuracy: Double
}

struct Packet: Codable, Identifiable, Equatable {
    var id: UUID
    var kind: PacketKind
    var crew: String
    var senderID: String
    var senderName: String
    var sentAt: Date
    var ttl: Int
    var hops: Int = 0
    var text: String? = nil
    var audio: Data? = nil
    var duration: Double? = nil
    var location: GeoPoint? = nil
    var inventory: [UUID]? = nil

    var isChat: Bool { kind == .text || kind == .voice }
}

struct CrewMember: Identifiable, Equatable {
    let id: String
    var name: String
    var lastSeen: Date
    var hops: Int
    var location: GeoPoint? = nil
    var locationAt: Date? = nil
}

enum PacketCodec {
    static func encode(_ packet: Packet) -> Data? {
        let encoder = PropertyListEncoder()
        encoder.outputFormat = .binary
        return try? encoder.encode(packet)
    }

    static func decode(_ data: Data) -> Packet? {
        try? PropertyListDecoder().decode(Packet.self, from: data)
    }

    static func encodeHistory(_ packets: [Packet]) -> Data? {
        let encoder = PropertyListEncoder()
        encoder.outputFormat = .binary
        return try? encoder.encode(packets)
    }

    static func decodeHistory(_ data: Data) -> [Packet]? {
        try? PropertyListDecoder().decode([Packet].self, from: data)
    }
}

enum MeshEvent: Equatable {
    case ignored
    case duplicate
    case presence(String)
    case message(Packet)
}

final class MeshCore {
    static let relayTTL = 12
    static let presenceTTL = 5
    static let historyWindow: TimeInterval = 12 * 3600
    static let maxStored = 400
    static let maxTextLength = 500

    let myID: String
    private(set) var myName: String
    private(set) var crew: String
    private(set) var messages: [Packet] = []
    private(set) var roster: [String: CrewMember] = [:]
    private(set) var links: [String] = []
    private var seen = Set<UUID>()

    /// Sends encoded bytes to the given link IDs. Set by the transport.
    var transmit: (Data, [String]) -> Void = { _, _ in }
    /// Current position to attach to outgoing packets, if sharing is on.
    var currentLocation: () -> GeoPoint? = { nil }
    /// Injectable clock so the simulator can run hours in milliseconds.
    var clock: () -> Date = { Date() }

    init(myID: String, name: String, crew: String) {
        self.myID = myID
        self.myName = name
        self.crew = MeshCore.normalizeCrew(crew)
    }

    static func normalizeCrew(_ raw: String) -> String {
        let c = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return c.isEmpty ? "fred" : c
    }

    // MARK: Setup

    func configure(name: String, crew newCrew: String) {
        myName = name
        let c = MeshCore.normalizeCrew(newCrew)
        if c != crew {
            crew = c
            messages = messages.filter { $0.crew == c }
            roster = [:]
        }
    }

    func load(history: [Packet]) {
        let cutoff = clock().addingTimeInterval(-MeshCore.historyWindow)
        for p in history where p.crew == crew && p.isChat && p.sentAt > cutoff && !seen.contains(p.id) {
            seen.insert(p.id)
            messages.append(p)
        }
        messages.sort { $0.sentAt < $1.sentAt }
        trim()
    }

    func clearHistory() {
        messages.removeAll()
    }

    // MARK: Links

    func linkUp(_ link: String) {
        if !links.contains(link) { links.append(link) }
        // Tell the new neighbour what we already have; it answers with whatever we're missing.
        let inv = Packet(id: UUID(), kind: .inventory, crew: crew, senderID: myID, senderName: myName,
                         sentAt: clock(), ttl: 0, inventory: messages.map { $0.id })
        if let data = PacketCodec.encode(inv) { transmit(data, [link]) }
        if let presence = makePresence(), let data = PacketCodec.encode(presence) {
            seen.insert(presence.id)
            transmit(data, [link])
        }
    }

    func linkDown(_ link: String) {
        links.removeAll { $0 == link }
    }

    // MARK: Sending

    @discardableResult
    func sendText(_ raw: String) -> Packet? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        var p = makePacket(.text, ttl: MeshCore.relayTTL)
        p.text = String(text.prefix(MeshCore.maxTextLength))
        originate(p)
        return p
    }

    @discardableResult
    func sendVoice(_ audio: Data, duration: Double) -> Packet? {
        guard !audio.isEmpty else { return nil }
        var p = makePacket(.voice, ttl: MeshCore.relayTTL)
        p.audio = audio
        p.duration = duration
        originate(p)
        return p
    }

    func sendPresence() {
        guard let p = makePresence() else { return }
        originate(p)
    }

    private func makePresence() -> Packet? {
        makePacket(.presence, ttl: MeshCore.presenceTTL)
    }

    private func makePacket(_ kind: PacketKind, ttl: Int) -> Packet {
        Packet(id: UUID(), kind: kind, crew: crew, senderID: myID, senderName: myName,
               sentAt: clock(), ttl: ttl, location: currentLocation())
    }

    private func originate(_ p: Packet) {
        seen.insert(p.id)
        if p.isChat { insert(p) }
        guard !links.isEmpty, let data = PacketCodec.encode(p) else { return }
        transmit(data, links)
    }

    // MARK: Receiving

    @discardableResult
    func receive(_ data: Data, from link: String) -> MeshEvent {
        guard let p = PacketCodec.decode(data) else { return .ignored }
        return receive(p, from: link)
    }

    @discardableResult
    func receive(_ p: Packet, from link: String) -> MeshEvent {
        guard p.crew == crew else { return .ignored }

        if p.kind == .inventory {
            answerInventory(p.inventory ?? [], to: link)
            return .ignored
        }

        guard !seen.contains(p.id) else { return .duplicate }
        seen.insert(p.id)

        if p.senderID != myID { updateRoster(with: p) }

        var event: MeshEvent = .presence(p.senderID)
        if p.isChat {
            var stored = p
            if let t = stored.text { stored.text = String(t.prefix(MeshCore.maxTextLength)) }
            insert(stored)
            event = .message(stored)
        }

        if p.ttl > 0 {
            var forward = p
            forward.ttl -= 1
            forward.hops += 1
            let targets = links.filter { $0 != link }
            if !targets.isEmpty, let data = PacketCodec.encode(forward) { transmit(data, targets) }
        }
        return event
    }

    private func answerInventory(_ theirs: [UUID], to link: String) {
        let have = Set(theirs)
        for m in messages where !have.contains(m.id) {
            var copy = m
            copy.ttl = MeshCore.relayTTL
            copy.hops = (m.senderID == myID) ? 0 : m.hops + 1
            if let data = PacketCodec.encode(copy) { transmit(data, [link]) }
        }
    }

    // MARK: State

    private func insert(_ p: Packet) {
        if let last = messages.last, p.sentAt < last.sentAt {
            let idx = messages.firstIndex { $0.sentAt > p.sentAt } ?? messages.count
            messages.insert(p, at: idx)
        } else {
            messages.append(p)
        }
        trim()
    }

    private func trim() {
        let cutoff = clock().addingTimeInterval(-MeshCore.historyWindow)
        if let first = messages.first, first.sentAt < cutoff {
            messages.removeAll { $0.sentAt < cutoff }
        }
        if messages.count > MeshCore.maxStored {
            messages.removeFirst(messages.count - MeshCore.maxStored)
        }
    }

    private func updateRoster(with p: Packet) {
        let now = clock()
        let stamp = min(p.sentAt, now)
        var m = roster[p.senderID] ?? CrewMember(id: p.senderID, name: p.senderName, lastSeen: stamp, hops: p.hops)
        if stamp >= m.lastSeen {
            m.lastSeen = stamp
            m.hops = p.hops
            m.name = p.senderName
        }
        if let loc = p.location, stamp >= (m.locationAt ?? .distantPast) {
            m.location = loc
            m.locationAt = stamp
        }
        roster[p.senderID] = m
    }

    /// Demo/screenshot support only.
    func injectRoster(_ member: CrewMember) {
        roster[member.id] = member
    }
}
