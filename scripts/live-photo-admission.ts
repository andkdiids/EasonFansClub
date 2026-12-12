
import { freezeLivePhotoAdmission, resumeLivePhotoAdmission, verifyLivePhotoAdmissionDrain } from '../lib/live-photo-admission'
async function main() {
  const [command, token, ...tail] = process.argv.slice(2)
  if (tail.length) throw new Error('Unexpected arguments')
  if (command === 'freeze' && !token) console.log(await freezeLivePhotoAdmission())
  else if (command === 'check' && token) {
    if (!await verifyLivePhotoAdmissionDrain(token)) process.exitCode = 2
    else console.log('DRAINED')
  } else if (command === 'resume' && token) await resumeLivePhotoAdmission(token)
  else throw new Error('Usage: live-photo-admission freeze|check TOKEN|resume TOKEN')
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Live Photo admission check failed')
  process.exitCode = 1
})
