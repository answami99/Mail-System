// Fixed-destination, mutually authorized transport for the Rajasthan mail bot.
// Mail traffic stays TLS-encrypted from Python to Exchange. No credentials or payload logging.
import { connect } from 'cloudflare:sockets';
const DEST={hostname:'mail.rajasthan.gov.in',port:443};
const BACKEND='https://private-email-bot.answami99.workers.dev/internal/jobs';
const CAP=16*1024*1024;
const QCAP=512*1024;
async function authorized(request) {
  const authorization=request.headers.get('Authorization')||'';
  if (!/^Bearer [A-Za-z0-9_-]{32,256}$/.test(authorization)) return false;
  try {
    // The existing authenticated jobs endpoint rejects this deliberately invalid restart
    // request before performing any cleanup, job discovery, or mailbox claim. No mutation.
    const response=await fetch(BACKEND,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{Authorization:authorization,'Content-Type':'application/json'},
      body:JSON.stringify({monitoring_generation:-1,force:false})});
    if(response.status!==200)return false;
    const b=await response.json();
    return b.slot===null && Array.isArray(b.jobs) && b.jobs.length===0 && b.paused!==true;
  } catch {return false;}
}
export default {
  async fetch(request,env,ctx) {
    if(new URL(request.url).pathname!=='/ews-transport')return new Response('Not found',{status:404});
    if(request.method!=='GET'||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket required',{status:426});
    if(!await authorized(request))return new Response('Forbidden',{status:403});
    let socket, timeout;
    try {
      socket=connect(DEST,{secureTransport:'off',allowHalfOpen:false});
      socket.closed.catch(()=>{});
      await Promise.race([socket.opened,new Promise((_,reject)=>timeout=setTimeout(()=>reject(new Error('timeout')),15000))]);
    }catch{
      try{await socket?.close();}catch{}
      return new Response('Exchange unavailable',{status:502});
    }finally{clearTimeout(timeout);}
    const [client,server]=Object.values(new WebSocketPair());
    server.binaryType='arraybuffer';
    server.accept();
    const writer=socket.writable.getWriter(),reader=socket.readable.getReader();
    let done=false, up=0,down=0,queued=0,chain=Promise.resolve();
    function close(code=1000) {
      if(done)return;done=true;
      try{server.close(code);}catch{}
      socket.close().catch(()=>{});
    }
    server.addEventListener('message',ev=>{
      if(done)return;
      if(!(ev.data instanceof ArrayBuffer)){close(1003);return;}
      const n=ev.data.byteLength;up+=n;queued+=n;
      if(up>CAP||queued>QCAP){close(1009);return;}
      chain=chain.then(()=>{if(!done)return writer.write(new Uint8Array(ev.data));})
        .catch(()=>close(1011)).finally(()=>{queued-=n;});
    });
    server.addEventListener('close',()=>close());
    server.addEventListener('error',()=>close(1011));
    socket.closed.catch(()=>close(1011));
    ctx.waitUntil((async()=>{
      try{
        while(!done){
          const {value,done:eof}=await reader.read();
          if(eof)break;
          down+=value.byteLength;
          if(down>CAP){close(1009);break;}
          server.send(value);
        }
        close();
      }catch{close(1011);}
    })());
    return new Response(null,{status:101,webSocket:client});
  }
};
