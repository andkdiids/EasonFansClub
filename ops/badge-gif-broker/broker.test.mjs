import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createConnection } from 'node:net'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import STS from 'tencentcloud-sdk-nodejs-sts'
import { activationDescriptors, grantServer } from './socket.mjs'
import { makeBroker, makeOfficialStsClient } from './issuer.mjs'

test('socket activation assigns roles by descriptor name, never order', () => {
  assert.deepEqual(activationDescriptors({ LISTEN_PID: '100', LISTEN_FDS: '2', LISTEN_FDNAMES: 'gif-worker:gif-web' }, 100),
    { web: 4, worker: 3 })
  for (const env of [
    { LISTEN_PID: '101', LISTEN_FDS: '2', LISTEN_FDNAMES: 'gif-web:gif-worker' },
    { LISTEN_PID: '100', LISTEN_FDS: '2', LISTEN_FDNAMES: 'gif-web:gif-web' },
    { LISTEN_PID: '100', LISTEN_FDS: '1', LISTEN_FDNAMES: 'gif-web' },
    { LISTEN_PID: '100', LISTEN_FDS: '2', LISTEN_FDNAMES: 'gif-web:external' },
  ]) assert.throws(() => activationDescriptors(env, 100), /GIF_ACTIVATION_INVALID/)
})

function localPath() {
  return process.platform === 'win32'
    ? '\\\\.\\pipe\\gif-broker-test-' + randomUUID()
    : join(tmpdir(), 'gif-broker-' + randomUUID() + '.sock')
}
async function throughSocket(issue) {
  const path = localPath(), server = grantServer(issue)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, resolve)
  })
  try {
    return await new Promise((resolve, reject) => {
      const socket = createConnection({ path })
      socket.setEncoding('utf8')
      socket.setTimeout(2000, () => socket.destroy(Error('test timeout')))
      let data = ''
      socket.on('data', chunk => { data += chunk })
      socket.once('error', reject)
      socket.once('close', () => resolve(data))
    })
  } finally { await new Promise(resolve => server.close(resolve)) }
}

const config = { owner: '12345678', subaccount: '87654321', sourceAttested: true }
const stamp = 16000
const identity = { Type: 'CAMUser', AccountId: config.owner, PrincipalId: config.subaccount,
  UserId: config.subaccount, Arn: 'qcs::cam:' + config.owner + ':uin/' + config.subaccount }
test('official SDK through both sockets mints distinct scoped grants and never returns issuer credentials', async () => {
  const sts = makeOfficialStsClient(STS, { secretId: 'issuer-fiction', secretKey: 'issuer-fiction-key' })
  const calls = []
  sts.request = async (action, args) => {
    if (action === 'GetCallerIdentity') return identity
    assert.equal(action, 'GetFederationToken')
    const policy = JSON.parse(decodeURIComponent(args.Policy))
    calls.push(policy)
    return { Credentials: { TmpSecretId: 'fake-temp', TmpSecretKey: 'fake-key', Token: args.Name }, Expiration: stamp + 1800 }
  }
  const broker = makeBroker({ sts, attestation: config, now: () => stamp })
  const web = JSON.parse(await throughSocket(broker.issueWeb))
  const worker = JSON.parse(await throughSocket(broker.issueWorker))
  assert.equal(web.token, 'BadgeGifWeb')
  assert.equal(worker.token, 'BadgeGifWorker')
  assert.equal(web.secretKey, 'fake-key')
  assert.match(calls[0].statement[0].resource[0], /\/raw\/\*$/)
  assert.match(calls[0].statement[1].resource[0], /\/ready\/\*$/)
  assert.match(calls[1].statement[0].resource[0], /\/ready\/\*$/)
  assert.match(calls[1].statement[1].resource[0], /\/raw\/\*$/)
  assert.equal(calls[0].statement[0].condition.string_equal['cos:x-cos-acl'], 'private')
  await throughSocket(broker.issueWeb)
  assert.equal(calls.length, 2)
})
test('incorrect principal cannot mint and failed sockets return no credential payload', async () => {
  const sts = { GetCallerIdentity: async () => ({ ...identity, UserId: '9990000' }),
    GetFederationToken: async () => assert.fail('unexpected mint') }
  const broker = makeBroker({ sts, attestation: config, now: () => stamp })
  assert.equal(await throughSocket(broker.issueWeb), '')
})
