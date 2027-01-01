export type AndroidReleaseMetadata = {
  ANDROID_VERSION_NAME: string
  ANDROID_VERSION_CODE: number
  ANDROID_MINIMUM_VERSION_CODE: number
  ANDROID_FORCE_UPDATE: boolean
  ANDROID_APK_COS_KEY: string
  ANDROID_APK_SHA256: string
  ANDROID_APK_SIZE: number
  ANDROID_RELEASE_NOTES: string
  ANDROID_PUBLISHED_AT: string
}

export type AndroidVersionApiBaseline = {
  ANDROID_VERSION_NAME: string
  ANDROID_VERSION_CODE: number
  ANDROID_MINIMUM_VERSION_CODE: number
  ANDROID_FORCE_UPDATE: boolean
  ANDROID_APK_SHA256: string
  ANDROID_APK_SIZE: number
  ANDROID_RELEASE_NOTES: string | string[]
  ANDROID_PUBLISHED_AT: string
}

export type AndroidArtifactPin = { sha256: string; size: number }

export function configureAndroidVersionEnv(input: {
  appDir: string
  expectedProductionSha: string
  metadata: AndroidReleaseMetadata
  expectedCurrentMetadata?: AndroidVersionApiBaseline
  rc13Pin?: AndroidArtifactPin
  rc14Pin?: AndroidArtifactPin
  beta22Pin?: AndroidArtifactPin
  beta23Pin?: AndroidArtifactPin
  beta24Pin?: AndroidArtifactPin & { versionName: string; versionCode: number; mobileCommit: string; sourceFile: string; releaseNotes: string[] }
  beta26Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta27Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta28Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta29Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta30Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta31Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta32Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta33Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta34Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta35Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta36Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta37Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta38Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta39Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta40Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta41Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta43Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta44Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta45Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta46Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta47Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta48Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta49Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta50Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta51Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta52Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta53Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta54Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta55Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta56Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta57Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta58Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  beta59Pin?: AndroidArtifactPin & {
    versionName: string
    versionCode: number
    mobileCommit: string
    builtSource: string
    sourceFile: string
    releaseNotes: string[]
    rollback: { versionCode: number; objectKey: string; sha256: string; size: number }
  }
  now?: Date
}): { backupPath: string; changedKeys: string[]; envSha256: string }

export type AndroidVersionRollbackInput = {
  appDir: string
  expectedProductionSha: string
  backupName: string
  now?: Date
} & (
  { targetVersionCode: 52; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta39Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta39Pin']>; beta40Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta40Pin']> }
  | { targetVersionCode: 53; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta40Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta40Pin']>; beta41Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta41Pin']> }
  | { targetVersionCode: 54; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta41Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta41Pin']>; beta43Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta43Pin']> }
  | { targetVersionCode: 56; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta43Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta43Pin']>; beta44Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta44Pin']> }
  | { targetVersionCode: 57; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta44Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta44Pin']>; beta45Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta45Pin']> }
  | { targetVersionCode: 58; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta45Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta45Pin']>; beta46Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta46Pin']> }
  | { targetVersionCode: 59; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta46Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta46Pin']>; beta47Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta47Pin']> }
  | { targetVersionCode: 60; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta47Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta47Pin']>; beta48Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta48Pin']> }
  | { targetVersionCode: 61; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta48Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta48Pin']>; beta49Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta49Pin']> }
  | { targetVersionCode: 62; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta49Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta49Pin']>; beta50Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta50Pin']> }
  | { targetVersionCode: 63; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta50Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta50Pin']>; beta51Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta51Pin']> }
  | { targetVersionCode: 64; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta51Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta51Pin']>; beta52Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta52Pin']> }
  | { targetVersionCode: 65; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta52Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta52Pin']>; beta53Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta53Pin']> }
  | { targetVersionCode: 66; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta53Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta53Pin']>; beta54Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta54Pin']> }
  | { targetVersionCode: 67; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta54Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta54Pin']>; beta55Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta55Pin']> }
  | { targetVersionCode: 68; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta55Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta55Pin']>; beta56Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta56Pin']> }
  | { targetVersionCode: 69; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta56Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta56Pin']>; beta57Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta57Pin']> }
  | { targetVersionCode: 70; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta57Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta57Pin']>; beta58Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta58Pin']> }
  | { targetVersionCode: 71; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta58Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta58Pin']>; beta59Pin: NonNullable<Parameters<typeof configureAndroidVersionEnv>[0]['beta59Pin']> }
  | { targetVersionCode: 30; code30BackupObjectKey: string }
  | { targetVersionCode: 31; code30BackupObjectKey?: never }
  | { targetVersionCode: 32; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; rc13Pin: AndroidArtifactPin }
  | { targetVersionCode: 33; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; rc14Pin: AndroidArtifactPin }
  | { targetVersionCode: 34; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta22Pin: AndroidArtifactPin }
  | { targetVersionCode: 35; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta23Pin: AndroidArtifactPin }
  | { targetVersionCode: 36; code30BackupObjectKey?: never; expectedCurrentMetadata: AndroidVersionApiBaseline; expectedCurrentObjectKey: string; beta24Pin: AndroidArtifactPin & { versionName: string; versionCode: number; mobileCommit: string; sourceFile: string; releaseNotes: string[] } }
)

export function restoreAndroidVersionEnv(input: AndroidVersionRollbackInput): { backupPath: string; changedKeys: string[]; envSha256: string }
