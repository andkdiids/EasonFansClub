/**
 * 顺大师个人偏好：按账号隔离保存在 localStorage。
 *
 * 目前只有「不使用道具」一项。它只决定普通顺取是否自动弹出道具选择窗，
 * 不参与任何结算逻辑；读写失败（隐私模式、存储被禁用、配额已满）时安全
 * 降级为当前页面内存状态，绝不让顺大师因此不可用。
 */
export function skipItemPreferenceKey(userId: string) {
  return `shun-skip-items:${userId}`
}

type Readable = Pick<Storage, 'getItem'>
type Writable = Pick<Storage, 'setItem'>

function defaultStorage(): Storage | null {
  try {
    // Safari 隐私模式下访问 localStorage 本身就可能抛错。
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function readSkipItemPreference(userId: string | null | undefined, override?: Readable | null): boolean {
  if (!userId) return false
  const target = override === undefined ? defaultStorage() : override
  if (!target) return false
  try {
    return target.getItem(skipItemPreferenceKey(userId)) === '1'
  } catch {
    return false
  }
}

export function writeSkipItemPreference(userId: string | null | undefined, value: boolean, override?: Writable | null) {
  if (!userId) return
  const target = override === undefined ? defaultStorage() : override
  if (!target) return
  try {
    target.setItem(skipItemPreferenceKey(userId), value ? '1' : '0')
  } catch {
    // 存储不可用：本次会话仍按内存状态执行。
  }
}
