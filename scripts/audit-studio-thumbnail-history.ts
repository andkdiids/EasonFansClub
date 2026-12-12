import { PrismaClient } from '@prisma/client'
import { readStudioAuditCommand } from '../lib/studio/thumbnail-history-maintenance-config'
import { sampleStudioCoverlessHistory, sampleStudioThumbnailHistory } from '../lib/studio/thumbnail-history-sample'

async function main() {
  const { cutoff, connection, includeLegacy } = readStudioAuditCommand(process.argv.slice(2), process.env)
  const inspect = includeLegacy
    ? (await import('../lib/studio/thumbnail-history-cos')).createStudioCosLegacyCoverInspector()
    : undefined
  const db = new PrismaClient({ datasources: { db: { url: connection } }, log: [] })
  try {
    const sample = inspect
      ? await sampleStudioThumbnailHistory(db, inspect, cutoff)
      : { cutoff: cutoff.toISOString(), coverless: await sampleStudioCoverlessHistory(db, cutoff) }
    process.stdout.write(JSON.stringify(sample) + '\n')
  } finally {
    await db.$disconnect()
  }
}

void main().catch(() => {
  process.stderr.write('STUDIO_THUMBNAIL_SAMPLE_FAILED\n')
  process.exitCode = 1
})
