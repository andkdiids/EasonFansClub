type ReplyErrorBody = {
  message?: unknown
  code?:unknown
  errors?: { content?: unknown }
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null
}

/** Convert a reply API failure into a safe, actionable client message. */
export function getReplyErrorMessage(status: number, body: unknown) {
  if (status === 401) return '登录状态已失效，请重新登录'

  const candidate = body && typeof body === 'object' ? body as ReplyErrorBody : {}
  const message = text(candidate.message) || text(candidate.errors?.content)
  if (message) return message
  const voiceMessages:Record<string,string>={VOICE_COMMENT_NOT_PERMITTED:'目前沒有語音發布權限，請查看權限狀態。',VOICE_COMMENT_DURATION_LIMIT:'錄音超過目前可用時長，請重新錄製。',VOICE_RESOURCE_NOT_READY:'語音仍在處理，請稍後重試。',VOICE_ATTACHMENT_CONFLICT:'語音草稿已變更，請重新錄製。',VOICE_COMMENT_VARIANT_DISABLED:'目前不支持這種語音評論組合。',VOICE_TOPIC_SUBMISSION_UNSUPPORTED:'活動投稿暫不支持語音。'}
  if(typeof candidate.code==='string'&&voiceMessages[candidate.code])return voiceMessages[candidate.code]

  if (status === 404) return '该帖子已不存在，请刷新后重试'
  if (status === 409) return '该评论已不存在或正在处理中，请刷新后重试'
  if (status === 429) return '操作太频繁，请稍后再试'
  if (status >= 500) return '回复失败，请稍后重试'
  return '回复提交失败，请重试'
}
