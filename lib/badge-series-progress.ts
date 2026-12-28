import type { BadgeSeriesProgressView } from '@/lib/badge-types'
import { getMuseumSeriesProgress } from '@/lib/badge-museum'

type SeriesTarget = { id: string; seriesId: string | null; isEnabled: boolean; isActive: boolean; countsTowardSeriesCompletion: boolean; visibility: string }

/** Use the same authoritative required/visible split as the exhibition hall.
 * Legacy clients require a number, so cap the visible-complete display at 99
 * when the actual completion is undisclosed. The separate displayPercentage
 * is null: 99 is a compatibility hint, never a measured secret denominator.
 */
export function getCollectionSeriesProgress(
  badges: readonly SeriesTarget[],
  seriesId: string,
  ownedIds: ReadonlySet<string>,
  completionRewardBadgeId?: string | null,
): BadgeSeriesProgressView | null {
  const progress = getMuseumSeriesProgress(badges, seriesId, ownedIds, completionRewardBadgeId)
  if (!progress) return null
  return {
    ...progress,
    percentage: progress.percentage ?? 99,
    displayPercentage: progress.percentage,
    completionState: progress.completed ? 'COMPLETE' : progress.percentage === null ? 'INCOMPLETE_UNDISCLOSED' : 'INCOMPLETE',
  }
}

/** A visitor sees an existing visible-ownership subset, not the owner's
 * full collection or hidden requirements. Never infer completion from it. */
export function getVisitorSeriesProgress(visibleCollected: number): BadgeSeriesProgressView {
  return { collected: visibleCollected, total: visibleCollected, percentage: 0, completed: false, displayPercentage: null, completionState: 'VISITOR_VISIBLE_ONLY' }
}

export function getNoTargetsSeriesProgress(): BadgeSeriesProgressView {
  return { collected: 0, total: 0, percentage: 0, completed: false, displayPercentage: null, completionState: 'NO_TARGETS' }
}

/** Shared Web presentation; older cached data can omit the additive fields. */
export function getSeriesProgressUi(progress: BadgeSeriesProgressView) {
  if (progress.completionState === 'VISITOR_VISIBLE_ONLY') return { summary: `已公开 ${progress.collected} 枚`, status: '仅展示可见收藏', percentage: null }
  if (progress.completionState === 'NO_TARGETS') return { summary: '暂无收藏目标', status: '', percentage: null }
  if (progress.completionState === 'INCOMPLETE_UNDISCLOSED' || progress.displayPercentage === null || (!progress.completed && progress.percentage >= 100)) {
    return { summary: `已获得 ${progress.collected} 枚`, status: '尚未集齐', percentage: null }
  }
  const percentage = Math.max(0, Math.min(100, progress.displayPercentage ?? progress.percentage))
  return { summary: `${progress.collected} / ${progress.total}`, status: progress.completed ? '已完成' : `${percentage}%`, percentage }
}
