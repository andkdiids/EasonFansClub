import assert from 'node:assert/strict'
import test from 'node:test'
import { combinedPacketControls, combinedReaderFloor } from '../lib/redemption-packet-combined-flags'

test('combined production writes default off and require a deployed reader floor',()=>{
  assert.deepEqual(combinedPacketControls({NODE_ENV:'production'}),{drafts:false,claims:false,publish:false})
  const settings={NODE_ENV:'production' as const,REDEMPTION_PACKET_COMBINED_DRAFTS:'1',
    REDEMPTION_PACKET_COMBINED_CLAIMS:'1',REDEMPTION_PACKET_COMBINED_PUBLISH:'1',REDEMPTION_PACKET_COMBINED_QA:'1'}
  assert.deepEqual(combinedPacketControls(settings),{drafts:false,claims:false,publish:false})
  const ready={...settings,REDEMPTION_PACKET_COMBINED_ROLLOUT:combinedReaderFloor}
  assert.deepEqual(combinedPacketControls(ready),{drafts:true,claims:true,publish:true})
  assert.deepEqual(combinedPacketControls({...ready,REDEMPTION_PACKET_COMBINED_PUBLISH:'0'}),{drafts:true,claims:true,publish:false})
  assert.deepEqual(combinedPacketControls({...ready,REDEMPTION_PACKET_COMBINED_CLAIMS:'0'}),{drafts:true,claims:false,publish:false})
  assert.deepEqual(combinedPacketControls({...ready,REDEMPTION_PACKET_COMBINED_DRAFTS:'0'}),{drafts:false,claims:true,publish:false})
})
test('the synthetic test-only override is not a production enable switch',()=>{
  const base={REDEMPTION_PACKET_COMBINED_QA:'1',REDEMPTION_PACKET_COMBINED_DRAFTS:'1'}
  assert.deepEqual(combinedPacketControls({...base,NODE_ENV:'test'}),{drafts:true,claims:true,publish:true})
  assert.deepEqual(combinedPacketControls({...base,NODE_ENV:'production'}),{drafts:false,claims:false,publish:false})
})
