const {mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {execFileSync}=require('node:child_process');
for(const qa of ['','1']){
  const dir=mkdtempSync(join(tmpdir(),'kn-test-'));
  try{
    execFileSync(process.execPath,[join(__dirname,'browser-test.cjs'),dir],{
      stdio:'inherit',env:{...process.env,KN_RELEASE_QA:qa}
    });
  }finally{
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}
