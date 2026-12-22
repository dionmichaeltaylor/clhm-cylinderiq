import AppKit
import SwiftUI

/// Draws moments of the opening screen to pictures, so a change to it can be looked at without a device.
@main struct BootFrames {
    @MainActor static func main() throws {
        let out = URL(fileURLWithPath: CommandLine.arguments[2])
        try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        guard let picture = NSImage(contentsOfFile: CommandLine.arguments[1]) else { print("FAIL: no logo"); exit(1) }
        for (name, width, height) in [("phone", 390.0, 844.0), ("ipad", 1180.0, 820.0)] {
            for time in [0.0, 0.45, 0.8, 1.2, 1.37, 1.45, 1.6, 2.3] {
                let renderer = ImageRenderer(content: WeldFrame(time: time, logo: Image(nsImage: picture)).frame(width: width, height: height))
                guard let image = renderer.cgImage, let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { print("FAIL: \(name) \(time)"); exit(1) }
                try png.write(to: out.appendingPathComponent("\(name)-\(time).png"))
            }
        }
        print("PASS: opening screen draws.")
    }
}
