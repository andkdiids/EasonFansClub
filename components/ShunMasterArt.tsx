export function ShunMasterArt({ christmas = false }: { christmas?: boolean } = {}) {
  return <svg className="shun-art" viewBox="0 0 430 300" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {christmas && <defs><linearGradient id="shun-christmas-original-ink" x1="0" y1="0" x2="1" y2=".65"><stop stopColor="#f3dfb6"/><stop offset=".52" stopColor="#ead0a5"/><stop offset="1" stopColor="#c8a273"/></linearGradient></defs>}
    <g className="shun-hands" opacity=".74">
      <path d="M159 199 113 167 82 112l-19-16-6-17q-2-8 4-6l9 13-2-19q0-9 6-4l6 20 1-18q2-8 7-2l3 24 5-11q5-4 7 2l-3 25 23 44 52 24M152 204l-55-7-45-29-23-3-14-12q-3-7 3-6l16 8-10-13q-3-6 3-6l15 13-5-12q0-7 6-4l13 19 9-4q8-2 10 4l-10 9 38 19 46 3M147 226l-46 5-45 15-20-2-12 8q-7 1-6-5l8-12 15-3-12-5q-5-4 1-7l25 5 45-16 49-5" />
      <path d="M269 198l45-37 32-53 18-16 4-19q1-7-5-6l-7 13 1-20q-2-8-7-2l-5 19-2-18q-4-7-8 1l1 24-8-11q-6-3-7 4l7 25-29 44-47 24M277 204l58-15 45-23 24-2 14-13q3-7-4-6l-14 8 8-13q2-7-4-5l-15 14 4-13q-1-6-7-2l-12 18-12-6q-8-1-8 6l12 9-41 16-46 5M285 224l45 6 45 19 24-2 12 8q7 2 6-4l-9-13-16-4 13-3q6-5-1-8l-27 5-45-20-52-4" />
    </g>
    <path fill={christmas ? "url(#shun-christmas-original-ink)" : "var(--shun-surface)"} d="M125 279q4-70 32-96l32-18 9-26h31l10 25 35 17q29 27 34 98Z" />
    <path fill={christmas ? "url(#shun-christmas-original-ink)" : "var(--shun-surface)"} d="M182 102q-10-9-2-21-8-16 7-22 2-17 20-14 12-12 26-1 17-2 22 14 11 13 1 28l-5 19q1 21-16 36-15 12-29 4-22-14-24-43Z" />
    <path d="M183 102q7-3 10-14 9 3 15-8 11 9 21-3 7 13 22 13m-55 20 7-2m23 1 8 1m-18 1-2 14 5 1m-11 10q9 5 17-1m-36 32q24 36 52-2m-87 50-5 64m128-65 5 65m-106-38 12 38m55-45-9 45" />
    {christmas && <image data-shun-christmas-hat href="/decorations/christmas/v4/shun-hat.svg" x="169" y="1" width="132" height="100" preserveAspectRatio="xMidYMid meet" />}
  </svg>
}
