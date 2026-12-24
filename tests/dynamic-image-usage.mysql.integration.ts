import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { defaultDynamicImageConfig } from '../lib/dynamic-image-config'
import { getDynamicImageConfig, saveDynamicImageConfig } from '../lib/dynamic-image-config-server'
import { reserveDynamicQuota, DynamicQuotaError } from '../lib/dynamic-image-quota'
const url=process.env.ECFC_DYNAMIC_IMAGE_MYSQL_TEST_URL
const enabled=process.env.ECFC_DYNAMIC_IMAGE_MYSQL_QA==='1'
test('isolated MySQL SiteSetting CAS policy and concurrent quota reservation are durable', {skip:!enabled,timeout:60000},async()=>{
  if(!url)throw Error('missing isolated database URL')
  const target=new URL(url)
  if(target.protocol!=='mysql:'||!['127.0.0.1','localhost'].includes(target.hostname)||target.pathname!=='/ecfc_dynamic_image_test')throw Error('refusing non-isolated database')
  const db=new PrismaClient({datasources:{db:{url}}})
  try{
    await db.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS SiteSetting (id VARCHAR(191) NOT NULL PRIMARY KEY, \`key\` VARCHAR(191) NOT NULL UNIQUE, value TEXT NOT NULL, valueType ENUM('TEXT','IMAGE','JSON','BOOLEAN','NUMBER') NOT NULL DEFAULT 'TEXT', \`group\` VARCHAR(191) NOT NULL DEFAULT 'general', label VARCHAR(191) NULL, updatedAt DATETIME(3) NOT NULL, createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX SiteSetting_group_idx(\`group\`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
    const initial=await getDynamicImageConfig(db);assert.equal(initial.revision,null)
    const defaults=defaultDynamicImageConfig()
    const config={...defaults,policy:{...defaults.policy,ordinaryUploadsEnabled:true}}
    assert.equal(await saveDynamicImageConfig(db,config,null),true)
    const saved=await getDynamicImageConfig(db);assert.equal(saved.config.policy.ordinaryUploadsEnabled,true)
    const revision=saved.revision!;assert.equal(await saveDynamicImageConfig(db,defaults,revision),true)
    assert.equal(await saveDynamicImageConfig(db,config,revision),false)
    const limits={...defaults.limits.avatar,dailyCount:2,maxConcurrent:1,maxBytes:100,dailyBytes:160,storageBytes:220,perMinute:60}
    const now=()=>Date.parse('2026-12-23T15:59:59Z') // Beijing day boundary
    const raced=await Promise.allSettled(Array.from({length:12},()=>reserveDynamicQuota('mysql-fixture-user','avatar',80,limits,db,now)))
    const winners=raced.filter(x=>x.status==='fulfilled');assert.equal(winners.length,1)
    for(const r of raced)if(r.status==='rejected')assert.ok(r.reason instanceof DynamicQuotaError)
    if(winners[0].status==='fulfilled')await winners[0].value.release()
    const next=await reserveDynamicQuota('mysql-fixture-user','avatar',80,limits,db,now);await next.release()
    await assert.rejects(()=>reserveDynamicQuota('mysql-fixture-user','avatar',1,limits,db,now),{code:'DYNAMIC_DAILY_COUNT'})
    const afterMidnight=()=>Date.parse('2026-12-23T16:01:00Z')
    await assert.rejects(()=>reserveDynamicQuota('mysql-fixture-user','avatar',80,limits,db,afterMidnight),{code:'DYNAMIC_STORAGE_QUOTA'})
    const newDay=await reserveDynamicQuota('mysql-fixture-user','avatar',50,limits,db,afterMidnight);await newDay.release()
    const other=await reserveDynamicQuota('mysql-fixture-user','feedback',80,limits,db,now);await other.release()
    const logs=await db.siteSetting.findMany({where:{group:'dynamic-image-usage-v2'},select:{value:true}})
    assert.equal(logs.length,2)
    assert.ok(logs.some(x=>JSON.parse(x.value).reservedStorageBytes===210&&JSON.parse(x.value).dailyCount===1))
    assert.ok(logs.every(x=>JSON.parse(x.value).leases.length===0))
  }finally{await db.$disconnect()}
})
