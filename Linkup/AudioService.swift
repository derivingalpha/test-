import Foundation
import AVFoundation

struct VoiceClip {
    let data: Data
    let duration: Double
}

/// Push-to-talk: record a short AAC clip while the button is held, play clips on tap.
final class AudioService: NSObject, ObservableObject, AVAudioPlayerDelegate {
    static let maxSeconds: TimeInterval = 20

    @Published private(set) var isRecording = false
    @Published private(set) var recordStart: Date?
    @Published private(set) var playingID: UUID?
    @Published private(set) var micDenied = false

    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var wantsRecording = false

    private var recordURL: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("linkup-ptt.m4a")
    }

    private func activateSession() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
        try? s.setActive(true)
    }

    private func requestMic(_ done: @escaping (Bool) -> Void) {
        let finish: (Bool) -> Void = { ok in
            DispatchQueue.main.async {
                self.micDenied = !ok
                done(ok)
            }
        }
        if #available(iOS 17.0, *) {
            AVAudioApplication.requestRecordPermission { ok in finish(ok) }
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission { ok in finish(ok) }
        }
    }

    func startRecording() {
        guard !isRecording else { return }
        wantsRecording = true
        requestMic { [weak self] ok in
            guard let self = self, ok, self.wantsRecording else { return }
            self.stopPlayback()
            self.activateSession()
            let settings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 22050,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 32000,
                AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
            ]
            try? FileManager.default.removeItem(at: self.recordURL)
            guard let r = try? AVAudioRecorder(url: self.recordURL, settings: settings) else { return }
            if r.record(forDuration: AudioService.maxSeconds) {
                self.recorder = r
                self.recordStart = Date()
                self.isRecording = true
            }
        }
    }

    /// Returns the clip if it's long enough to be intentional.
    func stopRecording() -> VoiceClip? {
        wantsRecording = false
        guard isRecording, let r = recorder else { return nil }
        let seconds = min(Date().timeIntervalSince(recordStart ?? Date()), AudioService.maxSeconds)
        r.stop()
        recorder = nil
        isRecording = false
        recordStart = nil
        guard seconds >= 0.5, let data = try? Data(contentsOf: recordURL), !data.isEmpty else { return nil }
        return VoiceClip(data: data, duration: seconds)
    }

    func toggle(_ packet: Packet) {
        if playingID == packet.id {
            stopPlayback()
            return
        }
        guard let data = packet.audio, !isRecording else { return }
        stopPlayback()
        activateSession()
        guard let p = try? AVAudioPlayer(data: data, fileTypeHint: AVFileType.m4a.rawValue) else { return }
        p.delegate = self
        p.volume = 1
        if p.play() {
            player = p
            playingID = packet.id
        }
    }

    func stopPlayback() {
        player?.stop()
        player = nil
        playingID = nil
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        DispatchQueue.main.async {
            self.player = nil
            self.playingID = nil
        }
    }
}
