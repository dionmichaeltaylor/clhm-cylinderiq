// Cloudflare entry point. One Durable Object holds the shop's list, so changes never race each other.
import {connect} from 'cloudflare:sockets';
import {sendMail} from './mail.mjs';
import {createShop} from './shop.mjs';
const open=({host,port})=>connect({hostname:host,port},{secureTransport:'on',allowHalfOpen:false});
export class Shop{
 constructor(ctx,env){
  const sql=ctx.storage.sql,plain=v=>v instanceof Uint8Array?v.slice().buffer:v;
  this.handle=createShop({db:{all:(q,...v)=>sql.exec(q,...v.map(plain)).toArray(),tx:fn=>ctx.storage.transactionSync(fn)},setupCode:String(env.SETUP_CODE??'').trim(),mail:(account,message)=>sendMail(account,message,open),web:(url,init)=>fetch(url,init)});
 }
 fetch(request){return this.handle(request)}
}
export default {
 fetch(request,env){
  if(new URL(request.url).pathname.startsWith('/v1/'))return env.SHOP.get(env.SHOP.idFromName('shop')).fetch(request);
  return env.ASSETS.fetch(request);
 }
};
