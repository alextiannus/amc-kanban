export const POSTFAST_MIN_SCHEDULE_LEAD_MS = 60_000

export function hasPostfastScheduleLeadTime(scheduledAt: Date | null) {
  return scheduledAt !== null && scheduledAt.getTime() > Date.now() + POSTFAST_MIN_SCHEDULE_LEAD_MS
}

export const INITIAL_SCHEDULE_STATUSES = ['draft', 'failed', 'rejected']

export function initialScheduleDraftWhere(updatedAt: Date) {
  return { status: { in: INITIAL_SCHEDULE_STATUSES }, platformPostId: null, publishedAt: null, updatedAt }
}
