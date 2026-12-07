import SwiftUI

extension Color {
    init(hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB,
                  red: Double((hex >> 16) & 0xFF) / 255,
                  green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255,
                  opacity: alpha)
    }
}

/// Material 3 dark scheme, seeded from an electric lime.
enum M3 {
    static let background = Color(hex: 0x0D0F12)
    static let surface = Color(hex: 0x13161B)
    static let surfaceContainer = Color(hex: 0x1A1D24)
    static let surfaceHigh = Color(hex: 0x232731)
    static let surfaceHighest = Color(hex: 0x2D323E)
    static let outline = Color(hex: 0x434957)
    static let onSurface = Color(hex: 0xE7E9F0)
    static let onSurfaceVariant = Color(hex: 0xA3AAB8)
    static let primary = Color(hex: 0xB9F46C)
    static let onPrimary = Color(hex: 0x1A3300)
    static let primaryContainer = Color(hex: 0x2B470D)
    static let onPrimaryContainer = Color(hex: 0xD6FFA6)
    static let secondaryContainer = Color(hex: 0x283044)
    static let onSecondaryContainer = Color(hex: 0xD9E2FF)
    static let error = Color(hex: 0xFF6B6B)
    static let errorContainer = Color(hex: 0x4E1818)
    static let onErrorContainer = Color(hex: 0xFFDAD6)
    static let warning = Color(hex: 0xFFC857)

    static let avatarPalette: [Color] = ([0xFFB4AB, 0xFFD27A, 0xB9F46C, 0x7FE3C9, 0x8ECDFF, 0xB8A6FF, 0xF7A6E1, 0xFF9E7A] as [UInt32]).map { Color(hex: $0) }

    static func avatarColor(for key: String) -> Color {
        var h = 0
        for s in key.unicodeScalars { h = (h &* 31 &+ Int(s.value)) & 0x7FFF_FFFF }
        return avatarPalette[h % avatarPalette.count]
    }

    static func rounded(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .rounded)
    }
}

struct Avatar: View {
    let name: String
    let key: String
    var size: CGFloat = 34

    var body: some View {
        Text(initials)
            .font(.system(size: size * 0.4, weight: .heavy, design: .rounded))
            .foregroundColor(Color.black.opacity(0.78))
            .frame(width: size, height: size)
            .background(Circle().fill(M3.avatarColor(for: key)))
    }

    private var initials: String {
        let parts = name.split(separator: " ").prefix(2)
        let letters = parts.compactMap { $0.first }.map { String($0) }.joined()
        return letters.isEmpty ? "?" : letters.uppercased()
    }
}

struct PulseDot: View {
    let color: Color
    @State private var pulse = false

    var body: some View {
        ZStack {
            Circle()
                .fill(color.opacity(0.45))
                .frame(width: 20, height: 20)
                .scaleEffect(pulse ? 1.2 : 0.4)
                .opacity(pulse ? 0 : 1)
            Circle()
                .fill(color)
                .frame(width: 9, height: 9)
        }
        .frame(width: 20, height: 20)
        .onAppear {
            withAnimation(.easeOut(duration: 1.6).repeatForever(autoreverses: false)) { pulse = true }
        }
    }
}

struct Waveform: View {
    let seed: UUID
    let color: Color
    var bars = 24

    var body: some View {
        HStack(alignment: .center, spacing: 2.5) {
            ForEach(0..<bars, id: \.self) { i in
                Capsule()
                    .fill(color)
                    .frame(width: 3, height: Waveform.height(seed, i))
            }
        }
        .frame(height: 30)
    }

    static func height(_ seed: UUID, _ i: Int) -> CGFloat {
        let bytes = withUnsafeBytes(of: seed.uuid) { Array($0) }
        let b = Int(bytes[i % 16]) ^ (i &* 53)
        let shaped = sin(Double(i) / 3.2) * 6 + 12
        return CGFloat(max(5, min(28, shaped + Double(b % 12) - 4)))
    }
}

struct PressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .animation(.spring(response: 0.25, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

struct AssistChip: View {
    let icon: String
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) {
                Image(systemName: icon).font(.system(size: 13, weight: .bold))
                Text(title).font(M3.rounded(14, .semibold))
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .foregroundColor(M3.onSecondaryContainer)
            .background(Capsule().fill(M3.secondaryContainer))
            .overlay(Capsule().stroke(Color.white.opacity(0.06), lineWidth: 1))
        }
        .buttonStyle(PressScale())
    }
}

/// Chat bubble with one tight corner pointing at the sender.
struct BubbleShape: Shape {
    var mine: Bool
    var tail: Bool

    func path(in rect: CGRect) -> Path {
        let big: CGFloat = min(22, rect.height / 2)
        let small: CGFloat = tail ? 6 : big
        let tl = big
        let tr = big
        let bl = mine ? big : small
        let br = mine ? small : big
        var p = Path()
        p.move(to: CGPoint(x: rect.minX + tl, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX - tr, y: rect.minY))
        p.addArc(center: CGPoint(x: rect.maxX - tr, y: rect.minY + tr), radius: tr,
                 startAngle: .degrees(-90), endAngle: .degrees(0), clockwise: false)
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - br))
        p.addArc(center: CGPoint(x: rect.maxX - br, y: rect.maxY - br), radius: br,
                 startAngle: .degrees(0), endAngle: .degrees(90), clockwise: false)
        p.addLine(to: CGPoint(x: rect.minX + bl, y: rect.maxY))
        p.addArc(center: CGPoint(x: rect.minX + bl, y: rect.maxY - bl), radius: bl,
                 startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false)
        p.addLine(to: CGPoint(x: rect.minX, y: rect.minY + tl))
        p.addArc(center: CGPoint(x: rect.minX + tl, y: rect.minY + tl), radius: tl,
                 startAngle: .degrees(180), endAngle: .degrees(270), clockwise: false)
        p.closeSubpath()
        return p
    }
}

struct ScreenBackground: View {
    var body: some View {
        ZStack {
            M3.background
            RadialGradient(colors: [M3.primary.opacity(0.13), .clear], center: .topLeading, startRadius: 10, endRadius: 460)
            RadialGradient(colors: [Color(hex: 0x7A5CFF).opacity(0.10), .clear], center: .topTrailing, startRadius: 10, endRadius: 380)
        }
        .ignoresSafeArea()
    }
}
