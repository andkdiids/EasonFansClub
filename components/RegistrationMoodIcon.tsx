import type { ReactNode } from 'react'

const illustrations: Record<string, ReactNode> = {
  happy: <><path d="M8 13c2 4 6 4 8 0M8.5 9h.01M15.5 9h.01"/><circle cx="12" cy="12" r="8.5"/></>,
  blessed: <path d="M12 20 4.7 13a4.7 4.7 0 0 1 6.6-6.7l.7.8.7-.8a4.7 4.7 0 0 1 6.6 6.7Z M7 11h3l2-2 2 4 1-2h2"/>,
  calm: <><path d="M3 15c3 0 3-3 6-3s3 3 6 3 3-3 6-3M4 19c3 0 3-2 6-2s3 2 6 2 3-2 5-2M7 9a5 5 0 0 1 10 0M12 2v1M5 4l1 1M19 4l-1 1"/></>,
  crying: <><path d="M17.8 15a8 8 0 1 0-4 4.7M7.5 10l2-1m5 0 2 1m-7 5c1-2 3-2 4 0M19 13c-1.2 2.1-2.8 4-2.8 5.5a2.8 2.8 0 1 0 5.6 0c0-1.5-1.6-3.4-2.8-5.5Z"/></>,
  tired: <path d="M19 16A8.3 8.3 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15Zm-4-9h4l-4 4h4"/>,
  annoyed: <path d="m13 2-8 12h6l-1 8 9-12h-6Z M4 5l-1 2m18 11-1 2"/>,
  sick: <><rect x="4" y="4" width="16" height="16" rx="5"/><path d="M12 8v8m-4-4h8"/></>,
  missing: <><path d="M20 11a8 8 0 0 1-8 8H4l1.5-3.5A8 8 0 1 1 20 11Z M9 11h.01m3 0h.01m3 0h.01"/></>,
  looping: <><path d="M10 16V5l9-2v11M10 8l9-2"/><ellipse cx="7.5" cy="16.5" rx="2.5" ry="1.7"/><ellipse cx="16.5" cy="14.5" rx="2.5" ry="1.7"/></>,
  fulfilled: <path d="m12 3 2.1 5.5 5.9.3-4.6 3.9 1.6 5.7-5-3.2-5 3.2 1.6-5.7L4 8.8l5.9-.3ZM19 17v4m-2-2h4"/>,
  custom: <><circle cx="12" cy="12" r="8.5"/><path d="M12 8v8m-4-4h8"/></>,
}

export function RegistrationMoodIcon({ mood }: Readonly<{ mood: string }>) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">{illustrations[mood] ?? illustrations.custom}</svg>
}
