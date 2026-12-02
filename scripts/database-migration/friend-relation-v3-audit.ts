/** Consistent read-only audit; current compatibility tables never create authority. */
import { readFileSync, writeFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { planRelationPair } from '../../lib/relation-reconciliation'
const args = process.argv.slice(2)
const option = (name: string) => args[args.indexOf(name) + 1]
const db = new PrismaClient({ datasources: { db: { url: process.env.FRIEND_V3_DATABASE_URL || process.env.DATABASE_URL } } })
async function main() {
 const report = await db.$transaction(async tx => {
  const [ff, follows, friendships, blocks, users] = await Promise.all([
   tx.friendFollow.findMany(), tx.follow.findMany(), tx.friendship.findMany(), tx.block.findMany(),
   tx.user.findMany({ select: { id: true, status: true, isDeleted: true, Profile: { select: { userId: true } } } }),
  ])
  const edge = (a: string,b: string) => `${a}>${b}`
  const pair = (a: string,b: string) => [a,b].sort().join('>')
  const authority = new Set(ff.map(r=>edge(r.followerId,r.followedId)))
  const compat = new Set(follows.map(r=>edge(r.followerId,r.followingId)))
  const projected = new Set(friendships.map(r=>pair(r.userAId,r.userBId)))
  const blocked = new Set(blocks.map(r=>pair(r.blockerId,r.blockedId)))
  const valid = new Set(users.filter(u=>u.status==='ACTIVE'&&!u.isDeleted&&u.Profile).map(u=>u.id))
  const mutual = new Set(ff.filter(r=>authority.has(edge(r.followedId,r.followerId))&&!blocked.has(pair(r.followerId,r.followedId))&&valid.has(r.followerId)&&valid.has(r.followedId)).map(r=>pair(r.followerId,r.followedId)))
  const differences = {
   missingFollow: [...authority].filter(k=>!compat.has(k)), staleFollow: [...compat].filter(k=>!authority.has(k)),
   missingFriendship: [...mutual].filter(k=>!projected.has(k)), staleFriendship: [...projected].filter(k=>!mutual.has(k)),
  }
  const ffEdges=ff.map(r=>[r.followerId,r.followedId]), fEdges=follows.map(r=>[r.followerId,r.followingId]), fsEdges=friendships.map(r=>[r.userAId,r.userBId])
  const self=(rows:string[][])=>rows.filter(([a,b])=>a===b).length
  const invalid=(rows:string[][])=>rows.filter(([a,b])=>!valid.has(a)||!valid.has(b)).length
  const conflict=(rows:string[][])=>rows.filter(([a,b])=>blocked.has(pair(a,b))).length
  let historicalMissing: string[] | null = null
  if(args.includes('--historical-pairs')) {
   const historical=JSON.parse(readFileSync(option('--historical-pairs'),'utf8')) as Array<{a:string;b:string}>
   historicalMissing=historical.filter(r=>!mutual.has(pair(r.a,r.b))).map(r=>pair(r.a,r.b))
  }
  const checks = {
   missingFollow: differences.missingFollow.length, staleFollow: differences.staleFollow.length,
   missingFriendship: differences.missingFriendship.length, staleFriendship: differences.staleFriendship.length,
   duplicateFriendFollow: ff.length-authority.size, duplicateFollow: follows.length-compat.size,
   duplicateFriendship: friendships.length-projected.size,
   selfFriendFollow:self(ffEdges),selfFollow:self(fEdges),selfFriendship:self(fsEdges),
   invalidFriendFollow:invalid(ffEdges),invalidFollow:invalid(fEdges),invalidFriendship:invalid(fsEdges),
   blockedFriendFollow:conflict(ffEdges),blockedFollow:conflict(fEdges),blockedFriendship:conflict(fsEdges),
   historicalRetention: historicalMissing===null ? 'NOT_RUN_NO_SNAPSHOT' : historicalMissing.length,
  }
  const pairs=new Set(Object.values(differences).flat().map(k=>pair(...k.split('>') as [string,string])))
  const plan=[]
  for(const k of pairs){ const [a,b]=k.split('>'); plan.push(await planRelationPair(tx,a,b)) }
  return { at:new Date(),readOnly:true,counts:{FriendFollow:ff.length,Follow:follows.length,Friendship:friendships.length,mutualPairs:mutual.size},differences,checks,historicalMissing,plan }
 },{isolationLevel:'RepeatableRead',timeout:60000})
 if(args.includes('--out'))writeFileSync(option('--out'),JSON.stringify(report,null,2)+'\n')
 if(args.includes('--plan-out'))writeFileSync(option('--plan-out'),JSON.stringify(report.plan,null,2)+'\n')
 console.log(JSON.stringify(report,null,2))
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.$disconnect())
