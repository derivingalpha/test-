import Foundation

// Backtest harness for MeshCore: simulates a crowd of phones whose links come and go,
// with packets dropped mid-flight when a link breaks, and checks that every message
// reaches every crew member once the crew is back in range, with no duplicates.

var failures = 0
var checks = 0
func check(_ cond: @autoclosure () -> Bool, _ msg: @autoclosure () -> String) {
    checks += 1
    if !cond() {
        failures += 1
        if failures <= 40 { print("  FAIL: \(msg())") }
    }
}

struct RNG {
    var state: UInt64
    init(_ seed: UInt64) { state = seed &+ 0x9E3779B97F4A7C15 }
    mutating func next() -> UInt64 {
        state = state &+ 0x9E3779B97F4A7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
    mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
    mutating func chance(_ p: Double) -> Bool { Double(next() % 1_000_000) / 1_000_000.0 < p }
    mutating func bytes(_ n: Int) -> Data { Data((0..<n).map { _ in UInt8(truncatingIfNeeded: next()) }) }
}

struct Edge: Hashable {
    let a: Int, b: Int
    init(_ x: Int, _ y: Int) { a = min(x, y); b = max(x, y) }
}

final class SimNet {
    var nodes: [MeshCore] = []
    var crews: [String] = []
    var links = Set<Edge>()
    var queue: [(from: Int, to: Int, data: Data)] = []
    var transmissions = 0
    var now = Date(timeIntervalSince1970: 1_800_000_000)
    var sentChat: [UUID: String] = [:]   // id -> crew
    var stormGuard = 0

    init(crews: [String]) {
        self.crews = crews
        for i in 0..<crews.count { nodes.append(makeNode(i)) }
    }

    func makeNode(_ i: Int) -> MeshCore {
        let core = MeshCore(myID: "id\(i)", name: "P\(i)", crew: crews[i])
        wire(core, i)
        return core
    }

    func wire(_ core: MeshCore, _ i: Int) {
        core.clock = { [unowned self] in self.now }
        core.currentLocation = { GeoPoint(latitude: 18.98 + Double(i) * 0.0001, longitude: 72.82, accuracy: 8) }
        core.transmit = { [unowned self] data, targets in
            for t in targets {
                guard let j = Int(t.dropFirst()) else { continue }
                self.queue.append((i, j, data))
                self.transmissions += 1
            }
        }
    }

    func connect(_ i: Int, _ j: Int) {
        guard i != j else { return }
        let e = Edge(i, j)
        guard !links.contains(e) else { return }
        links.insert(e)
        nodes[i].linkUp("n\(j)")
        nodes[j].linkUp("n\(i)")
    }

    func disconnect(_ i: Int, _ j: Int) {
        let e = Edge(i, j)
        guard links.contains(e) else { return }
        links.remove(e)
        nodes[i].linkDown("n\(j)")
        nodes[j].linkDown("n\(i)")
        queue.removeAll { Edge($0.from, $0.to) == e }   // in-flight data is lost
    }

    func isolate(_ i: Int) {
        for e in links where e.a == i || e.b == i { disconnect(e.a, e.b) }
    }

    /// Kill the app and relaunch it from its saved history (what happens if iOS kills it).
    func relaunch(_ i: Int) {
        isolate(i)
        let saved = PacketCodec.encodeHistory(nodes[i].messages) ?? Data()
        let fresh = makeNode(i)
        fresh.load(history: PacketCodec.decodeHistory(saved) ?? [])
        nodes[i] = fresh
    }

    @discardableResult
    func deliver(limit: Int = .max) -> Int {
        var n = 0
        while !queue.isEmpty && n < limit {
            let m = queue.removeFirst()
            n += 1
            stormGuard += 1
            guard links.contains(Edge(m.from, m.to)) else { continue }
            nodes[m.to].receive(m.data, from: "n\(m.from)")
        }
        return n
    }

    func say(_ i: Int, _ text: String) {
        if let p = nodes[i].sendText(text) { sentChat[p.id] = crews[i] }
    }

    func talk(_ i: Int, bytes: Data, secs: Double) {
        if let p = nodes[i].sendVoice(bytes, duration: secs) { sentChat[p.id] = crews[i] }
    }

    func assertConverged(_ label: String) {
        for (i, node) in nodes.enumerated() {
            let ids = node.messages.map { $0.id }
            check(Set(ids).count == ids.count, "\(label): node \(i) shows a duplicate message")
            let expected = Set(sentChat.filter { $0.value == crews[i] }.map { $0.key })
            let got = Set(ids)
            check(got == expected, "\(label): node \(i) has \(got.count)/\(expected.count) messages (missing \(expected.subtracting(got).count), foreign \(got.subtracting(expected).count))")
            let times = node.messages.map { $0.sentAt }
            check(times == times.sorted(), "\(label): node \(i) messages out of order")
        }
    }
}

func fullMesh(_ net: SimNet, _ members: [Int]) {
    for a in members { for b in members where a < b { net.connect(a, b) } }
}

// MARK: - Scenarios

func scenarioLine() {
    let net = SimNet(crews: Array(repeating: "fred", count: 6))
    for i in 0..<5 { net.connect(i, i + 1) }
    net.deliver()
    net.say(0, "hello from the front")
    net.say(5, "back by the bar")
    net.deliver()
    net.assertConverged("line of 6")
    let lastHops = net.nodes[5].messages.first { $0.senderID == "id0" }?.hops
    check(lastHops == 4, "line of 6: end of line should see 4 relays, saw \(String(describing: lastHops))")
    check(net.nodes[1].messages.first { $0.senderID == "id0" }?.hops == 0, "line of 6: neighbour should see it as direct")
    check(net.nodes[0].roster.count == 5, "line of 6: node 0 should know all 5 others, knows \(net.nodes[0].roster.count)")
}

func scenarioPartitionHeal() {
    let net = SimNet(crews: Array(repeating: "fred", count: 6))
    fullMesh(net, [0, 1, 2])
    fullMesh(net, [3, 4, 5])
    net.deliver()
    for k in 0..<5 { net.say(k % 3, "left side \(k)"); net.say(3 + k % 3, "right side \(k)") }
    net.deliver()
    check(net.nodes[0].messages.count == 5, "partition: left side should only see its own 5")
    net.connect(2, 3)   // one person walks over
    net.deliver()
    net.assertConverged("partition heal")
}

func scenarioLateJoiner() {
    let net = SimNet(crews: Array(repeating: "fred", count: 6))
    fullMesh(net, [0, 1, 2, 3, 4])
    net.deliver()
    for k in 0..<20 { net.say(k % 5, "msg \(k)") }
    net.deliver()
    net.connect(5, 2)
    net.deliver()
    net.assertConverged("late joiner")
}

func scenarioCrewIsolation() {
    let net = SimNet(crews: ["fred", "fred", "fred", "fred", "strangers"])
    fullMesh(net, [0, 1, 2, 3, 4])
    net.deliver()
    net.say(0, "crew only")
    net.say(4, "stranger danger")
    net.deliver()
    net.assertConverged("crew isolation")
    check(net.nodes[0].roster["id4"] == nil, "crew isolation: stranger should not appear in crew list")
    check(net.nodes[4].messages.allSatisfy { $0.senderID == "id4" }, "crew isolation: stranger saw crew messages")
}

func scenarioRelaunch() {
    let net = SimNet(crews: Array(repeating: "fred", count: 4))
    fullMesh(net, [0, 1, 2, 3])
    net.deliver()
    for k in 0..<8 { net.say(k % 4, "before \(k)") }
    net.deliver()
    net.relaunch(2)
    check(net.nodes[2].messages.count == 8, "relaunch: history should survive restart, has \(net.nodes[2].messages.count)")
    for k in 0..<4 { net.say(k % 2, "while away \(k)") }
    net.deliver()
    fullMesh(net, [0, 1, 2, 3])
    net.deliver()
    net.assertConverged("relaunch")
}

func scenarioStormBound() {
    let n = 8
    let net = SimNet(crews: Array(repeating: "fred", count: n))
    fullMesh(net, Array(0..<n))
    net.deliver()
    let before = net.transmissions
    for k in 0..<10 { net.say(k % n, "storm \(k)") }
    net.deliver()
    let used = net.transmissions - before
    check(used <= 10 * n * (n - 1), "storm: \(used) transmissions for 10 messages in a full mesh of 8 (bound \(10 * n * (n - 1)))")
    net.assertConverged("storm")
}

func scenarioCodec() {
    var rng = RNG(42)
    let core = MeshCore(myID: "me", name: "Harsh", crew: "Fred ")
    check(core.crew == "fred", "codec: crew code should be normalised")
    var p = Packet(id: UUID(), kind: .voice, crew: "fred", senderID: "x", senderName: "Riya 🎧",
                   sentAt: Date(), ttl: 12, audio: rng.bytes(80_000), duration: 19.5,
                   location: GeoPoint(latitude: 18.984, longitude: 72.82, accuracy: 6))
    p.text = String(repeating: "a", count: 2000)
    let data = PacketCodec.encode(p)
    check(data != nil, "codec: 80 KB voice note should encode")
    check(data.flatMap(PacketCodec.decode) == p, "codec: 80 KB voice note round trip")
    let ev = core.receive(data!, from: "L")
    if case .message(let m) = ev {
        check((m.text ?? "").count == MeshCore.maxTextLength, "codec: long text should be capped")
    } else {
        check(false, "codec: valid voice packet not accepted")
    }
    for k in 0..<2000 {
        let junk = rng.bytes(1 + rng.int(600))
        check(core.receive(junk, from: "L") == .ignored, "codec: junk \(k) not ignored")
    }
    if let d = data {
        for cut in [1, 10, 100, d.count / 2, d.count - 1] {
            check(core.receive(d.prefix(cut), from: "L") == .ignored, "codec: truncated packet (\(cut) bytes) not ignored")
        }
    }
}

func scenarioLimits() {
    let net = SimNet(crews: ["fred", "fred"])
    net.connect(0, 1)
    net.deliver()
    for k in 0..<450 { net.say(0, "spam \(k)"); net.now.addTimeInterval(1) }
    net.deliver()
    check(net.nodes[1].messages.count == MeshCore.maxStored, "limits: should cap at \(MeshCore.maxStored), has \(net.nodes[1].messages.count)")
    net.now.addTimeInterval(13 * 3600)
    net.say(0, "next morning")
    net.deliver()
    check(net.nodes[0].messages.count == 1, "limits: 12h-old messages should be pruned, has \(net.nodes[0].messages.count)")
}

func scenarioClockSkew() {
    let net = SimNet(crews: ["fred", "fred", "fred"])
    fullMesh(net, [0, 1, 2])
    net.deliver()
    net.say(0, "first")
    let realNow = net.now
    net.now = realNow.addingTimeInterval(-120)   // phone 1's clock is 2 minutes behind
    net.say(1, "skewed")
    net.now = realNow
    net.deliver()
    net.assertConverged("clock skew")
}

// MARK: - Randomised crowd runs

struct Stats { var runs = 0, messages = 0, maxPerMessage = 0, relaunches = 0, flaps = 0 }

func randomCrowd(seed: UInt64, stats: inout Stats) {
    var rng = RNG(seed)
    let n = 2 + rng.int(7)                          // 2...8 phones
    var crews = Array(repeating: "fred", count: n)
    if n > 3 && rng.chance(0.3) { crews[n - 1] = "strangers" }
    let net = SimNet(crews: crews)
    let steps = 20 + rng.int(60)
    let linkP = 0.15 + Double(rng.int(50)) / 100.0  // how connected the crowd is
    for step in 0..<steps {
        net.now.addTimeInterval(Double(5 + rng.int(60)))
        // people move: links appear and vanish
        for a in 0..<n {
            for b in (a + 1)..<n where rng.chance(0.25) {
                if rng.chance(linkP) { net.connect(a, b) } else { net.disconnect(a, b); stats.flaps += 1 }
            }
        }
        // chat
        for i in 0..<n where rng.chance(0.3) {
            if rng.chance(0.25) {
                net.talk(i, bytes: rng.bytes(200 + rng.int(3000)), secs: Double(1 + rng.int(19)))
            } else {
                net.say(i, "s\(seed)-\(step)-\(i)")
            }
        }
        if rng.chance(0.05) { net.sendPresenceAll() }
        // partial delivery so links break with data in flight
        net.deliver(limit: rng.int(40))
        if rng.chance(0.04) { net.relaunch(rng.int(n)); stats.relaunches += 1 }
        if rng.chance(0.05) { net.isolate(rng.int(n)) }   // someone locks their phone
    }
    // Everyone ends up at the meeting spot within range of at least one other crew member.
    // (Phones on a different crew code never link up in the real app, so they only hang off the edge here.)
    var order = (0..<n).filter { crews[$0] == "fred" }
    for i in stride(from: order.count - 1, to: 0, by: -1) { order.swapAt(i, rng.int(i + 1)) }
    for k in 1..<order.count { net.connect(order[k], order[rng.int(k)]) }   // random spanning tree
    for s in 0..<n where crews[s] != "fred" { net.connect(s, order[rng.int(order.count)]) }
    net.deliver()
    check(net.queue.isEmpty, "seed \(seed): queue not drained")
    net.assertConverged("seed \(seed) (n=\(n), steps=\(steps))")
    stats.runs += 1
    stats.messages += net.sentChat.count
    if !net.sentChat.isEmpty { stats.maxPerMessage = max(stats.maxPerMessage, net.transmissions / net.sentChat.count) }
}

extension SimNet {
    func sendPresenceAll() { for node in nodes { node.sendPresence() } }
}

// MARK: - Run

let started = Date()
print("Linkup mesh backtest")
let fixed: [(String, () -> Void)] = [
    ("line of 6 phones", scenarioLine),
    ("crowd splits and re-joins", scenarioPartitionHeal),
    ("friend arrives late", scenarioLateJoiner),
    ("strangers on another crew code", scenarioCrewIsolation),
    ("app killed and relaunched", scenarioRelaunch),
    ("8 phones, no message storm", scenarioStormBound),
    ("voice notes, junk and truncated data", scenarioCodec),
    ("history cap and 12h pruning", scenarioLimits),
    ("phone clocks out of sync", scenarioClockSkew),
]
for (name, run) in fixed {
    let before = failures
    run()
    print("  \(failures == before ? "PASS" : "FAIL")  \(name)")
}

let runs = Int(CommandLine.arguments.dropFirst().first ?? "") ?? 3000
var stats = Stats()
let beforeRandom = failures
for seed in 0..<UInt64(runs) { randomCrowd(seed: seed, stats: &stats) }
print("  \(failures == beforeRandom ? "PASS" : "FAIL")  \(stats.runs) random crowds: \(stats.messages) messages, \(stats.flaps) link drops, \(stats.relaunches) app relaunches, worst \(stats.maxPerMessage) radio sends per message")

print(String(format: "%d checks, %d failures, %.1fs", checks, failures, Date().timeIntervalSince(started)))
exit(failures == 0 ? 0 : 1)
