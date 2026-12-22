/** Dedicated real-app QA is never available in production or on any real DB. */
export function isIsolatedWebAccountQa(env:Readonly<Record<string,string|undefined>>=process.env){
  if(env.NODE_ENV!=='development'||env.WEB_ACCOUNT_APP_QA!=='1'||env.HOST!=='127.0.0.1'||!env.DATABASE_URL||env.DATABASE_URL!==env.WEB_ACCOUNT_TEST_DATABASE_URL)return false
  try{
    const url=new URL(env.DATABASE_URL)
    return url.protocol==='mysql:'&&url.hostname==='127.0.0.1'&&url.pathname==='/ecfc_web_account_qa'&&Number(url.port)>1024
  }catch{return false}
}
