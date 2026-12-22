import SwiftUI

/// The Metal Works logo is welded onto the screen: an arc runs across it, the letters cool from white hot, then it lands with a hit.
/// Every frame is worked out from the time alone, so nothing builds up and it can be drawn at any moment (see ios/tests/BootFrames.swift).
struct WeldFrame: View {
    static let hit = 1.36, length = 2.35
    private static let start = 0.12, end = 1.28
    let time: Double
    let logo: Image

    var body: some View {
        Canvas { context, size in Self.draw(&context, size, time, logo) }
            .background(Color(red: 0.035, green: 0.027, blue: 0.031))
    }

    private static func random(_ i: Int, _ k: Double) -> Double {
        let x = sin(Double(i) * 127.1 + k * 311.7) * 43758.5453
        return x - x.rounded(.down)
    }
    private static func clamp(_ x: Double) -> Double { min(1, max(0, x)) }
    private static func ease(_ x: Double) -> Double { x * x * (3 - 2 * x) }
    private static func headX(_ t: Double) -> Double { ease(clamp((t - start) / (end - start))) }
    private static func headY(_ t: Double) -> Double { 0.42 + 0.33 * sin(t * 23) + 0.05 * sin(t * 71) }
    private static func color(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1) -> Color {
        Color(red: r / 255, green: g / 255, blue: b / 255, opacity: clamp(a))
    }

    private static func draw(_ context: inout GraphicsContext, _ size: CGSize, _ t: Double, _ logo: Image) {
        let width = min(size.width * 0.86, 620), height = width * 330 / 970, all = Path(CGRect(origin: .zero, size: size))
        let landed = t >= hit, since = max(0, t - hit)
        let punch = landed ? 1 + 0.13 * exp(-since * 11) * cos(since * 30) : 1, shake = landed ? exp(-since * 9) * 9 : 0
        let middle = CGPoint(x: size.width / 2 + shake * sin(t * 97), y: size.height * 0.46 + shake * cos(t * 83))
        func head(_ q: Double) -> CGPoint {
            CGPoint(x: middle.x - width / 2 + headX(q) * width, y: middle.y - height / 2 + headY(q) * height)
        }
        let arc = t > start && t < end + 0.05, flicker = 0.72 + 0.28 * random(Int(t * 60), 3), point = head(t)

        var light = context
        light.blendMode = .plusLighter
        func glow(_ at: CGPoint, _ radius: Double, _ stops: [Gradient.Stop]) {
            light.fill(all, with: .radialGradient(Gradient(stops: stops), center: at, startRadius: 0, endRadius: radius))
        }
        if arc {
            glow(point, size.width * 0.95, [.init(color: color(255, 120, 60, 0.42 * flicker), location: 0),
                                            .init(color: color(205, 31, 59, 0.2 * flicker), location: 0.35),
                                            .init(color: color(205, 31, 59, 0), location: 1)])
        }
        if landed {
            glow(middle, size.width * 1.05, [.init(color: color(225, 40, 60, 0.55 * exp(-since * 1.5) + 0.13), location: 0),
                                             .init(color: color(205, 31, 59, 0), location: 1)])
        }

        // Cold behind, white hot at the arc, bare in front of it.
        let place = CGRect(x: middle.x - width * punch / 2, y: middle.y - height * punch / 2, width: width * punch, height: height * punch)
        var metal = Gradient(colors: [.clear, .clear])
        if landed {
            let cool = ease(clamp(since / 0.55)), hot = color(255, 238 + 17 * cool, 190 + 65 * cool)
            metal = Gradient(colors: [hot, hot])
        } else if t > start {
            let heat: [(Double, Color)] = [(-1, color(141, 134, 137)), (-0.62, color(163, 26, 49)), (-0.34, color(240, 65, 43)),
                                           (-0.15, color(255, 165, 46)), (-0.05, color(255, 243, 196)), (0, .white), (0.012, color(255, 255, 255, 0))]
            // Places outside the logo are left to SwiftUI, which wants them between 0 and 1.
            let x = headX(t), reach = 0.75
            metal = Gradient(stops: heat.map { .init(color: $0.1, location: clamp(x + $0.0 * reach)) })
        }
        func drawLogo(_ target: GraphicsContext) {
            target.drawLayer { layer in
                layer.draw(logo, in: place)
                layer.blendMode = .sourceIn
                layer.fill(all, with: .linearGradient(metal, startPoint: CGPoint(x: place.minX, y: 0), endPoint: CGPoint(x: place.maxX, y: 0)))
            }
        }
        if t > start {
            var bloom = light
            bloom.opacity = landed ? exp(-since * 3.2) : 0.55
            bloom.addFilter(.blur(radius: 11))
            drawLogo(bloom)
            drawLogo(context)
        }

        func spark(_ i: Int, _ born: Double, _ from: CGPoint, _ vx: Double, _ vy: Double, _ life: Double) {
            let age = t - born
            guard age >= 0, age <= life else { return }
            let f = age / life, fall = 1150.0, tail = 0.026, now = vy + fall * age
            let x = from.x + vx * age, y = from.y + vy * age + fall * age * age / 2
            var line = Path()
            line.move(to: CGPoint(x: x - vx * tail, y: y - now * tail))
            line.addLine(to: CGPoint(x: x, y: y))
            let shade = f < 0.3 ? color(255, 246, 214, 1 - f * 0.4) : f < 0.65 ? color(255, 168, 50, 1 - f * 0.6) : color(230, 50, 35, (1 - f) * 1.8)
            light.stroke(line, with: .color(shade), style: StrokeStyle(lineWidth: (1.1 + 1.7 * random(i, 9)) * (1 - f * 0.6), lineCap: .round))
        }
        for i in 0..<230 {
            let born = start + (end - start) * Double(i) / 230
            guard t >= born else { break }
            let way = -Double.pi * (0.08 + 0.95 * random(i, 1)), speed = 120 + 560 * pow(random(i, 2), 1.6)
            spark(i, born, head(born), cos(way) * speed - 90, sin(way) * speed, 0.35 + 0.6 * random(i, 4))
        }
        if landed {
            for i in 0..<170 {
                let way = 2 * Double.pi * random(i, 5), speed = 260 + 900 * random(i, 6)
                let from = CGPoint(x: middle.x + (random(i, 7) - 0.5) * width * 0.9, y: middle.y + (random(i, 8) - 0.5) * height * 0.6)
                spark(i, hit, from, cos(way) * speed, sin(way) * speed * 0.75 - 120, 0.4 + 0.65 * random(i, 4))
            }
            let reach = since * size.width * 2.6, fade = exp(-since * 7)
            light.stroke(Path(ellipseIn: CGRect(x: middle.x - reach, y: middle.y - reach / 2, width: reach * 2, height: reach)),
                         with: .color(color(255, 190, 150, 0.6 * fade)), lineWidth: 2 + 10 * fade)
        }
        if arc {
            glow(point, 64 * flicker + 18, [.init(color: .white, location: 0), .init(color: color(215, 235, 255, 0.95), location: 0.16),
                                            .init(color: color(120, 170, 255, 0.35), location: 0.42), .init(color: color(80, 120, 255, 0), location: 1)])
            var flare = Path()
            flare.move(to: CGPoint(x: point.x - 150 * flicker, y: point.y))
            flare.addLine(to: CGPoint(x: point.x + 150 * flicker, y: point.y))
            light.stroke(flare, with: .color(color(220, 235, 255, 0.7 * flicker)), lineWidth: 1.6)
        }
        // One flash, on the hit. Repeated flashing can be harmful, so the arc only shimmers.
        let flash = landed ? 0.85 * exp(-since * 16) : 0
        if flash > 0.01 { context.fill(all, with: .color(color(255, 240, 225, flash))) }

        let shown = ease(clamp((since - 0.18) / 0.35))
        if landed, shown > 0 {
            let name = Text("Carol Lake Inspects").font(.system(size: width * 0.062, weight: .heavy).italic()).foregroundColor(.white.opacity(0.86 * shown))
            context.draw(name, at: CGPoint(x: middle.x, y: middle.y + height / 2 + width * 0.12 + (1 - shown) * 10))
        }
    }
}

#if canImport(UIKit)
import UIKit

struct InspectionBootScreen: View {
    let onDone: () -> Void
    @State private var began = Date()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(paused: reduceMotion)) { moment in
            WeldFrame(time: reduceMotion ? WeldFrame.length : min(moment.date.timeIntervalSince(began), WeldFrame.length), logo: Image("WeldLogo"))
        }
        .ignoresSafeArea()
        .contentShape(Rectangle())
        .onTapGesture(perform: onDone)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Carol Lake Metal Works. Carol Lake Inspects.")
        .accessibilityAddTraits(.isButton)
        .task {
            began = Date()
            let bump = UIImpactFeedbackGenerator(style: .heavy)
            bump.prepare()
            if !reduceMotion {
                try? await Task.sleep(for: .seconds(WeldFrame.hit))
                guard !Task.isCancelled else { return }
                bump.impactOccurred()
            }
            try? await Task.sleep(for: .seconds(reduceMotion ? 0.6 : WeldFrame.length - WeldFrame.hit - 0.2))
            guard !Task.isCancelled else { return }
            onDone()
        }
    }
}
#endif
