type Summary = { notifications: number; directMessages: number }

const safeCount = (value: number) => Number.isSafeInteger(value) && value > 0 ? value : 0

export function deriveFriendDockUnread(summary: Summary, available: boolean, visibleDirectUnread: number | null) {
  const notifications = available ? safeCount(summary.notifications) : null
  const directMessages = available ? safeCount(summary.directMessages)
    : visibleDirectUnread === null ? null : safeCount(visibleDirectUnread)
  return {
    notifications,
    directMessages,
    combined: notifications === null && directMessages === null ? null
      : (notifications ?? 0) + (directMessages ?? 0),
  }
}
