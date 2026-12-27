import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const require=createRequire(import.meta.url)
test('ranking runtime phases are paired; explicit repair and backfill flags are always CLI-only',()=>{
 const {apps}=require('../ecosystem.config.js')
 const web=apps.find((x:{name:string})=>x.name==='easonfansclub').env,worker=apps.find((x:{name:string})=>x.name==='instagram-sync-worker').env
 assert.equal(web.ANGEL_GIFT_RANKING_CAPTURE_ENABLED,worker.ANGEL_GIFT_RANKING_CAPTURE_ENABLED)
 assert.equal(worker.ANGEL_GIFT_RANKING_CAPTURE_ENABLED,worker.ANGEL_GIFT_RANKING_WORKER_ENABLED)
 assert.equal(web.ANGEL_GIFT_RANKING_WORKER_ENABLED,'0');assert.equal(web.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED,'0')
 assert.equal(worker.ANGEL_GIFT_RANKING_READ_ENABLED,'0')
 assert.equal(web.ANGEL_GIFT_RANKING_READ_ENABLED,'1');assert.equal(worker.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED,'1')
 for(const env of [web,worker])for(const key of ['ANGEL_GIFT_RANKING_BACKFILL_ENABLED','ANGEL_GIFT_RANKING_BACKFILL_ROLLBACK_ENABLED','ANGEL_GIFT_RANKING_REPAIR_ENABLED'])assert.equal(env[key],'0')
 if(web.ANGEL_GIFT_RANKING_READ_ENABLED==='1')assert.equal(web.ANGEL_GIFT_RANKING_CAPTURE_ENABLED,'1')
 if(worker.ANGEL_GIFT_RANKING_SETTLEMENT_ENABLED==='1')assert.equal(worker.ANGEL_GIFT_RANKING_WORKER_ENABLED,'1')
 const deploy=readFileSync('scripts/deploy-production-git.sh','utf8')
 assert.match(deploy,/rankingWeb.ANGEL_GIFT_RANKING_CAPTURE_ENABLED !== rankingWorker.ANGEL_GIFT_RANKING_CAPTURE_ENABLED/)
 assert.match(deploy,/rankingWorker.ANGEL_GIFT_RANKING_CAPTURE_ENABLED !== rankingWorker.ANGEL_GIFT_RANKING_WORKER_ENABLED/)
 assert.match(deploy,/rankingFlags.ANGEL_GIFT_RANKING_REPAIR_ENABLED !== "0"/)
 assert.match(deploy,/\.\.\.rankingFlags,/)
})
