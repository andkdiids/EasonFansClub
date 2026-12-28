import type {ChameleonIcon} from '@/lib/voice-chameleon-policy'
const paths:Record<ChameleonIcon,string>={
 mic:'M9 3a3 3 0 016 0v9a3 3 0 01-6 0z M5 10v3a7 7 0 0014 0v-3 M12 20v2',
 bolt:'M14 2L5 13h6l-1 9 9-12h-7z',
 music:'M9 18V5l11-2v12 M9 18a3 3 0 11-3-3h3 M20 15a3 3 0 11-3-3h3',
 child:'M12 4a8 8 0 100 16 8 8 0 000-16z M9 11h.01 M15 11h.01 M9 15q3 3 6 0 M12 4q1 3 3 2',
 alien:'M12 3c5 0 9 3 9 8s-7 10-9 10-9-5-9-10 4-8 9-8z M7 10l3 3m7-3-3 3 M11 17h2',
 chip:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3 M9 19v3m6-3v3 M2 9h3m-3 6h3m14-6h3m-3 6h3',
 planet:'M12 3a9 9 0 100 18 9 9 0 000-18z M3 17c-6-3 10-15 18-10 6 3-10 15-18 10z',
 radio:'M3 7h18v13H3z M5 7l13-5 M6 11h7m-7 3h7m-7 3h7 M17 12a2 2 0 100 4 2 2 0 000-4z'
}
export function VoiceChameleonIcon({icon}:{icon:ChameleonIcon}){return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[icon]}/></svg>}
export function VoiceChameleonLock(){return <svg aria-hidden="true" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="3.5" y="7" width="9" height="7" rx="1.5"/><path d="M5.5 7V4.5a2.5 2.5 0 015 0V7"/></svg>}