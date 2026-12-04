/** A display heading from already-public content; this is not a new stored field. */
export function clinicReadingTitle(content: string, fallback = '门诊病历') {
  const firstLine = content.split(/\r?\n/u).map((line) => line.trim()).find(Boolean)
  if (!firstLine) return fallback
  const letters = Array.from(firstLine.replace(/\s+/gu, ' '))
  return letters.length > 32 ? `${letters.slice(0, 32).join('')}…` : letters.join('')
}

/** The first line, when represented verbatim by the heading, need not be repeated. */
export function clinicReadingBody(content: string) {
  const trimmed = content.trim()
  const lines = trimmed.split(/\r?\n/u)
  const first = lines[0]
  return first && first === clinicReadingTitle(first) ? lines.slice(1).join('\n').trimStart() : content
}
