// Deploys the site. If the setup code was entered in the host's Build list, it is passed on to the site as a secret.
// The code itself is never printed.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const code=(process.env.SETUP_CODE||process.env.SECRET_CODE||'').trim(),args=['wrangler','deploy',...process.argv.slice(2)];
let dir,status=1;
try{
 if(code.length>=12){
  dir=mkdtempSync(join(tmpdir(),'release-'));const file=join(dir,'secrets.json');
  writeFileSync(file,JSON.stringify({SETUP_CODE:code}),{mode:0o600});args.push('--secrets-file',file);
  console.log('Setup code found. Passing it to the site.');
 }else console.log(code?'The setup code is too short. Use at least 12 characters.':'No SETUP_CODE in the Build list. The site keeps the one it has, if any.');
 status=spawnSync('npx',args,{stdio:'inherit'}).status??1;
}finally{if(dir)rmSync(dir,{recursive:true,force:true})}
process.exitCode=status;
