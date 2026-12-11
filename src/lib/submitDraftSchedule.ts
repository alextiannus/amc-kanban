import { mediaValidationErrorMessage } from './mediaValidationClient'

export type DraftScheduleResult =
  | { mode: 'scheduled' | 'queued' | 'approval_required' | 'published' }
  | { mode: 'draft' | 'failed' | 'unknown'; error?: string }

export async function submitDraftSchedule(path: string, request: typeof fetch = fetch): Promise<DraftScheduleResult> {
  try {
    const response = await request(`${path}/submit`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initialSchedule: true }),
    })
    const data = await response.json().catch(() => null)
    if (data?.code === 'POSTFAST_RESULT_CONFIRMATION_REQUIRED' || data?.code === 'POSTFAST_RESULT_UNKNOWN' || response.status >= 500 || response.status === 408) {
      return { mode: 'unknown' }
    }
    if (!response.ok) return { mode: 'failed', error: mediaValidationErrorMessage(data, '提交排期失败') }
    if (data?.ok !== true) return { mode: 'unknown' }
    const postId = data.draft?.platformPostId || data.postId
    if (data.mode === 'scheduled' && typeof postId === 'string' && postId.trim()) return { mode: 'scheduled' }
    if (data.mode === 'queued' && data.jobId) return { mode: 'queued' }
    if (data.mode === 'approval_required' || data.mode === 'published' || data.mode === 'draft') return { mode: data.mode }
    return { mode: 'unknown' }
  } catch {
    return { mode: 'unknown' }
  }
}
