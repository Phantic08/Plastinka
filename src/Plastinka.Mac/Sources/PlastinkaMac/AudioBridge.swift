import Accelerate
import CoreMedia
import Foundation
import Network
import ScreenCaptureKit

/// Captures system audio on macOS 13+ natively via ScreenCaptureKit (zero virtual drivers required!)
/// and computes 24-band FFT + kick/bass energy matching Plastinka's `S|...` spectrum packet format.
final class MacAudioSpectrumCapture: NSObject, SCStreamOutput, SCStreamDelegate {
    var onSpectrumPacket: ((String) -> Void)?

    private var stream: SCStream?
    private let queue = DispatchQueue(label: "plastinka.audio.fft", qos: .userInteractive)
    private var ringBuffer: [Float] = []
    private let fftSize = 1024
    private var lastEmit: CFAbsoluteTime = 0
    private var prevBass: Float = 0

    func start() {
        Task {
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
                guard let display = content.displays.first else { return }
                let filter = SCContentFilter(display: display, excludingWindows: [])
                let cfg = SCStreamConfiguration()
                cfg.capturesAudio = true
                cfg.excludesCurrentProcessAudio = false
                cfg.sampleRate = 48_000
                cfg.channelCount = 2
                // Minimal 2x2 video capture footprint (macOS 13 requires video enabled to stream audio)
                cfg.width = 2
                cfg.height = 2
                cfg.minimumFrameInterval = CMTime(value: 1, timescale: 2)

                let s = SCStream(filter: filter, configuration: cfg, delegate: self)
                try s.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
                try await s.startCapture()
                self.stream = s
            } catch {
                // Screen Recording permission not granted yet — app still runs cleanly without audio FFT
            }
        }
    }

    func stop() {
        Task {
            try? await stream?.stopCapture()
            stream = nil
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid else { return }
        guard let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) else { return }

        var length = 0
        var dataPtr: UnsafeMutablePointer<Int8>?
        let status = CMBlockBufferGetDataPointer(blockBuffer, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &length, dataPointerOut: &dataPtr)
        guard status == kCMBlockBufferNoErr, let rawPtr = dataPtr, length >= 4 else { return }

        let floatCount = length / MemoryLayout<Float>.size
        let floatPtr = rawPtr.withMemoryRebound(to: Float.self, capacity: floatCount) { $0 }
        let step = 2 // Downmix stereo interleaved / planar safely
        var i = 0
        while i < floatCount {
            ringBuffer.append(floatPtr[i])
            i += step
        }
        if ringBuffer.count > fftSize * 2 {
            ringBuffer.removeFirst(ringBuffer.count - fftSize)
        }

        let now = CFAbsoluteTimeGetCurrent()
        guard now - lastEmit >= 0.04, ringBuffer.count >= fftSize else { return }
        lastEmit = now

        let slice = Array(ringBuffer.suffix(fftSize))
        emitSpectrum(samples: slice)
    }

    private func emitSpectrum(samples: [Float]) {
        let log2n = vDSP_Length(log2(Float(fftSize)))
        guard let fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2)) else { return }
        defer { vDSP_destroy_fftsetup(fftSetup) }

        var window = [Float](repeating: 0, count: fftSize)
        vDSP_hann_window(&window, vDSP_Length(fftSize), Int32(vDSP_HANN_NORM))

        var windowed = [Float](repeating: 0, count: fftSize)
        vDSP_vmul(samples, 1, window, 1, &windowed, 1, vDSP_Length(fftSize))

        var real = [Float](repeating: 0, count: fftSize / 2)
        var imag = [Float](repeating: 0, count: fftSize / 2)
        var mags = [Float](repeating: 0, count: fftSize / 2)

        real.withUnsafeMutableBufferPointer { rBuf in
            imag.withUnsafeMutableBufferPointer { iBuf in
                var split = DSPSplitComplex(realp: rBuf.baseAddress!, imagp: iBuf.baseAddress!)
                windowed.withUnsafeBytes { rawBytes in
                    let complexPtr = rawBytes.bindMemory(to: DSPComplex.self)
                    vDSP_ctoz(complexPtr.baseAddress!, 2, &split, 1, vDSP_Length(fftSize / 2))
                }
                vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
                vDSP_zvmags(&split, 1, &mags, 1, vDSP_Length(fftSize / 2))
            }
        }

        let bandCount = 24
        var bands = [Float](repeating: 0, count: bandCount)
        var peak: Float = 0
        for b in 0..<bandCount {
            let f0 = Int(pow(Float(b) / Float(bandCount), 1.85) * Float(fftSize / 2 - 4)) + 1
            let f1 = max(f0 + 1, Int(pow(Float(b + 1) / Float(bandCount), 1.85) * Float(fftSize / 2 - 2)) + 1)
            var sum: Float = 0
            for k in f0..<min(f1, mags.count) {
                sum += sqrt(mags[k])
            }
            let avg = sum / Float(max(1, f1 - f0))
            let val = min(1.0, log1p(avg * 0.45) / 2.2)
            bands[b] = val
            if val > peak { peak = val }
        }

        let bass = (bands[0] + bands[1] + bands[2]) / 3.0
        let mid = (bands[6] + bands[7] + bands[8] + bands[9]) / 4.0
        let treble = (bands[16] + bands[18] + bands[20] + bands[22]) / 4.0
        let beat = min(1.0, max(0, (bass - prevBass) * 3.2 + (bass > 0.48 ? bass * 0.65 : 0)))
        prevBass = prevBass * 0.72 + bass * 0.28
        let isSilent = peak < 0.015 ? 1 : 0

        let bandsStr = bands.map { String(format: "%.3f", $0) }.joined(separator: ",")
        let packet = String(format: "S|%.3f|%.3f|%.3f|%.3f|%.3f|%d|%@", bass, beat, mid, treble, peak, isSilent, bandsStr)
        onSpectrumPacket?(packet)
    }
}

/// Lightweight localhost HTTP server on 127.0.0.1:47821 matching the Windows bridge protocol
/// so the exact same Chrome/Edge/Brave/Yandex `browser-extension/` streams live playback to macOS!
final class LocalBrowserBridgeServer {
    var onBrowserMediaJson: (([String: Any]) -> Void)?
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "plastinka.bridge.http")

    func start(port: UInt16 = 47821) {
        guard let nwPort = NWEndpoint.Port(rawValue: port) else { return }
        do {
            let params = NWParameters.tcp
            params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: nwPort)
            let l = try NWListener(using: params)
            l.newConnectionHandler = { [weak self] conn in
                self?.handle(connection: conn)
            }
            l.start(queue: queue)
            self.listener = l
        } catch {
            // Port busy
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
    }

    private func handle(connection: NWConnection) {
        connection.start(queue: queue)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, _, _ in
            defer { connection.cancel() }
            guard let data, let req = String(data: data, encoding: .utf8) else { return }
            let firstLine = req.components(separatedBy: "\r\n").first ?? ""

            var bodyJson = "{\"ok\":true,\"port\":47821}"
            if firstLine.contains("POST /api/browser-media") {
                if let sepRange = req.range(of: "\r\n\r\n") {
                    let bodyStr = String(req[sepRange.upperBound...])
                    if let bodyData = bodyStr.data(using: .utf8),
                       let obj = try? JSONSerialization.jsonObject(with: bodyData) as? [String: Any] {
                        self?.onBrowserMediaJson?(obj)
                    }
                }
                bodyJson = "{\"ok\":true}"
            }

            let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: \(bodyJson.utf8.count)\r\nConnection: close\r\n\r\n\(bodyJson)"
            connection.send(content: resp.data(using: .utf8), completion: .contentProcessed { _ in })
        }
    }
}
