import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
const url=process.env.FRAME_MARKET_DATABASE_URL
if(!url||!['127.0.0.1','localhost','mysql'].includes(new URL(url).hostname)||!/(qa|test)/i.test(new URL(url).pathname))throw Error('ISOLATED_FRAME_DATABASE_REQUIRED')
const db=new PrismaClient({datasourceUrl:url})
test('formal rule seed initializes exact defaults once and never overwrites existing policy',async()=>{
 const table='qa_frame_rule_'+randomUUID().replaceAll('-','')
 const sql=readFileSync('prisma/migrations/20261204040000_initialize_frame_market_rules/migration.sql','utf8').replaceAll('`FrameMarketRule`','`'+table+'`')
 try{
  await db.$executeRawUnsafe('CREATE TABLE `'+table+'` LIKE `FrameMarketRule`')
  await db.$executeRawUnsafe(sql)
  const first=await db.$queryRawUnsafe<Array<{id:string;version:number;enabled:boolean;price30:number;price60:number;revenueBasisPoints:number;monthlyCapUnits:bigint;renewalHours:number}>>('SELECT * FROM `'+table+'`')
  assert.equal(first.length,1);assert.equal(Number(first[0].enabled),1);assert.equal(first[0].price30,74);assert.equal(first[0].price60,127);assert.equal(first[0].revenueBasisPoints,150);assert.equal(first[0].monthlyCapUnits,BigInt(1874000));assert.equal(first[0].renewalHours,72)
  await db.$executeRawUnsafe(sql);assert.deepEqual(await db.$queryRawUnsafe('SELECT * FROM `'+table+'`'),first)
  await db.$executeRawUnsafe('UPDATE `'+table+'` SET enabled=false,price30=85,version=2')
  await db.$executeRawUnsafe(sql)
  const after=await db.$queryRawUnsafe<Array<{enabled:boolean;price30:number;version:number}>>('SELECT enabled,price30,version FROM `'+table+'`')
  assert.equal(after.length,1);assert.equal(Number(after[0].enabled),0);assert.equal(after[0].price30,85);assert.equal(after[0].version,2)
 }finally{await db.$executeRawUnsafe('DROP TABLE IF EXISTS `'+table+'`');await db.$disconnect()}
})
