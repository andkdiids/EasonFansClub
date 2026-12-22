import type { Prisma } from '@prisma/client'
import { hasPasswordInvalidation } from './auth-password-invalidation'
import { isCompleteActiveUser } from './users'
import { webAccountPolicy } from './web-account-web-policy'

const privilegeSelect={role:true,AdminPermission:{where:{enabled:true},take:1,select:{id:true}}} as const
export function isWebAccountPrivileged(account:{role:string;AdminPermission:ReadonlyArray<unknown>}){return account.role!=='USER'||account.AdminPermission.length>0}
export async function mayRenewWebAccountSlot(tx:Prisma.TransactionClient,authentication:{userId:string}){
  const account=await tx.user.findUnique({where:{id:authentication.userId},select:privilegeSelect})
  return Boolean(account&&!isWebAccountPrivileged(account))
}
export async function webAccountCredentialLifetime(tx:Pick<Prisma.TransactionClient,'user'>,userId:string,configured?:{memberSeconds:number;adminSeconds:number}){
  const account=await tx.user.findUnique({where:{id:userId},select:privilegeSelect})
  if(!account)return null
  const policy=configured??webAccountPolicy()
  return isWebAccountPrivileged(account)?policy.adminSeconds:policy.memberSeconds
}

export async function isCurrentWebAccountProof(
  tx: Prisma.TransactionClient,
  authentication: { userId: string; authenticatedAt: Date },
) {
  const time = authentication.authenticatedAt.getTime()
  if (!Number.isFinite(time) || time > Date.now()) return false
  const account = await tx.user.findUnique({
    where: { id: authentication.userId },
    select: { ...privilegeSelect, uid: true, status: true, isDeleted: true, Profile: { select: { userId: true } } },
  })
  if(!account||!isCompleteActiveUser(account))return false
  if(await hasPasswordInvalidation(tx,authentication.userId,time,true))return false
  // Existing administrator role/permission mutations are durably audited.
  // A slot authenticated before a role change cannot silently inherit it.
  const changed=await tx.adminAction.findFirst({where:{targetUserId:authentication.userId,action:'UPDATE_USER_ROLE',createdAt:{gte:authentication.authenticatedAt}},select:{id:true}})
  return !changed
}
