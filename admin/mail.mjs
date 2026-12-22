// Sends the sender test from the admin site, straight to the mail server over TLS (port 465).
// open({host,port}) returns {readable,writable,close()}. Problems carry a code: refused, unreachable or rejected.
const enc=new TextEncoder(),dec=new TextDecoder();
const base64=text=>{let s='';for(const b of enc.encode(text))s+=String.fromCharCode(b);return btoa(s)};
const problem=code=>Object.assign(new Error(code),{code});
const encoded=text=>/^[\x20-\x7e]*$/.test(text)?text:'=?utf-8?B?'+base64(text)+'?=';
export const fromName=name=>/^[\x20-\x7e]*$/.test(name)?'"'+name.replace(/["\\]/g,'')+'"':encoded(name);

export async function sendMail({address,password,host,name},{to,subject,text},open,{wait=20_000,now=new Date()}={}){
 let wire,timer;
 const slow=new Promise((_,no)=>{timer=setTimeout(()=>no(problem('unreachable')),wait)});slow.catch(()=>{});
 const work=(async()=>{
  wire=await open({host,port:465});
  const reader=wire.readable.getReader(),writer=wire.writable.getWriter();let buffer='';
  const reply=async()=>{
   for(;;){
    const end=buffer.indexOf('\n');
    if(end>=0){const line=buffer.slice(0,end).replace(/\r$/,'');buffer=buffer.slice(end+1);if(!/^\d{3}/.test(line))throw problem('unreachable');if(line[3]!=='-')return Number(line.slice(0,3));continue}
    if(buffer.length>65_536)throw problem('unreachable');
    const {value,done}=await reader.read();if(done)throw problem('unreachable');buffer+=dec.decode(value,{stream:true});
   }
  };
  const say=async(line,want,code)=>{if(line!==null)await writer.write(enc.encode(line+'\r\n'));if(await reply()!==want)throw problem(code)};
  await say(null,220,'unreachable');await say('EHLO [127.0.0.1]',250,'unreachable');
  await say('AUTH PLAIN '+base64('\0'+address+'\0'+password),235,'refused');
  await say('MAIL FROM:<'+address+'>',250,'rejected');await say('RCPT TO:<'+to+'>',250,'rejected');await say('DATA',354,'rejected');
  const body=base64(text).match(/.{1,76}/g).join('\r\n');
  await say(['From: '+fromName(name)+' <'+address+'>','To: '+to,'Subject: '+encoded(subject),'Date: '+now.toUTCString().replace('GMT','+0000'),
   'Message-ID: <'+crypto.randomUUID()+'@'+address.split('@').pop()+'>','MIME-Version: 1.0','Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: base64','',body,'.'].join('\r\n'),250,'rejected');
  await writer.write(enc.encode('QUIT\r\n')).catch(()=>{});
 })();
 try{await Promise.race([work,slow])}
 catch(e){throw ['refused','unreachable','rejected'].includes(e?.code)?e:problem('unreachable')}
 finally{clearTimeout(timer);work.catch(()=>{});try{await wire?.close()}catch{}}
}
