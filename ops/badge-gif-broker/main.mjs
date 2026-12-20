import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import STS from 'tencentcloud-sdk-nodejs-sts'
import { makeBroker, makeOfficialStsClient } from './issuer.mjs'
import { activationDescriptors, grantServer } from './socket.mjs'

async function readProtectedCredential(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw Error('GIF_CREDENTIAL_INVALID')
  const file = await open(join(directory, 'gif-cos.json'), constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size < 1 || stat.size > 4096 || (stat.mode & 0o077) !== 0) {
      throw Error('GIF_CREDENTIAL_INVALID')
    }
    const source = JSON.parse(await file.readFile('utf8'))
    if (Object.keys(source).length !== 2 || typeof source.secretId !== 'string' || !source.secretId ||
        typeof source.secretKey !== 'string' || !source.secretKey) throw Error('GIF_CREDENTIAL_INVALID')
    return source
  } finally { await file.close() }
}

async function main() {
  const fd = activationDescriptors(process.env)
  const credential = await readProtectedCredential(process.env.CREDENTIALS_DIRECTORY)
  const broker = makeBroker({
    sts: makeOfficialStsClient(STS, credential),
    attestation: { owner: process.env.GIF_CAM_OWNER_ID, subaccount: process.env.GIF_CAM_SUBACCOUNT_ID, sourceAttested: true },
  })
  await Promise.all([broker.issueWeb(), broker.issueWorker()])
  const web = grantServer(broker.issueWeb)
  const worker = grantServer(broker.issueWorker)
  const fatal = () => {
    console.error('Badge GIF credential service unavailable')
    process.exit(1)
  }
  for (const server of [web, worker]) server.on('error', fatal)
  web.listen({ fd: fd.web })
  worker.listen({ fd: fd.worker })
}
main().catch(() => {
  console.error('Badge GIF credential service unavailable')
  process.exitCode = 1
})
