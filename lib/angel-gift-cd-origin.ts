/** Resolve the two different authorities at the production HTTPS boundary.
 * Next's custom Node server uses its configured listener in Request.url,
 * whereas the trusted Nginx ingress preserves Host and X-Forwarded-Proto.
 * Never derive the trusted site from Origin, Referer, or a forwarded alias.
 * Browser cross-origin requests still fail the exact Origin/Fetch Metadata
 * checks in the delivery factory. This is not an authentication mechanism.
 */
const productionHosts=new Set(['ecfc.fans','www.ecfc.fans'])
const internalHosts=new Set(['127.0.0.1','localhost','[::1]'])
export function resolveCdDeliveryOrigin(request:Request,options:{production:boolean;port:string}){
  let url:URL
  try{url=new URL(request.url)}catch{return null}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null
  const transportOrigin=url.origin
  if(!options.production)return {siteOrigin:transportOrigin,transportOrigin}
  const host=request.headers.get('host')?.toLowerCase()
  const forwarded=request.headers.get('x-forwarded-host')?.toLowerCase()
  const proto=request.headers.get('x-forwarded-proto')?.toLowerCase()
  // Nginx sets Host to its routed virtual host and overwrites protocol.
  // Next can supply forwarded-host from Host. Reject ambiguity, comma lists,
  // alternate port, hostname spoofing and anything outside the two domains.
  if(!host||!productionHosts.has(host)||forwarded!==undefined&&forwarded!==host||proto!=='https')return null
  const siteOrigin='https://'+host
  if(transportOrigin===siteOrigin)return {siteOrigin,transportOrigin}
  if(!/^[1-9][0-9]{0,4}$/.test(options.port)||Number(options.port)>65535||
    url.protocol!=='https:'||!internalHosts.has(url.hostname)||url.port!==options.port)return null
  return {siteOrigin,transportOrigin}
}
