import ActivityKit
import Foundation

@available(iOS 16.1, *)
struct TimerActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var isPlaying: Bool
        var elapsedSeconds: Int
        var timerStartTimestamp: Double
        var bookCoverFilename: String
    }

    var bookTitle: String
}
