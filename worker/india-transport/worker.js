// Fixed destination, verified GitHub Actions OIDC; no credentials or payload logs.
import { connect } from 'cloudflare:sockets';
const DEST={hostname:'mail.rajasthan.gov.in',port:443};
const ISS='https://token.actions.githubusercontent.com';
const AUD='https://mail-ews-india-probe.answami99.workers.dev/ews-transport';
const REPO='answami99/Mail-System';
const CAP=16*1024*1024,QCAP=512*1024;
const ALLOWED=new Map([
 [REPO+'/.github/workflows/poll.yml@refs/heads/main',['refs/heads/main','schedule','workflow_dispatch']],
 [REPO+'/.github/workflows/initial.yml@refs/heads/main',['refs/heads/main','workflow_dispatch']],
 [REPO+'/.github/workflows/push.yml@refs/heads/main',['refs/heads/main','workflow_dispatch']],
 [REPO+'/.github/workflows/india-transport-smoke.yml@refs/heads/cloudflare-india-transport',['refs/heads/cloudflare-india-transport','push','workflow_dispatch']]
]);
// Verified public key from the GitHub JWKS endpoint, temporary fail-closed fallback.
const PINNED={"kty":"RSA","alg":"RS256","use":"sig","kid":"38826b17-6a30-5f9b-b169-8beb8202f723","n":"5Manmy-zwsk3wEftXNdKFZec4rSWENW4jTGevlvAcU9z3bgLBogQVvqYLtu9baVm2B3rfe5onadobq8po5UakJ0YsTiiEfXWdST7YI2Sdkvv-hOYMcZKYZ4dFvuSO1vQ2DgEkw_OZNiYI1S518MWEcNxnPU5u67zkawAGsLlmXNbOylgVfBRJrG8gj6scr-sBs4LaCa3kg5IuaCHe1pB-nSYHovGV_z0egE83C098FfwO1dNZBWeo4Obhb5Z-ZYFLJcZfngMY0zJnCVNmpHQWOgxfGikh3cwi4MYrFrbB4NTlxbrQ3bL-rGKR5X318veyDlo8Dyz2KWMobT4wB9U1Q","e":"AQAB"};
const PIN_UNTIL=Date.parse("2026-12-25T00:00:00Z");
let cached=null,expires=0;
function decode(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));}
function parse(s){return JSON.parse(new TextDecoder().decode(decode(s)));}
async function signingKey(kid){
  if(cached&&expires>Date.now()){const k=cached.find(v=>v.kid===kid);if(k)return k;}
  try {
    const r=await fetch(ISS+'/.well-known/jwks',{redirect:'error'});
    if(!r.ok)throw new Error('JWKS unavailable');
    const data=await r.json();
    if(!Array.isArray(data.keys))throw new Error('Invalid JWKS');
    cached=data.keys.filter(k=>k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));
    expires=Date.now()+300000;
    return cached.find(k=>k.kid===kid);
  } catch(error) {
    if(Date.now()<PIN_UNTIL&&kid===PINNED.kid)return PINNED;
    throw error;
  }
}
async function authStatus(request){
  const h=request.headers.get('Authorization')||'';
  if(h.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(h))return 403;
  try{
    const [a,b,c]=h.slice(7).split('.');const head=parse(a),claims=parse(b);
    const rule=ALLOWED.get(claims.workflow_ref),now=Math.floor(Date.now()/1000);
    if(head.alg!=='RS256'||typeof head.kid!=='string'||head.kid.length>160||claims.iss!==ISS||claims.aud!==AUD||String(claims.repository_id)!=='1412764182'||String(claims.repository_owner_id)!=='42414372'||claims.repository!==REPO||!rule||claims.ref!==rule[0]||!rule.slice(1).includes(claims.event_name)||!Number.isSafeInteger(claims.exp)||!Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.nbf)||claims.exp<=now||claims.iat>now+30||claims.nbf>now+30||claims.exp-claims.iat>600||claims.exp<=claims.iat)return 403;
    const jwk=await signingKey(head.kid);
    if(!jwk)return 403;
    const key=await crypto.subtle.importKey('jwk',{kty:'RSA',n:jwk.n,e:jwk.e,alg:'RS256',ext:true},{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(c),new TextEncoder().encode(a+'.'+b))?200:403;
  }catch{return 503;}
}
// Read-only, authorized test of the fixed Exchange endpoint.
async function socketProbe(secureTransport){
 let s,t; const started=Date.now();
 try {
  s=connect(DEST,{secureTransport,allowHalfOpen:false}); s.closed.catch(()=>{});
  await Promise.race([s.opened,new Promise((_,reject)=>t=setTimeout(()=>reject(new Error('timeout')),12000))]);
  return {connected:true,ms:Date.now()-started};
 }catch(e){return {connected:false,ms:Date.now()-started,error:e?.name==='Error'?'Error':'SocketError'};}
 finally{clearTimeout(t);try{s?.close().catch(()=>{});}catch{}}
}
async function httpProbe(){
 let t;const started=Date.now(),controller=new AbortController();
 try{t=setTimeout(()=>controller.abort(),12000);const r=await fetch('https://mail.rajasthan.gov.in/EWS/Exchange.asmx',{method:'HEAD',redirect:'manual',signal:controller.signal});return {http:r.status,ms:Date.now()-started};}
 catch{return {http:null,ms:Date.now()-started};}finally{clearTimeout(t);}
}
export default {
 async fetch(request,env,ctx){
  if(new URL(request.url).pathname!=='/ews-transport')return new Response('Not found',{status:404});
  if(request.method==='GET'&&request.headers.get('X-Connectivity-Check')==='1'){
   const status=await authStatus(request);if(status!==200)return new Response('Authorization unavailable',{status});
   const [raw,tls,http]=await Promise.all([socketProbe('off'),socketProbe('on'),httpProbe()]);
   return Response.json({raw,tls,http,ingress:request.cf?.colo||null});
  }
  if(request.method!=='GET'||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket required',{status:426});
  const status=await authStatus(request);
  if(status!==200)return new Response('Authorization unavailable',{status});
  let socket,timeout;
  try{
   socket=connect(DEST,{secureTransport:'off',allowHalfOpen:false});socket.closed.catch(()=>{});
   await Promise.race([socket.opened,new Promise((_,reject)=>timeout=setTimeout(()=>reject(new Error('timeout')),15000))]);
  }catch{try{await socket?.close();}catch{}return new Response('Exchange unavailable',{status:502});}finally{clearTimeout(timeout);}
  const [client,server]=Object.values(new WebSocketPair());server.binaryType='arraybuffer';server.accept();
  const writer=socket.writable.getWriter(),reader=socket.readable.getReader();
  let done=false,up=0,down=0,queued=0,chain=Promise.resolve();
  function close(code=1000){if(done)return;done=true;try{server.close(code);}catch{}socket.close().catch(()=>{});}
  server.addEventListener('message',ev=>{
   if(done)return;
   if(!(ev.data instanceof ArrayBuffer)){close(1003);return;}
   const n=ev.data.byteLength;up+=n;queued+=n;
   if(up>CAP||queued>QCAP){close(1009);return;}
   chain=chain.then(()=>{if(!done)return writer.write(new Uint8Array(ev.data));}).catch(()=>close(1011)).finally(()=>{queued-=n;});
  });
  server.addEventListener('close',()=>close());server.addEventListener('error',()=>close(1011));socket.closed.catch(()=>close(1011));
  ctx.waitUntil((async()=>{try{while(!done){const {value,done:eof}=await reader.read();if(eof)break;down+=value.byteLength;if(down>CAP){close(1009);break;}server.send(value);}close();}catch{close(1011);}})());
  return new Response(null,{status:101,webSocket:client});
 }
};
