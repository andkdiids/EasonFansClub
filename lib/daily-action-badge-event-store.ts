import type {Prisma} from '@prisma/client'

type EventInput={kind:'CHECKIN'|'PRESCRIPTION'|'CHECKIN_DERIVED';sourceId:string;userId:string;dateKey:string}
/** Called only inside the transaction that creates the new source. No
 * historical scan or post-commit enqueue gap. */
export function enqueueDailyActionBadgeEvent(tx:Prisma.TransactionClient,input:EventInput){
  return tx.dailyActionBadgeEvent.create({data:input,select:{id:true}})
}
