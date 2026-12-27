import { NextResponse } from 'next/server'
import { TopicSuggestionError, topicSuggestionEnabled, suggestionIdPattern } from '@/lib/topic-suggestion'
export const suggestionHeaders={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export function suggestionJson(body:object,status=200){return NextResponse.json(body,{status,headers:suggestionHeaders})}
export function suggestionError(error:unknown){
  if(error instanceof TopicSuggestionError)return suggestionJson({code:error.code,message:error.message},error.status)
  console.error('[topic-suggestion.request.failed]',{errorName:error instanceof Error?error.name:'UNKNOWN'})
  return suggestionJson({code:'SUGGESTION_FAILED',message:'操作未完成，请稍后重试'},503)
}
export const suggestionDark=()=>topicSuggestionEnabled()?null:suggestionJson({code:'SUGGESTIONS_DISABLED'},404)
export const invalidSuggestionId=(id:string)=>!suggestionIdPattern.test(id)?suggestionJson({code:'NOT_FOUND'},404):null
export async function suggestionBody(request:Request){
  const len=Number(request.headers.get('content-length'))
  if(len>128*1024)return null
  try{const b=await request.json();return b&&typeof b==='object'&&!Array.isArray(b)?b as Record<string,unknown>:null}catch{return null}
}
