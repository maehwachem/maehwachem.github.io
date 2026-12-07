import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {extname,resolve} from 'node:path';

// Never print a matching value. A file and line number are enough to fix a finding.
export const credentialPatterns = [
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/g],
  ['OpenAI API key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{25,}|github_pat_[A-Za-z0-9_]{30,})/g],
  ['Google OAuth secret', /\bGOCSPX-[A-Za-z0-9_-]{20,}/g],
  ['Render API token', /\brnd_[A-Za-z0-9]{20,}/g],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----(?:\\n|\s)+[A-Za-z0-9+/=]{32,}/g]
];

export function findings(text){
  return credentialPatterns.flatMap(([kind,pattern])=>{
    pattern.lastIndex=0;
    return [...text.matchAll(pattern)].map(m=>({kind,line:text.slice(0,m.index).split('\n').length}));
  });
}

if(process.argv[1]&&resolve(process.argv[1])===resolve(new URL(import.meta.url).pathname)){
  const staged=process.argv.includes('--staged');
  const args=staged?['diff','--cached','--name-only','--diff-filter=ACMR','-z']:['ls-files','--cached','--others','--exclude-standard','-z'];
  const files=[...new Set(execFileSync('git',args,{encoding:'utf8'}).split('\0').filter(Boolean))];
  const textExtensions=new Set(['.html','.js','.mjs','.cjs','.ts','.tsx','.jsx','.json','.md','.yaml','.yml','.py','.sh','.txt','.env','.toml','.ini','.conf']);
  let count=0;
  for(const file of files){
    if(!textExtensions.has(extname(file))&&!/(^|\/)\.env(?:\.|$)/.test(file))continue;
    let bytes;
    try{bytes=staged?execFileSync('git',['show',':'+file],{maxBuffer:32*1024*1024}):readFileSync(file);}catch(_){continue;}
    if(bytes.subarray(0,8192).includes(0))continue;
    for(const hit of findings(bytes.toString('utf8'))){
      console.error(`${file}:${hit.line}: ${hit.kind} detected (value redacted)`);count++;
    }
  }
  if(count){console.error(`BLOCKED: ${count} credential-like value(s). Use empty placeholders or server environment variables.`);process.exitCode=1;}
  else console.log(`PASS: no supported credential patterns in ${staged?'staged':'tracked and new'} source files.`);
}
