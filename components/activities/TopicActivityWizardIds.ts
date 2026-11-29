import type { TopicActivityV2PollOption } from '@/lib/topic-activity-v2-config'
import { createUUID } from '@/lib/utils/uuid'

export type WizardIdKind = 'draft' | 'task' | 'prize' | 'option' | 'poll' | 'test' | 'description' | 'snapshot' | 'session' | 'request' | 'image'

/** Generate once at entity creation; never regenerate in an adapter or retry. */
export function createWizardId(kind: WizardIdKind): string {
  return `${kind}-${createUUID()}`
}

export function createWizardOption(label = ''): TopicActivityV2PollOption {
  return { id: createWizardId('option'), label }
}
