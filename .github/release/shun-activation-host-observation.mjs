
const activationB1 = 'bbcd86d0a3f4ebe9f1ce89cb0b98275857b93bca'
const activationB2 = 'c5f96216fe5cb5144ec3be27a8d00fdf22155890'
try {
  const root = '/home/apps/easonfansclub'
  const protectedSha = process.argv[2]
  must(SHA.test(protectedSha ?? '') && process.argv.length === 3 && process.cwd() === root, 'FLOOR_REVIEW_UNVERIFIED')
  const schema = execFileSync('git', ['-C', path.join(root, 'repo'), 'show', activationB2 + ':prisma/schema.prisma'],
    { timeout: 10000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] })
  const observation = observeInitialShunFloorHost({ appDir: root, fd: 9, review: {
    protected: protectedSha, b1: activationB1, b2: activationB2, schemaDigest: createHash('sha256').update(schema).digest('hex'),
  } })
  must(observation.b2.runningWeb && observation.b2.runningWorker && observation.dark &&
    observation.b1.sha === activationB1 && observation.b2.sha === activationB2, 'FLOOR_EVIDENCE_UNVERIFIED')
  console.log('SHUN_ACTIVATION_PAIR_READONLY=VERIFIED')
  console.log('SHUN_ACTIVATION_PACK_ENTRY=DORMANT')
} catch (error) {
  console.error(/^FLOOR_[A-Z_]+$/.test(error?.message) ? error.message : 'FLOOR_EVIDENCE_UNVERIFIED')
  process.exitCode = 1
}
