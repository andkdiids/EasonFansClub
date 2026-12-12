import { PrismaClient } from '@prisma/client'
import { createStudioCosLegacyCoverInspector } from '../lib/studio/thumbnail-history-cos'
import { parseStudioThumbnailSampleDate, sampleStudioThumbnailHistory } from '../lib/studio/thumbnail-history-sample'

async function main() {
  const cutoff = parseStudioThumbnailSampleDate(process.argv.slice(2))
  const readOnlyUrl = process.env.STUDIO_AUDIT_READ_ONLY_DATABASE_URL
  if (!readOnlyUrl || readOnlyUrl === process.env.DATABASE_URL) throw new Error('Dedicated read-only connection required')
  const connection = new URL(readOnlyUrl)
  if (connection.protocol !== 'mysql:' || !connection.username) throw new Error('Read-only MySQL connection required')
  connection.searchParams.set('connection_limit', '1')
  const inspect = createStudioCosLegacyCoverInspector()
  const db = new PrismaClient({ datasources: { db: { url: connection.href } }, log: [] })
  try {
    const sample = await sampleStudioThumbnailHistory(db, inspect, cutoff)
    process.stdout.write(JSON.stringify(sample) + '\n')
  } finally {
    await db.$disconnect()
  }
}

void main().catch(() => {
  // Provider errors can carry signed request URLs, keys and connection details.
  process.stderr.write('STUDIO_THUMBNAIL_SAMPLE_FAILED\n')
  process.exitCode = 1
})
