const part = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const displayPattern = new RegExp('^badge-gif/ready/(' + part + ')/(' + part + ')/display\\.gif$')

export function badgeGifPublicDisplayKey(key: string, assetId?: string) {
  const match = displayPattern.exec(key)
  if (!match || (assetId && match[1] !== assetId)) return null
  return 'badges/motion/' + match[1] + '/' + match[2] + '/display.gif'
}
