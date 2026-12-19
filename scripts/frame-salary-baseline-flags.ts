const SALARY_FLAG = 'FRAME_CREATOR_WEEKLY_SALARY_V2'

export function frameSalaryWorkerFlagIsUnambiguouslyOff(text: string, inherited: string | undefined) {
  if (inherited !== undefined && inherited !== '0') return false
  let declarations = 0
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim()
    if (value.startsWith('#') || !value.includes(SALARY_FLAG)) continue
    if (!/^(?:export[ \t]+)?FRAME_CREATOR_WEEKLY_SALARY_V2[ \t]*=[ \t]*0(?:[ \t]+#.*)?$/.test(value)) return false
    if (++declarations > 1) return false
  }
  return true
}
