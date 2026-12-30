import Foundation
import ActivityKit

@objc(LiveActivityModule)
class LiveActivityModule: NSObject {

    private var currentActivityId: String?
    private let appGroupID = "group.com.sanga.dotori"

    @objc
    func startActivity(_ params: NSDictionary) {
        guard #available(iOS 16.2, *) else { return }

        endCurrentActivity()

        let bookTitle = params["bookTitle"] as? String ?? "독서 중"
        let timerStartTimestamp = params["timerStartTimestamp"] as? Double ?? Date().timeIntervalSince1970
        let elapsedSeconds = params["elapsedSeconds"] as? Int ?? 0
        let coverImageUrl = params["coverImageUrl"] as? String ?? ""

        let attributes = TimerActivityAttributes(bookTitle: bookTitle)
        let contentState = TimerActivityAttributes.ContentState(
            isPlaying: true,
            elapsedSeconds: elapsedSeconds,
            timerStartTimestamp: timerStartTimestamp,
            bookCoverFilename: ""
        )

        do {
            let activity = try Activity<TimerActivityAttributes>.request(
                attributes: attributes,
                contentState: contentState,
                pushType: nil
            )
            currentActivityId = activity.id

            if !coverImageUrl.isEmpty {
                downloadCoverAndUpdate(urlString: coverImageUrl, activity: activity,
                                       isPlaying: true, elapsedSeconds: elapsedSeconds,
                                       timerStartTimestamp: timerStartTimestamp)
            }
        } catch {
            NSLog("[LiveActivity] startActivity 실패: %@", error.localizedDescription)
        }
    }

    @objc
    func updateActivity(_ params: NSDictionary) {
        guard #available(iOS 16.2, *) else { return }
        guard let activity = findCurrentActivity() else { return }

        let isPlaying = params["isPlaying"] as? Bool ?? false
        let elapsedSeconds = params["elapsedSeconds"] as? Int ?? 0
        let timerStartTimestamp = params["timerStartTimestamp"] as? Double ?? Date().timeIntervalSince1970

        let newState = TimerActivityAttributes.ContentState(
            isPlaying: isPlaying,
            elapsedSeconds: elapsedSeconds,
            timerStartTimestamp: timerStartTimestamp,
            bookCoverFilename: activity.contentState.bookCoverFilename
        )

        Task {
            await activity.update(using: newState)
        }
    }

    @objc
    func endActivity() {
        guard #available(iOS 16.2, *) else { return }
        endCurrentActivity()
    }

    @available(iOS 16.2, *)
    private func downloadCoverAndUpdate(urlString: String, activity: Activity<TimerActivityAttributes>,
                                        isPlaying: Bool, elapsedSeconds: Int, timerStartTimestamp: Double) {
        guard let url = URL(string: urlString),
              let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupID)
        else { return }

        URLSession.shared.dataTask(with: url) { data, _, _ in
            guard let data = data else { return }
            let fileURL = containerURL.appendingPathComponent("bookCover.jpg")
            guard (try? data.write(to: fileURL)) != nil else { return }

            Task {
                let newState = TimerActivityAttributes.ContentState(
                    isPlaying: isPlaying,
                    elapsedSeconds: elapsedSeconds,
                    timerStartTimestamp: timerStartTimestamp,
                    bookCoverFilename: "bookCover.jpg"
                )
                await activity.update(using: newState)
            }
        }.resume()
    }

    @available(iOS 16.2, *)
    private func findCurrentActivity() -> Activity<TimerActivityAttributes>? {
        guard let id = currentActivityId else { return nil }
        return Activity<TimerActivityAttributes>.activities.first { $0.id == id }
    }

    @available(iOS 16.2, *)
    private func endCurrentActivity() {
        for activity in Activity<TimerActivityAttributes>.activities {
            Task { await activity.end(dismissalPolicy: .immediate) }
        }
        currentActivityId = nil
    }

    @objc
    static func requiresMainQueueSetup() -> Bool { return false }
}
