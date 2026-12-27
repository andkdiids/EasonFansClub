import { Prisma } from '@prisma/client'
import { activitySelect, serializeActivityRow, type ActivityRow } from '@/lib/activity-data'
import { activityTypeValues, type ActivityTypeValue, type ActivityView } from '@/lib/activity'
import { visibleMemoirActivities } from '@/lib/annual-memoir-entry'
import { getActivityRegistrationState } from '@/lib/activity-registration-shared'
import { prisma } from '@/lib/prisma'
import { visibleSuggestionActivities } from '@/lib/topic-suggestion-visibility'

export type ActivityDiscoveryStatus = 'ALL' | 'ONGOING' | 'UPCOMING' | 'ENDED' | 'DRAFT' | 'CANCELLED'
export type ActivityDiscoveryPage = { activities: ActivityView[]; page: number; pageSize: number; total: number; pageCount: number }
export const ACTIVITY_DISCOVERY_PAGE_SIZE = 24
const emptyOr = (value: Prisma.ActivityWhereInput, empty: Prisma.ActivityWhereInput): Prisma.ActivityWhereInput => ({ OR: [value, empty] })

export function activityDiscoveryGroups(status: ActivityDiscoveryStatus, now: Date) {
  const started = emptyOr({ startsAt: { lte: now } }, { startsAt: null })
  const current = emptyOr({ endsAt: { gte: now } }, { endsAt: null })
  const groups = [
    { state: 'ONGOING', where: { AND: [started, current] } },
    { state: 'UPCOMING', where: { startsAt: { gt: now } } },
    { state: 'ENDED', where: { AND: [started, { endsAt: { lt: now } }] } },
  ] as const
  return groups.filter(group => status === 'ALL' || group.state === status || (status === 'ONGOING' && group.state === 'UPCOMING'))
}

type LiveRankRow = Pick<ActivityRow, 'id' | 'isPinned' | 'isFeatured' | 'endsAt' | 'createdAt' | 'sortOrder' | 'status' | 'type' | 'registrationStartAt' | 'registrationEndAt' | 'signupLimit' | '_count'>
const liveSelect = {
  id: true, isPinned: true, isFeatured: true, endsAt: true, createdAt: true, sortOrder: true,
  status: true, type: true, registrationStartAt: true, registrationEndAt: true, signupLimit: true, _count: activitySelect._count,
} satisfies Prisma.ActivitySelect
export function orderLiveActivities(rows: readonly LiveRankRow[], now: Date) {
  const ranked = rows.map(row => ({
    ...row, open: row.type !== 'TOPIC_ACTIVITY' && getActivityRegistrationState(row, row._count.ActivityRegistration, now).canRegister,
  }))
  return ranked.sort((a,b) =>
    Number(b.isPinned)-Number(a.isPinned) || Number(b.isFeatured)-Number(a.isFeatured) ||
    Number(b.open)-Number(a.open) ||
    (a.endsAt?.getTime() ?? Number.MAX_SAFE_INTEGER) - (b.endsAt?.getTime() ?? Number.MAX_SAFE_INTEGER) ||
    a.sortOrder-b.sortOrder || b.createdAt.getTime()-a.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function discoveryWindow(sizes: readonly number[], offset: number, limit: number) {
  let position=0
  return sizes.map(count => {
    const skip = Math.min(count, Math.max(0, offset-position))
    const take = Math.max(0, Math.min(count-skip, offset+limit-Math.max(position,offset)))
    position+=count
    return { skip, take }
  })
}

export function publicActivityDiscoveryWhere(input: { type?: string; query?: string }, now: Date): Prisma.ActivityWhereInput {
  const query = input.query?.trim().slice(0,160).replace(/[\\%_]/g, value => '\\'+value)
  const type = input.type as ActivityTypeValue | undefined
  return {
    status:'PUBLISHED',
    AND: [
      visibleMemoirActivities(now,true),
      visibleSuggestionActivities(),
      ...(type && activityTypeValues.includes(type) ? [{type}] : []),
      ...(query ? [{OR:[{title:{contains:query}},{subtitle:{contains:query}},{description:{contains:query}},{locationName:{contains:query}},{organizer:{contains:query}}]}] : []),
    ],
  }
}

const suggestionDiscoverySelect={...activitySelect,TopicSuggestionProgram:{select:{enabled:true}}} as const satisfies Prisma.ActivitySelect
type DiscoveryRow=Prisma.ActivityGetPayload<{select:typeof suggestionDiscoverySelect}>

export async function readActivityDiscovery(input: { status: ActivityDiscoveryStatus; type?: string; query?: string; page?: number; pageSize?: number }, now = new Date(), db = prisma): Promise<ActivityDiscoveryPage> {
  const page = Math.min(1_000_000, Math.max(1, Math.trunc(Number(input.page)||1)))
  const pageSize = Math.min(50, Math.max(1, Math.trunc(Number(input.pageSize)||ACTIVITY_DISCOVERY_PAGE_SIZE)))
  const groups = activityDiscoveryGroups(input.status,now)
  if (!groups.length) return { activities: [], page, pageSize, total: 0, pageCount: 1 }
  const base = publicActivityDiscoveryWhere(input,now)
  return db.$transaction(async tx => {
    const predicates = groups.map(group => ({AND:[base,group.where]} as Prisma.ActivityWhereInput))
    const sizes = await Promise.all(predicates.map(where => tx.activity.count({where})))
    const windows = discoveryWindow(sizes,(page-1)*pageSize,pageSize)
    const rows = await Promise.all(groups.map(async (group,index): Promise<DiscoveryRow[]> => {
      const where = predicates[index]
      const {skip,take} = windows[index]
      if (!take) return []
      if(group.state==='ONGOING'){
        // Only small scalar metadata for live events; never load full records for pre-page ranking.
        const rank = await tx.activity.findMany({where,select:liveSelect})
        const ids=orderLiveActivities(rank,now).slice(skip,skip+take).map(row=>row.id)
        const items = await tx.activity.findMany({where:{id:{in:ids}}, select:suggestionDiscoverySelect})
        const byId = new Map(items.map(item=>[item.id,item]))
        return ids.flatMap(id=>byId.has(id)?[byId.get(id)!]:[])
      }
      return tx.activity.findMany({
        where,skip,take,select:suggestionDiscoverySelect,
        orderBy:[{isPinned:'desc'},{isFeatured:'desc'},group.state==='UPCOMING'?{startsAt:'asc'}:{endsAt:'desc'},{sortOrder:'asc'},{createdAt:'desc'},{id:'asc'}],
      })
    }))
    const total=sizes.reduce((sum,value)=>sum+value,0)
    return { activities:rows.flat().map(row=>({...serializeActivityRow(row,now),...(row.TopicSuggestionProgram?{suggestionMode:true,suggestionAccepting:row.TopicSuggestionProgram.enabled}:{})})), page, pageSize, total, pageCount:Math.max(1,Math.ceil(total/pageSize)) }
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead})
}
