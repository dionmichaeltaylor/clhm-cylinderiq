// Reads .xlsx and .csv lists, and writes an .xlsx, without sending the file anywhere or needing a library.
'use strict';
globalThis.Sheet=(()=>{
 const dec=new TextDecoder(),enc=new TextEncoder();
 const xml=t=>t.replace(/&(#x?[\da-f]+|\w+);/gi,(all,k)=>k[0]==='#'?String.fromCodePoint(k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):+k.slice(1)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[k]??all).replace(/_x000[dD]_/g,'');
 const attr=(tag,name)=>{const m=new RegExp('(?:^|\\s)(?:\\w+:)?'+name+'="([^"]*)"').exec(tag);return m?xml(m[1]):''};
 const texts=t=>[...t.replace(/<(?:\w+:)?rPh[\s>][\s\S]*?<\/(?:\w+:)?rPh>/g,'').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m=>xml(m[1])).join('');
 async function unzip(bytes){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);let end=bytes.length-22;
  while(end>=0&&v.getUint32(end,true)!==0x06054b50)end--;if(end<0)throw Error('That file could not be read. Save it as .xlsx and try again.');
  const files={};let p=v.getUint32(end+16,true);
  for(let i=v.getUint16(end+10,true);i>0;i--){
   const how=v.getUint16(p+10,true),size=v.getUint32(p+20,true),n=v.getUint16(p+28,true),at=v.getUint32(p+42,true),name=dec.decode(bytes.subarray(p+46,p+46+n));
   const start=at+30+v.getUint16(at+26,true)+v.getUint16(at+28,true),data=bytes.subarray(start,start+size);
   files[name]=async()=>dec.decode(how===0?data:await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
   p+=46+n+v.getUint16(p+30,true)+v.getUint16(p+32,true);
  }
  return files;
 }
 const column=ref=>{let n=0;for(const c of ref.replace(/[^A-Z]/g,''))n=n*26+c.charCodeAt(0)-64;return n-1};
 async function xlsx(bytes){
  const files=await unzip(bytes),read=async n=>files[n]?files[n]():'';
  const strings=[...(await read('xl/sharedStrings.xml')).matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>|<(?:\w+:)?si\/>/g)].map(m=>texts(m[1]??''));
  const links=Object.fromEntries([...(await read('xl/_rels/workbook.xml.rels')).matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)].map(m=>[attr(m[0],'Id'),attr(m[0],'Target')]));
  const out=[];
  for(const m of (await read('xl/workbook.xml')).matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)){
   const target=links[attr(m[0],'id')]??'',page=await read(target[0]==='/'?target.slice(1):'xl/'+target),rows=[];
   for(const r of page.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/(?:\w+:)?row>/g)){
    const row=[];
    for(const c of r[1].matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)){
     const type=attr(c[1]??'','t'),ref=attr(c[1]??'','r'),i=ref?column(ref):row.length,raw=/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(c[2]??'')?.[1];
     if(i<0||i>300)continue;
     const value=type==='inlineStr'?texts(c[2]??''):raw===undefined||type==='e'?'':type==='s'?strings[+raw]??'':type===''||type==='n'?(Number.isFinite(+raw)?String(+raw):raw):xml(raw);
     while(row.length<i)row.push('');row[i]=value.replace(/\s+/g,' ').trim();
    }
    if(row.some(Boolean))rows.push(row);
   }
   if(rows.length)out.push({name:attr(m[0],'name').trim(),rows});
  }
  return out;
 }
 function csv(text){
  text=text.replace(/^\uFEFF/,'');const line=text.split('\n',1)[0],by=['\t',';',','].sort((a,b)=>line.split(b).length-line.split(a).length)[0],rows=[];let row=[],cell='',quoted=false;
  const push=()=>{row.push(cell.replace(/\s+/g,' ').trim());cell=''},next=()=>{push();if(row.some(Boolean))rows.push(row);row=[]};
  for(let i=0;i<text.length;i++){const c=text[i];
   if(quoted){if(c!=='"')cell+=c;else if(text[i+1]==='"'){cell+='"';i++}else quoted=false}
   else if(c==='"'&&!cell)quoted=true;else if(c===by)push();else if(c==='\n')next();else cell+=c}
  next();return rows.length?[{name:'List',rows}]:[];
 }
 async function read(bytes){
  if(bytes[0]===0xD0&&bytes[1]===0xCF)throw Error('That is an old .xls file, or it has a password. Open it in Excel, save it as .xlsx, then try again.');
  if(bytes[0]===0x50&&bytes[1]===0x4B)return xlsx(bytes);
  if(dec.decode(bytes.subarray(0,5))==='%PDF-')throw Error('A PDF can’t be read here. Use an Excel or CSV file.');
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{text=new TextDecoder('windows-1252').decode(bytes)}
  return csv(text);
 }

 /* Which column is which. Headings are matched in English and French. */
 const WORDS={customer:'customer client company compagnie customername',unit:'unit unitnumber unitno units unite equipment equipement equip asset assetnumber equipmentid',alt:'otherunit otherunitnumber altunit autreunite',
  make:'make manufacturer fabricant brand marque mfr oem',model:'model modele machine',serial:'serial serialnumber serialno serialnum sn serie noserie noserial numerodeserie vin pin',
  year:'year annee yearmanufactured',type:'type typeofmachine machinetype description category categorie equipmentclass class descriptioninellipse',place:'location lieu emplacement place',notes:'notes note comments comment remarks remarques'};
 const plain=t=>String(t??'').normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
 const FIELD=Object.fromEntries(Object.entries(WORDS).flatMap(([k,w])=>w.split(' ').map(x=>[x,k])));
 function columns(rows){
  let head=0,best=0;
  rows.slice(0,25).forEach((r,i)=>{const seen=new Set(r.map(c=>FIELD[plain(c)]).filter(Boolean)),n=seen.size+(r.some(c=>/unit(no|number|s)?$/.test(plain(c)))||seen.has('unit')?1:0);if(n>best){best=n;head=i}});
  if(best<2)return {head:-1,map:[]};
  const used=new Set(),map=rows[head].map(c=>{if(/^extra:/i.test(c))return 'extra';const k=FIELD[plain(c)];if(!k||used.has(k))return '';used.add(k);return k});
  // "Mine Unit" and "Shop Unit #" are both unit numbers. The last one is the shop's own.
  if(!used.has('unit'))rows[head].map((c,i)=>/unit(no|number)?$/.test(plain(c))?i:-1).filter(i=>i>=0).slice(-2).reverse().forEach((i,n)=>{map[i]=n?'alt':'unit'});
  return {head,map};
 }
 const isWord=t=>!!FIELD[plain(t)];

 const CRC=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xEDB88320^(n>>>1):n>>>1;return n>>>0});
 const crc=b=>{let c=~0;for(const x of b)c=CRC[(c^x)&255]^(c>>>8);return ~c>>>0};
 function zip(files){
  const parts=[],index=[];let at=0;
  const u=(...v)=>{const b=new Uint8Array(v.reduce((n,[s])=>n+s,0)),d=new DataView(b.buffer);let p=0;for(const [s,x] of v){s===2?d.setUint16(p,x,true):d.setUint32(p,x,true);p+=s}return b};
  for(const [name,text] of Object.entries(files)){
   const n=enc.encode(name),b=enc.encode(text),same=[[2,20],[2,0x800],[2,0],[2,0],[2,0x5C21],[4,crc(b)],[4,b.length],[4,b.length],[2,n.length],[2,0]];
   parts.push(u([4,0x04034b50],...same),n,b);index.push(u([4,0x02014b50],[2,20],...same,[2,0],[2,0],[2,0],[4,0],[4,at]),n);at+=30+n.length+b.length;
  }
  const size=index.reduce((s,b)=>s+b.length,0),count=Object.keys(files).length;
  return new Blob([...parts,...index,u([4,0x06054b50],[2,0],[2,0],[2,count],[2,count],[4,size],[4,at],[2,0])],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 }
 // Every cell is saved as text, so Excel cannot turn 10-012 into a date or drop the zeros from 08218.
 function write(rows){
  const safe=t=>String(t??'').replace(/[&<>"]/g,c=>'&#'+c.charCodeAt(0)+';'),H='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',M='http://schemas.openxmlformats.org/',S='xmlns="'+M+'spreadsheetml/2006/main"',T='application/vnd.openxmlformats-officedocument.spreadsheetml.',R=M+'officeDocument/2006/relationships';
  return zip({
   '[Content_Types].xml':H+'<Types xmlns="'+M+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="'+T+'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+T+'worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="'+T+'styles+xml"/></Types>',
   '_rels/.rels':H+'<Relationships xmlns="'+M+'package/2006/relationships"><Relationship Id="r1" Type="'+R+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
   'xl/_rels/workbook.xml.rels':H+'<Relationships xmlns="'+M+'package/2006/relationships"><Relationship Id="r1" Type="'+R+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="'+R+'/styles" Target="styles.xml"/></Relationships>',
   'xl/workbook.xml':H+'<workbook '+S+' xmlns:r="'+R+'"><sheets><sheet name="Machines" sheetId="1" r:id="r1"/></sheets></workbook>',
   'xl/styles.xml':H+'<styleSheet '+S+'><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf numFmtId="49" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>',
   'xl/worksheets/sheet1.xml':H+'<worksheet '+S+'><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="60" width="19" style="1" customWidth="1"/></cols><sheetData>'+rows.map((r,i)=>'<row>'+r.map(c=>'<c t="inlineStr" s="'+(i?1:2)+'"><is><t xml:space="preserve">'+safe(c)+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>'
  });
 }
 return {read,columns,isWord,write,plain};
})();
