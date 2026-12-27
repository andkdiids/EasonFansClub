import type { Prisma } from '@prisma/client'
export const topicSuggestionEnabled=()=>process.env.TOPIC_SUGGESTION_ENABLED==='1'
/** Global dark flag excludes the separate subtype without affecting legacy activities. */
export function visibleSuggestionActivities():Prisma.ActivityWhereInput {
  return topicSuggestionEnabled()?{}:{TopicSuggestionProgram:{is:null}}
}
