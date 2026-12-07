import SwiftUI
import CoreLocation

struct CrewView: View {
    @EnvironmentObject var mesh: MeshService
    @EnvironmentObject var location: LocationService
    @Environment(\.dismiss) private var dismiss

    private var fresh: [CrewMember] { mesh.roster.filter { mesh.now.timeIntervalSince($0.lastSeen) < 90 } }

    var body: some View {
        ZStack {
            M3.background.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    header
                    LocationNotice()
                    if mesh.roster.isEmpty {
                        emptyCard
                    }
                    ForEach(mesh.roster) { m in
                        CrewCard(member: m)
                    }
                }
                .padding(.horizontal, 18)
                .padding(.top, 24)
                .padding(.bottom, 30)
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .preferredColorScheme(.dark)
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Your crew")
                    .font(M3.rounded(30, .heavy))
                    .foregroundColor(M3.onSurface)
                let near = fresh.filter { $0.hops == 0 }.count
                let relayed = fresh.count - near
                Text("\(near) in range · \(relayed) via relay · \(mesh.roster.count) total")
                    .font(M3.rounded(14, .semibold))
                    .foregroundColor(M3.onSurfaceVariant)
            }
            Spacer()
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 15, weight: .heavy))
                    .foregroundColor(M3.onSurface)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(M3.surfaceHigh))
            }
            .buttonStyle(PressScale())
        }
    }

    private var emptyCard: some View {
        VStack(spacing: 10) {
            Image(systemName: "person.3.sequence.fill")
                .font(.system(size: 30, weight: .bold))
                .foregroundColor(M3.primary)
            Text("Nobody yet")
                .font(M3.rounded(18, .heavy))
                .foregroundColor(M3.onSurface)
            Text("Friends show up here as soon as their phone is in range, directly or through another friend.")
                .font(M3.rounded(14, .medium))
                .foregroundColor(M3.onSurfaceVariant)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(24)
        .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(M3.surfaceContainer))
    }
}

private struct LocationNotice: View {
    @EnvironmentObject var location: LocationService

    var body: some View {
        if let message = message {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .bold))
                    .foregroundColor(M3.primary)
                Text(message)
                    .font(M3.rounded(14, .medium))
                    .foregroundColor(M3.onSecondaryContainer)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(M3.secondaryContainer))
        }
    }

    private var icon: String {
        location.location == nil ? "location.magnifyingglass" : "location.north.line.fill"
    }

    private var message: String? {
        switch location.status {
        case .denied, .restricted:
            return "Location is off for Linkup, so there are no arrows. Turn it on in Settings › Linkup › Location."
        default:
            break
        }
        if location.location == nil {
            return "Finding your GPS position. It works without internet; open sky helps."
        }
        return "Arrows point to each friend's last shared spot. Hold your phone flat."
    }
}

struct CrewCard: View {
    struct Nav {
        let arrow: Double
        let label: String
        let stale: Bool
    }

    let member: CrewMember
    @EnvironmentObject var mesh: MeshService
    @EnvironmentObject var location: LocationService

    private var age: TimeInterval { mesh.now.timeIntervalSince(member.lastSeen) }

    var body: some View {
        HStack(spacing: 14) {
            Avatar(name: member.name, key: member.id, size: 52)
            VStack(alignment: .leading, spacing: 7) {
                Text(member.name)
                    .font(M3.rounded(19, .heavy))
                    .foregroundColor(M3.onSurface)
                    .lineLimit(1)
                StatusChip(text: statusText, color: statusColor)
            }
            Spacer(minLength: 8)
            CompassBadge(nav: nav)
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 26, style: .continuous).fill(M3.surfaceContainer))
    }

    private var statusText: String {
        if age < 90 {
            if member.hops == 0 { return "In range" }
            return member.hops == 1 ? "Via 1 relay" : "Via \(member.hops) relays"
        }
        let mins = Int(age / 60)
        return mins < 60 ? "Seen \(max(mins, 1))m ago" : "Seen \(mins / 60)h ago"
    }

    private var statusColor: Color {
        if age >= 90 { return M3.onSurfaceVariant }
        return member.hops == 0 ? M3.primary : M3.warning
    }

    private var nav: Nav? {
        guard let loc = member.location, let me = location.location else { return nil }
        let target = CLLocation(latitude: loc.latitude, longitude: loc.longitude)
        let meters = me.distance(from: target)
        let bearing = Geo.bearing(from: me.coordinate, to: target.coordinate)
        var label = Geo.distanceText(meters)
        if location.heading == nil && meters >= 10 { label += " " + Geo.compass(bearing) }
        let stale = mesh.now.timeIntervalSince(member.locationAt ?? .distantPast) > 180
        return Nav(arrow: bearing - (location.heading ?? 0), label: label, stale: stale)
    }
}

private struct StatusChip: View {
    let text: String
    let color: Color

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(text).font(M3.rounded(12, .heavy))
        }
        .foregroundColor(color)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(Capsule().fill(color.opacity(0.14)))
    }
}

private struct CompassBadge: View {
    let nav: CrewCard.Nav?

    var body: some View {
        VStack(spacing: 5) {
            ZStack {
                Circle().fill(M3.surfaceHigh)
                Circle().stroke(Color.white.opacity(0.07), lineWidth: 1)
                ForEach(0..<8, id: \.self) { i in
                    Capsule()
                        .fill(M3.outline)
                        .frame(width: 2, height: i % 2 == 0 ? 6 : 3)
                        .offset(y: -26)
                        .rotationEffect(.degrees(Double(i) * 45))
                }
                if let nav = nav {
                    Image(systemName: "location.north.fill")
                        .font(.system(size: 24, weight: .bold))
                        .foregroundColor(nav.stale ? M3.onSurfaceVariant : M3.primary)
                        .rotationEffect(.degrees(nav.arrow))
                        .animation(.spring(response: 0.45, dampingFraction: 0.8), value: nav.arrow)
                } else {
                    Image(systemName: "location.slash")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundColor(M3.onSurfaceVariant)
                }
            }
            .frame(width: 64, height: 64)
            Text(nav?.label ?? "no GPS")
                .font(M3.rounded(12, .heavy).monospacedDigit())
                .foregroundColor(nav == nil ? M3.onSurfaceVariant : M3.onSurface)
        }
    }
}
