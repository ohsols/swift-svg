var $scramjetController;(()=>{var e={286(e,t,o){o.d(t,{I:()=>r});let r=Symbol.for("controller frame handle")},805(e,t,o){o.d(t,{C:()=>r});class r{methods;id;sendRaw;counter=0;promiseCallbacks=new Map;constructor(e,t,o){this.methods=e,this.id=t,this.sendRaw=o}recieve(e){if(null==e||"object"!=typeof e)return;let t=e[this.id];if(null==t||"object"!=typeof t)return;let o=t.$type;if("response"===o){let e=t.$token,o=t.$data,r=t.$error,i=this.promiseCallbacks.get(e);if(!i)return;this.promiseCallbacks.delete(e),void 0!==r?i.reject(Error(r)):i.resolve(o)}else if("request"===o){let e=t.$method,o=t.$args;this.methods[e](o).then(e=>{this.sendRaw({[this.id]:{$type:"response",$token:t.$token,$data:e?.[0]}},e?.[1])}).catch(e=>{console.error(e),this.sendRaw({[this.id]:{$type:"response",$token:t.$token,$error:e?.toString()||"Unknown error"}},[])})}}call(e,t,o=[]){let r=this.counter++;return new Promise((i,s)=>{this.promiseCallbacks.set(r,{resolve:i,reject:s}),this.sendRaw({[this.id]:{$type:"request",$method:e,$args:t,$token:r}},o)})}}},423(e,t,o){o.d(t,{Cx:()=>f,bw:()=>l,cP:()=>i,ht:()=>K,pX:()=>a});let{BareResponse:r,CookieJar:i,IncrementalHtmlRewriter:s,Plugin:n,SCRAMJETCLIENT:a,SCRAMJETCLIENTNAME:c,ScramjetClient:l,ScramjetFetchHandler:h,ScramjetFetchTrackedClient:d,ScramjetHeaders:p,Tap:f,createLocationProxy:k,defaultConfig:g,defaultConfigDev:y,flagEnabled:m,getOwnPropertyDescriptorHandler:u,getRewriter:w,htmlRules:b,isArchiveMimeType:$,isAudioOrVideoMimeType:v,isFontMimeType:C,isHtmlMimeType:S,isImageMimeType:j,isInlineDisplayableMimeType:M,isJavascriptMimeType:x,isJavascriptMimeTypeEssenceMatch:P,isModuleScriptType:A,isScriptType:R,isScriptableMimeType:W,isXmlMimeType:E,isZipBasedMimeType:J,isdedicated:I,isshared:T,issw:D,iswindow:O,isworker:q,parseMimeType:H,rewriteBlob:X,rewriteCss:U,rewriteHtml:B,rewriteJs:L,rewriteJsInner:_,rewriteSrcset:F,rewriteUrl:G,rewriteWorkers:z,setWasm:K,unrewriteBlob:N,unrewriteCss:Q,unrewriteHtml:V,unrewriteUrl:Y,versionInfo:Z}=globalThis.$scramjet}},t={};function o(r){var i=t[r];if(void 0!==i)return i.exports;var s=t[r]={exports:{}};return e[r](s,s.exports,o),s.exports}o.d=(e,t)=>{for(var r in t)o.o(t,r)&&!o.o(e,r)&&Object.defineProperty(e,r,{enumerable:!0,get:t[r]})},o.o=(e,t)=>Object.prototype.hasOwnProperty.call(e,t),o.r=e=>{"undefined"!=typeof Symbol&&Symbol.toStringTag&&Object.defineProperty(e,Symbol.toStringTag,{value:"Module"}),Object.defineProperty(e,"__esModule",{value:!0})};var r={};(()=>{o.r(r),o.d(r,{load:()=>l});var e=o(805),t=o(286),i=o(423);let s=MessagePort.prototype.postMessage,n=(e,t,o)=>{s.call(e,t,o)};class a{port;readyResolve;readyPromise=new Promise(e=>{this.readyResolve=e});ready=!1;async init(){await this.readyPromise,this.ready=!0}rpc;constructor(t){this.port=t,this.rpc=new e.C({ready:async()=>{this.readyResolve()}},"transport",(e,o)=>{n(t,e,o)}),t.onmessageerror=e=>{console.error("onmessageerror (this should never happen!)",e)},t.onmessage=e=>{this.rpc.recieve(e.data)},t.start()}connect(e,t,o,r,i,s,a){let c=new MessageChannel,l=c.port1;return console.warn("connecting"),this.rpc.call("connect",{url:e.href,protocols:t,requestHeaders:o,port:c.port2},[c.port2]).then(e=>{console.log(e),"success"===e.result?r(e.protocol,e.extensions):a(e.error)}),l.onmessage=e=>{let t=e.data;"data"===t.type?i(t.data):"close"===t.type&&s(t.code,t.reason)},l.onmessageerror=e=>{console.error("onmessageerror (this should never happen!)",e),a("Message error in transport port")},[e=>{n(l,{type:"data",data:e},e instanceof ArrayBuffer?[e]:[])},e=>{n(l,{type:"close",code:e})}]}async request(e,t,o,r,i){return await this.rpc.call("request",{remote:e.href,method:t,body:o,headers:r})}async sendSetCookie(e,t={}){await this.rpc.call("sendSetCookie",{cookies:e.map(({url:e,cookie:t})=>({url:e.href,cookie:t})),options:t})}}let c=navigator.serviceWorker.controller;function l(e){if(i.pX in globalThis)return void globalThis[i.pX].syncDocumentInit({initHeaders:e.initHeaders,history:e.history,cookies:e.cookies});if(!("WASM"in self))throw Error("WASM not found in global scope!");let t=Uint8Array.from(atob(self.WASM),e=>e.charCodeAt(0));delete self.WASM,(0,i.ht)(t),new h(globalThis,e)}class h{global;init;client;cookieJar;transport;handleServiceWorkerCookieMessage;constructor(e,t){this.global=e,this.init=t;const o=new MessageChannel;this.transport=new a(o.port1),c?.postMessage({$sw$initRemoteTransport:{port:o.port2,prefix:this.init.prefix.href}},[o.port2]),this.cookieJar=new i.cP,this.cookieJar.load(this.init.cookies),this.handleServiceWorkerCookieMessage=e=>{if(!e.data?.$controller$setCookie||"object"!=typeof e.data.$controller$setCookie)return;let t=e.data.$controller$setCookie;if(t.options?.clear&&this.cookieJar.clear(),Array.isArray(t.cookies)){for(let e of t.cookies)if("string"==typeof e?.url&&"string"==typeof e.cookie)try{this.cookieJar.setCookies(e.cookie,new URL(e.url))}catch{console.error("Failed to set cookie",e)}}if("string"==typeof t.id){let e=navigator.serviceWorker?.controller??c;e?.postMessage({$sw$setCookieDone:{id:t.id}})}},navigator.serviceWorker?.addEventListener("message",this.handleServiceWorkerCookieMessage),this.injectScramjet()}injectScramjet(){let e=this.global.frameElement;e&&!e.name&&(window.name=e.name=`${Array(8).fill(0).map(()=>Math.floor(36*Math.random()).toString(36)).join("")}`);let o=e?.[t.I],r=!0;if(!o){r=!1;let e=this.global.window;for(;e.parent!==e;){let r=e[i.pX];if(!r){e=e.parent.window;continue}let s=r.descriptors.get("window.frameElement",e);if(s&&s[t.I]){o=s[t.I];break}e=e.parent.window}}let s={config:this.init.sjconfig,prefix:this.init.prefix,cookieJar:this.cookieJar,interface:{getInjectScripts:this.init.yieldGetInjectScripts(this.init.config,this.init.sjconfig,this.init.prefix,this.cookieJar,this.init.codecEncode,this.init.codecDecode),codecEncode:this.init.codecEncode,codecDecode:this.init.codecDecode}};this.client=new i.bw(this.global,{context:s,transport:this.transport,sendSetCookie:async(e,t)=>{await this.transport.sendSetCookie(e,t)},shouldBlockMessageEvent:()=>!1,hookSubcontext:e=>new h(e,{...this.init,cookies:this.cookieJar.dump()}).client,initHeaders:this.init.initHeaders,history:this.init.history});let n={window:this.global.window,client:this.client,isTopLevel:r};o&&i.Cx.dispatch(o.hooks.init.pre,n,{}),this.client.hook(),o&&i.Cx.dispatch(o.hooks.init.post,n,{})}}})(),$scramjetController=r})();

// Swift+ Proxy AdBlocker & Shield (runs inside every proxied document and iframe)
(()=>{
  try {
    const g = globalThis;

    // 1. Defuse anti-adblock detection variables and stubs
    g.canRunAds = true;
    g.isAdBlockActive = false;
    g.adBlockDetected = false;
    g.adblock = false;
    g.google_ad_client = true;
    g.adsbygoogle = g.adsbygoogle || [];
    g.adsbygoogle.loaded = true;
    g.preroll_ad = null;
    g.vast_ad = null;

    // 2. Intercept window.open popunders/popups
    const origOpen = g.open;
    const AD_POP_KEYWORDS = [
      'adsterra', 'propeller', 'popads', 'popcash', 'exoclick', 'clickadu',
      'monetag', 'hilltopads', 'admaven', 'doubleclick', 'onclick', 'redirect',
      'bet', 'casino', 'dating', 'track', 'syndicate', 'deloton', 'clksite'
    ];
    function isAdPopup(u) {
      if (!u || u === 'about:blank') return true;
      const lower = String(u).toLowerCase();
      return AD_POP_KEYWORDS.some((k) => lower.includes(k));
    }
    g.open = function(url) {
      if (isAdPopup(url)) {
        return {
          closed: true,
          focus() {},
          blur() {},
          close() {},
          location: { href: 'about:blank' },
          document: { write() {}, open() {}, close() {} }
        };
      }
      return origOpen ? origOpen.apply(this, arguments) : null;
    };

    // 3. Prevent aggressive top navigation hijacking
    try {
      g.onbeforeunload = null;
    } catch (_) {}

    // 4. Inject cosmetic CSS to hide ad wrappers
    const injectCss = () => {
      if (!document.head && !document.documentElement) return;
      if (document.getElementById('swift-shield-style')) return;
      const style = document.createElement('style');
      style.id = 'swift-shield-style';
      style.textContent = `
        .adsbygoogle, [id*="ad-container"], [class*="ad-container"],
        [class*="ad_container"], [id*="ad_container"], [class*="ad-banner"],
        [class*="ad_banner"], [id*="ad-banner"], [id*="ad_banner"],
        [class*="popunder"], [id*="popunder"], [class*="adsterra"],
        [id*="adsterra"], [class*="propeller"], [id*="propeller"],
        [class*="monetag"], [id*="monetag"], [class*="clickadu"],
        [id*="clickadu"], [data-ad], [data-ads], .ad-wrapper, #ad-wrapper,
        iframe[src*="doubleclick"], iframe[src*="adsterra"],
        iframe[src*="propeller"], iframe[src*="popads"], iframe[src*="monetag"],
        iframe[src*="clickadu"] {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
          opacity: 0 !important;
          height: 0 !important;
          max-height: 0 !important;
          overflow: hidden !important;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    };

    // 5. Neutralize invisible click-jack traps over video players
    const neutralizeTraps = () => {
      try {
        const els = document.querySelectorAll('div, a, span');
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          if (el.tagName === 'VIDEO' || el.closest('video') || el.classList?.contains('jw-controls') || el.classList?.contains('vjs-control-bar')) continue;
          const s = window.getComputedStyle(el);
          if (!s) continue;
          const pos = s.position;
          const z = parseInt(s.zIndex, 10);
          const op = parseFloat(s.opacity);
          if ((pos === 'fixed' || pos === 'absolute') && z >= 999 && (op < 0.05 || s.backgroundColor === 'transparent' || s.visibility === 'hidden')) {
            const r = el.getBoundingClientRect();
            if (r.width >= window.innerWidth * 0.5 && r.height >= window.innerHeight * 0.5) {
              el.style.pointerEvents = 'none';
              el.remove();
            }
          }
        }
      } catch (_) {}
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => { injectCss(); neutralizeTraps(); });
    } else {
      injectCss();
      neutralizeTraps();
    }
    window.addEventListener('load', () => { injectCss(); neutralizeTraps(); });
    setInterval(neutralizeTraps, 1500);
  } catch (err) {
    console.warn('[Swift+ Shield]', err);
  }
})();
//# sourceMappingURL=controller.inject.js.map