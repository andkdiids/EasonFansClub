import type { PrismaClient, Prisma } from '@prisma/client'
/** Real fixture writes for V3: mutual authority plus both compatibility projections; no notifications. */
export function createV3Friendship(db: PrismaClient, args: {data:{userAId:string;userBId:string}}) {
 const {userAId:a,userBId:b}=args.data
 return db.$transaction(async tx=>{
  for(const [followerId,followedId] of [[a,b],[b,a]]) {
   await tx.friendFollow.upsert({where:{followerId_followedId:{followerId,followedId}},update:{},create:{followerId,followedId}})
   await tx.follow.upsert({where:{followerId_followingId:{followerId,followingId:followedId}},update:{},create:{followerId,followingId:followedId}})
  }
  const [userAId,userBId]=[a,b].sort()
  return tx.friendship.upsert({where:{userAId_userBId:{userAId,userBId}},update:{},create:{userAId,userBId}})
 })
}
export async function createManyV3Friendships(db:PrismaClient,args:{data:Array<{userAId:string;userBId:string}>}) {
 for(const data of args.data)await createV3Friendship(db,{data})
 return {count:args.data.length}
}
export function deleteV3Friendship(db:PrismaClient,args:{where:Prisma.FriendshipWhereUniqueInput}) {
 return db.$transaction(async tx=>{
  const row=await tx.friendship.findUniqueOrThrow({where:args.where})
  await tx.friendFollow.deleteMany({where:{followerId:row.userAId,followedId:row.userBId}})
  await tx.follow.deleteMany({where:{followerId:row.userAId,followingId:row.userBId}})
  return tx.friendship.delete({where:{id:row.id}})
 })
}
