// Cloudflare entry point. One Durable Object holds the shop's list, so changes never race each other.
import {createShop} from './shop.mjs';
export class Shop{
 constructor(ctx,env){
  const sql=ctx.storage.sql;
  this.handle=createShop({db:{all:(q,...v)=>sql.exec(q,...v).toArray(),tx:fn=>ctx.storage.transactionSync(fn)},setupCode:String(env.SETUP_CODE??'').trim()});
 }
 fetch(request){return this.handle(request)}
}
export default {
 fetch(request,env){
  if(new URL(request.url).pathname.startsWith('/v1/'))return env.SHOP.get(env.SHOP.idFromName('shop')).fetch(request);
  return env.ASSETS.fetch(request);
 }
};
