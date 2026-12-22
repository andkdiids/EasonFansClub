import { readBrowserAccountView, type BrowserAccountView } from './web-account-browser'
function accountSocketBootstrap(protocolExpression:string){return `    var liveSockets=new Set();
    window.addEventListener("ecfc:account-view-invalidated",function(){
      retired=true;
      if(typeof document!=='undefined')document.documentElement.dataset.ecfcAccountRetired='1';
      liveSockets.forEach(function(socket){try{socket.close(1000,"account-view-changed")}catch(e){}});
      liveSockets.clear();
    });
    var NativeSocket=window.WebSocket;
    if(typeof NativeSocket==="function"){
      window.WebSocket=class extends NativeSocket{
        constructor(input,protocols){
          var target=new URL(input,window.location.href);
          var privateSocket=(target.protocol==="wss:"||target.protocol==="ws:"||target.protocol==="https:"||target.protocol==="http:")
            && target.host===window.location.host
            && ((window.location.protocol==="https:"&&(target.protocol==="wss:"||target.protocol==="https:"))||(window.location.protocol==="http:"&&(target.protocol==="ws:"||target.protocol==="http:")))
            && ["/ws","/ws/duel","/ws/undercover","/ws/undercover-chat"].includes(target.pathname);
          if(privateSocket){
            if(retired||target.search||target.hash||protocols!==undefined)throw new Error("STALE_ACCOUNT_VIEW");
            super(input,${protocolExpression});
            liveSockets.add(this);
            this.addEventListener("close",()=>liveSockets.delete(this),{once:true});
          }else if(protocols===undefined)super(input);else super(input,protocols);
        }
      };
    }
`}

/** Installed in the document head before hydration/Next RSC requests.
 * It fixes one view for the lifetime of that document; it never reads a
 * new account from a browser storage event or from a late API response.
 * The headers are only stale-view preconditions. The cookie still authenticates.
 */
export function webAccountDocumentBootstrap(view: BrowserAccountView) {
  const captured = readBrowserAccountView(view)
  if (!captured) throw new TypeError('Invalid document account view')
  // The validator only accepts a bounded alphanumeric container and numeric
  // generation; JSON is safe in a script element, with no user content.
  return `(function(){
    var view=${JSON.stringify(captured)};
    var send=window.fetch.bind(window);
    var origin=window.location.origin;
    var retired=false;
    ${accountSocketBootstrap('"ecfc-account-view-v1."+view.containerId+"."+view.generation')}
    var stale=function(){return Promise.resolve(new Response(JSON.stringify({ok:false,code:"STALE_ACCOUNT_VIEW"}),{status:409,headers:{"content-type":"application/json","cache-control":"no-store"}}));};
    window.fetch=function(input,init){
      var request=input instanceof Request?input:null;
      var url;
      try { url=new URL(request?request.url:input instanceof URL?input.href:input,window.location.href); }
      catch(e){ return send(input,init); }
      if(url.origin!==origin)return send(input,init);
      var credentials=init&&init.credentials!==undefined?init.credentials:request?request.credentials:"same-origin";
      if(credentials==="omit")return send(input,init);
      if(retired)return stale();
      var mode=init&&init.mode!==undefined?init.mode:request?request.mode:"cors";
      if(mode==="no-cors")return stale();
      var headers=new Headers(init&&init.headers!==undefined?init.headers:request?request.headers:undefined);
      var group=headers.get("x-ecfc-account-container");
      var generation=headers.get("x-ecfc-account-generation");
      if((group!==null||generation!==null)&&(group!==view.containerId||generation!==view.generation))return stale();
      headers.set("x-ecfc-account-container",view.containerId);
      headers.set("x-ecfc-account-generation",view.generation);
      return send(input,Object.assign({},init,{headers:headers,redirect:"error"}));
    };
  })();`
}
/** Existing sessions keep their normal JWT; once rendered, a legacy document
 * is pinned to its original effective owner and session issue version. */
export function legacyAccountDocumentBootstrap(view: Readonly<{ ownerId:string;sessionVersion:string }>) {
  if(!/^[a-z0-9_-]{1,80}$/i.test(view.ownerId)||!/^[a-f0-9]{64}$/.test(view.sessionVersion))throw new TypeError('Invalid legacy document view')
  return `(function(){
    var view=${JSON.stringify(view)};
    var send=window.fetch.bind(window);
    var origin=window.location.origin;
    var retired=false;
    ${accountSocketBootstrap('"ecfc-legacy-view-v1."+view.ownerId+"."+view.sessionVersion')}
    var stale=function(){return Promise.resolve(new Response(JSON.stringify({ok:false,code:"STALE_ACCOUNT_VIEW"}),{status:409,headers:{"content-type":"application/json","cache-control":"no-store"}}));};
    window.fetch=function(input,init){
      var request=input instanceof Request?input:null;
      var url;
      try{url=new URL(request?request.url:input instanceof URL?input.href:input,window.location.href)}catch(e){return send(input,init)}
      if(url.origin!==origin)return send(input,init);
      var credentials=init&&init.credentials!==undefined?init.credentials:request?request.credentials:"same-origin";
      if(credentials==="omit")return send(input,init);
      if(retired)return stale();
      var mode=init&&init.mode!==undefined?init.mode:request?request.mode:"cors";
      if(mode==="no-cors")return stale();
      var headers=new Headers(init&&init.headers!==undefined?init.headers:request?request.headers:undefined);
      var owner=headers.get("x-ecfc-account-legacy-owner");
      var version=headers.get("x-ecfc-account-legacy-session");
      if((owner!==null&&owner!==view.ownerId)||(version!==null&&version!==view.sessionVersion)||headers.has("x-ecfc-account-container")||headers.has("x-ecfc-account-generation"))return stale();
      headers.set("x-ecfc-account-legacy-owner",view.ownerId);
      headers.set("x-ecfc-account-legacy-session",view.sessionVersion);
      return send(input,Object.assign({},init,{headers:headers,redirect:"error"}));
    };
  })();`
}
