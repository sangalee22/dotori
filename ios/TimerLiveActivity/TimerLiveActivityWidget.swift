import ActivityKit
import WidgetKit
import SwiftUI

private let appGroupID = "group.com.sanga.dotori"

// MARK: - 헬퍼

@available(iOS 16.2, *)
private func formattedElapsed(_ seconds: Int) -> String {
    let h = seconds / 3600
    let m = (seconds % 3600) / 60
    let s = seconds % 60
    if h > 0 {
        return String(format: "%d:%02d:%02d", h, m, s)
    }
    return String(format: "%02d:%02d", m, s)
}

@available(iOS 16.2, *)
private func loadCoverImage(_ filename: String) -> UIImage? {
    guard !filename.isEmpty,
          let containerURL = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupID)
    else { return nil }
    return UIImage(contentsOfFile: containerURL.appendingPathComponent(filename).path)
}

// MARK: - 잠금화면 뷰

@available(iOS 16.2, *)
struct TimerLockScreenView: View {
    let context: ActivityViewContext<TimerActivityAttributes>

    private var timerStartDate: Date {
        Date(timeIntervalSince1970: context.state.timerStartTimestamp)
    }

    var body: some View {
        HStack(spacing: 12) {
            // 책 커버
            if let img = loadCoverImage(context.state.bookCoverFilename) {
                Image(uiImage: img)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
                    .frame(width: 48, height: 64)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
            } else {
                RoundedRectangle(cornerRadius: 6)
                    .fill(Color.white.opacity(0.15))
                    .frame(width: 48, height: 64)
                    .overlay(
                        Image(systemName: "book.closed.fill")
                            .font(.system(size: 20))
                            .foregroundColor(.white)
                    )
            }

            // 제목 + 타이머
            VStack(alignment: .leading, spacing: 4) {
                Text(context.attributes.bookTitle)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundColor(.white.opacity(0.7))
                    .lineLimit(1)

                if context.state.isPlaying {
                    Text(timerInterval: timerStartDate...Date.distantFuture, countsDown: false)
                        .monospacedDigit()
                        .font(.system(size: 26, weight: .bold, design: .rounded))
                        .foregroundColor(.white)
                } else {
                    Text(formattedElapsed(context.state.elapsedSeconds))
                        .monospacedDigit()
                        .font(.system(size: 26, weight: .bold, design: .rounded))
                        .foregroundColor(.white)
                }
            }

            Spacer()

            // 정지 버튼
            Link(destination: URL(string: "com.sanga.dotori://timer/toggle")!) {
                Image(systemName: context.state.isPlaying ? "pause.circle.fill" : "play.circle.fill")
                    .font(.system(size: 40))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(Color.white, Color(red: 0.400, green: 0.247, blue: 0.753))
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
    }
}

// MARK: - 위젯 정의

@available(iOS 16.2, *)
struct TimerLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TimerActivityAttributes.self) { context in
            TimerLockScreenView(context: context)
                .activityBackgroundTint(Color.black)
                .activitySystemActionForegroundColor(Color.white)

        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Group {
                        if let img = loadCoverImage(context.state.bookCoverFilename) {
                            Image(uiImage: img)
                                .resizable()
                                .aspectRatio(contentMode: .fill)
                                .frame(width: 36, height: 48)
                                .clipShape(RoundedRectangle(cornerRadius: 5))
                        } else {
                            Image("DotoriIcon")
                                .resizable()
                                .renderingMode(.template)
                                .scaledToFit()
                                .foregroundColor(.white)
                                .frame(width: 20, height: 20)
                        }
                    }
                    .padding(.leading, 4)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
                DynamicIslandExpandedRegion(.center) {
                    let timerStartDate = Date(timeIntervalSince1970: context.state.timerStartTimestamp)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.attributes.bookTitle)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundColor(.secondary)
                            .lineLimit(1)
                        if context.state.isPlaying {
                            Text(timerInterval: timerStartDate...Date.distantFuture, countsDown: false)
                                .monospacedDigit()
                                .font(.system(size: 24, weight: .bold, design: .rounded))
                                .foregroundColor(.primary)
                        } else {
                            Text(formattedElapsed(context.state.elapsedSeconds))
                                .monospacedDigit()
                                .font(.system(size: 24, weight: .bold, design: .rounded))
                                .foregroundColor(.primary)
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 12) {
                        Link(destination: URL(string: "com.sanga.dotori://timer/toggle")!) {
                            Text(context.state.isPlaying ? "일시정지" : "재개")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundColor(.black)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                                .background(Color.white)
                                .clipShape(Capsule())
                        }
                        Link(destination: URL(string: "com.sanga.dotori://timer/complete")!) {
                            Text("완독")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundColor(.white)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                                .background(Color(red: 0.400, green: 0.247, blue: 0.753))
                                .clipShape(Capsule())
                        }
                    }
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                Image("DotoriIcon")
                    .resizable()
                    .renderingMode(.original)
                    .scaledToFit()
                    .frame(width: 22, height: 22)
            } compactTrailing: {
                let timerStartDate = Date(timeIntervalSince1970: context.state.timerStartTimestamp)
                let primary400 = Color(red: 0.616, green: 0.478, blue: 0.925)
                if context.state.isPlaying {
                    Text(timerInterval: timerStartDate...Date.distantFuture, countsDown: false)
                        .monospacedDigit()
                        .font(.system(size: 9, weight: .semibold, design: .rounded))
                        .foregroundColor(primary400)
                        .frame(maxWidth: 52)
                } else {
                    Text(formattedElapsed(context.state.elapsedSeconds))
                        .monospacedDigit()
                        .font(.system(size: 9, weight: .semibold, design: .rounded))
                        .foregroundColor(primary400)
                        .frame(maxWidth: 52)
                }
            } minimal: {
                Image("DotoriIcon")
                    .resizable()
                    .renderingMode(.original)
                    .scaledToFit()
                    .frame(width: 14, height: 14)
            }
        }
    }
}
