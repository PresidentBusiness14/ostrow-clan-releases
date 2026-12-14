// Run only in a disposable Windows test machine. Never point this at a household's live profile.
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {_electron} from 'playwright';

const scenario=process.argv[2],args=process.argv.slice(3);
if(process.platform!=='win32'||!['upgrade','fresh'].includes(scenario))throw Error('Use a disposable Windows test machine.');
const os=execFileSync('powershell.exe',['-NoProfile','-Command','(Get-CimInstance Win32_OperatingSystem).Caption'],{encoding:'utf8'}).trim();
const windows11=/Windows 11/.test(os);
if(!windows11&&!(process.env.CI==='true'&&args.includes('--allow-server')))throw Error('Windows 11 is required. Server CI is preliminary only.');
if(process.env.CI!=='true'&&!args.includes('--disposable-windows11'))throw Error('Explicit disposable-test acknowledgement required.');
const key=process.env.OSTROW_TEST_READER_JSON;
if(!key)throw Error('Provide the restricted test reader credential as OSTROW_TEST_READER_JSON, never a household credential.');
const expectedEmail=process.env.OSTROW_TEST_READER_EMAIL;
assert.ok(expectedEmail);assert.equal(JSON.parse(key).client_email,expectedEmail);
const root=resolve(process.env.OSTROW_PRIVATE_CANDIDATES||'candidate');
const profile=join(process.env.APPDATA,'Household Finance');
if(existsSync(join(profile,'household.sqlite'))||existsSync(join(profile,'ostrow-clan-setup.bin')))throw Error('A profile already exists. Refusing to alter it. Use a fresh test VM.');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
function install(file){execFileSync('powershell.exe',['-NoProfile','-Command',
  '$p=Start-Process -FilePath $env:OSTROW_CI_INSTALLER -ArgumentList @("/S","--updated") -PassThru; if (-not $p.WaitForExit(120000) -or $p.ExitCode -ne 0) { throw "Installer failed" }'],
  {env:{...process.env,OSTROW_CI_INSTALLER:file},stdio:'pipe',timeout:150000});}
function executable(){return execFileSync('powershell.exe',['-NoProfile','-Command',
  "Get-ChildItem ($env:LOCALAPPDATA+'\\Programs') -Filter 'Ostrow Clan.exe' -Recurse | Select-Object -First 1 -ExpandProperty FullName"],{encoding:'utf8'}).trim();}
let app, page;
async function open(){app=await _electron.launch({executablePath:executable(),timeout:60000});page=await app.firstWindow();}
async function close(){if(app){await app.close();app=null;}}
async function state(){await page.waitForURL('http://127.0.0.1:*/**',{timeout:45000});return page.evaluate(async()=>{const response=await fetch('/api/state');if(!response.ok)throw Error('State unavailable');return response.json();});}
const fields=['plans','budgets','periodBudgets','categories','rules','transactions','accounts','planTypes'];
const financial=state=>Object.fromEntries(fields.map(field=>[field,state[field]]));
const databaseSnapshot=directory=>{const db=new DatabaseSync(join(directory,'household.sqlite'),{readOnly:true});try{return {
 content:db.prepare('SELECT content FROM household_preview WHERE id=1').get().content,
 settings:db.prepare('SELECT key,value FROM household_settings ORDER BY key').all().map(row=>({...row}))};}finally{db.close();}};
async function writeFixture(){
 await page.waitForURL('file:///**/setup.html',{timeout:30000});
 return app.evaluate(({app,safeStorage},{key})=>{
  const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
  const fs=req('node:fs'),path=req('node:path'),{DatabaseSync}=req('node:sqlite');
  const {emptyState,initializeSpending}=req(path.join(app.getAppPath(),'src/sample.mjs'));
  const {initializePlans}=req(path.join(app.getAppPath(),'src/plans.mjs'));
  const dir=app.getPath('userData'),encrypt=value=>safeStorage.encryptString(JSON.stringify(value)).toString('base64');
  const setup={google:{url:'https://docs.google.com/spreadsheets/d/syntheticWindowsOnly9876543210/edit',key},plaid:{client_id:'a'.repeat(24),secret:'b'.repeat(30)}};
  fs.writeFileSync(path.join(dir,'ostrow-clan-setup.bin'),encrypt(setup));
  fs.writeFileSync(path.join(dir,'fixture-reader.bin'),encrypt({fixture:'encrypted-file-preservation'}));
  const data=initializeSpending(initializePlans({...emptyState('household'),onboardingComplete:true,onboardingTourComplete:true}));
  data.categories[0].name='My saved category';
  data.budgets=[{categoryId:'mortgage',month:'2026-12',cents:123456}];
  data.plans=[{id:'existing-plan',name:'My saved project',type:'house',priority:'priority',cost:65432,reserved:12345,status:'saving',date:'',notes:'Keep my notes',revision:9,
   advanced:{enabled:true,stage:'initial',tasks:[{id:'existing-task',title:'Keep my task',done:false,deadline:'',visibleStage:'all',advanceTo:''}],costItems:[]}}];
  data.accounts=[{id:'plaid:fictional:checking',name:'Checking',nickname:'Keep my nickname',type:'checking',balance:125000}];
  data.transactions=[{id:'saved-transaction',date:'2026-12-01',merchant:'Fictional merchant',amount:-1234,accountId:data.accounts[0].id,categoryId:'mortgage',kind:'purchase'}];
  data.rules=[{key:'fictional merchant',merchant:'Fictional merchant',categoryId:'mortgage'}];
  const db=new DatabaseSync(path.join(dir,'household.sqlite'));
  db.exec('CREATE TABLE household_preview(id INTEGER PRIMARY KEY,content TEXT NOT NULL); CREATE TABLE household_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  db.prepare('INSERT INTO household_preview VALUES(1,?)').run(JSON.stringify(data));
  db.prepare('INSERT INTO household_settings VALUES(?,?)').run('plaid.items',JSON.stringify(encrypt([{id:'fictional',token:'fictional-token-no-real-account',cursor:'fictional-cursor'}])));
  db.close();
  const source=path.join(app.getPath('documents'),'Ostrow Clan','Customize with Codex');
  fs.appendFileSync(path.join(source,'public/styles.css'),'\n/* preserved private upgrade fixture */\n');
  return {dir,source};
 },{key});
}
try{
 if(scenario==='fresh'){
  install(join(root,'Ostrow-Clan-Setup-0.2.1.exe'));await open();
  await page.waitForURL('file:///**/setup.html',{timeout:30000});
  const password=randomUUID();
  await app.evaluate(async({app},{key,password})=>{
   const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
   const fs=req('node:fs'),path=req('node:path');const {sealSetup,setupFilename}=req(path.join(app.getAppPath(),'desktop/setup-bundle.mjs'));
   const bundle=await sealSetup({google:{url:'https://docs.google.com/spreadsheets/d/syntheticWindowsOnly9876543210/edit',key},plaid:null},password);
   fs.writeFileSync(path.join(path.dirname(process.execPath),setupFilename),bundle);
  },{key,password});
  await close();await open();await page.getByLabel('Setup password').fill(password);await page.getByRole('button',{name:'Continue',exact:true}).click();
  const fresh=await state();assert.equal(fresh.sheets.connected,true);assert.equal(fresh.accounts.length,0);assert.equal(fresh.transactions.length,0);assert.equal(fresh.budgets.length,0);assert.equal(fresh.plans.length,0);
  writeFileSync('windows-private-fresh.json',JSON.stringify({os,windows11,freshInstall:true,encryptedSetupFlow:true,emptyProfile:true,workbookProvisioned:true},null,2));
 }else{
  const baseline=join(root,'Ostrow-Clan-Setup-0.1.3.exe');assert.equal(digest(baseline),'ddfaf8815b6a7b76b1bd1c208ae41de8f37a5df4001c6890df9ecbf8d1cdf3fc');
  install(baseline);await open();const location=await writeFixture();await close();await open();
  const before=financial(await state());assert.equal((await state()).bank.connected,1);
  const saved=databaseSnapshot(location.dir),protectedHash=digest(join(location.dir,'ostrow-clan-setup.bin')),extraHash=digest(join(location.dir,'fixture-reader.bin')),styleHash=digest(join(location.source,'public/styles.css'));
  await close();install(join(root,'Ostrow-Clan-Setup-0.2.0.exe'));await open();
  assert.equal(await app.evaluate(({app})=>app.getVersion()),'0.2.0');assert.deepEqual(financial(await state()),before);
  await page.getByRole('link',{name:'Settings',exact:true}).click();await page.getByRole('heading',{name:'App updates',exact:true}).waitFor();
  await page.getByRole('button',{name:'Check for updates',exact:true}).click();
  await page.waitForFunction(async()=>['available','ready','error'].includes((await window.householdDesktop.updateInfo()).update.phase),null,{timeout:45000});
  let info=await page.evaluate(()=>window.householdDesktop.updateInfo());console.log('Update check result '+JSON.stringify(info));assert.notEqual(info.update.phase,'error','Private check failed');assert.equal(info.update.version,'0.2.1');
  if(info.update.phase!=='ready')await page.getByRole('button',{name:'Download update',exact:true}).click();
  await page.getByRole('button',{name:'Restart and install',exact:true}).waitFor({timeout:180000});
  await app.evaluate(({dialog})=>{const original=dialog.showMessageBox;dialog.showMessageBox=async(...args)=>{
   const options=args.at(-1);if(options.message==='Install the official update?')return {response:1,checkboxChecked:false};return original(...args);
  };});
  await page.getByRole('button',{name:'Restart and install',exact:true}).click();app=null;
  let acknowledged=false;
  for(let n=0;n<180;n++){try{const result=JSON.parse(readFileSync(join(location.dir,'updates','install-status.json')));if(result.phase==='failed')throw Error('Installer helper failed');if(result.phase==='complete'){assert.equal(result.version,'0.2.1');assert.match(result.id,/^[a-f0-9-]{36}$/);acknowledged=true;break;}}catch(error){if(error.message==='Installer helper failed')throw error;}await sleep(1000);}
  assert.equal(acknowledged,true,'Updated app did not acknowledge its version and attempt');
  const visible=execFileSync('powershell.exe',['-NoProfile','-Command',"Get-Process -Name 'Ostrow Clan' | Where-Object MainWindowHandle -ne 0 | Select-Object -ExpandProperty Id"],{encoding:'utf8'}).trim();assert.ok(visible);
  spawnSync('taskkill.exe',['/F','/IM','Ostrow Clan.exe'],{stdio:'ignore'});await sleep(1000);await open();
  assert.equal(await app.evaluate(({app})=>app.getVersion()),'0.2.1');assert.deepEqual(financial(await state()),before);assert.equal((await state()).bank.connected,1);assert.equal((await state()).sheets.connected,true);
  assert.deepEqual(databaseSnapshot(location.dir),saved);assert.equal(digest(join(location.dir,'ostrow-clan-setup.bin')),protectedHash);assert.equal(digest(join(location.source,'public/styles.css')),styleHash);
  const backups=readdirSync(join(location.dir,'backups')).filter(name=>name.startsWith('before-0.2.1'));
  assert.ok(backups.length>=1);
  for(const name of backups){const backup=join(location.dir,'backups',name),manifest=JSON.parse(readFileSync(join(backup,'manifest.json')));for(const [file,hash]of Object.entries(manifest.files))assert.equal(digest(join(backup,file)),hash);assert.deepEqual(databaseSnapshot(backup),saved);assert.equal(digest(join(backup,'ostrow-clan-setup.bin')),protectedHash);assert.equal(digest(join(backup,'fixture-reader.bin')),extraHash);}
  await page.getByRole('link',{name:'Settings',exact:true}).click();await page.screenshot({path:'windows-private-settings.png'});
  writeFileSync('windows-private-upgrade.json',JSON.stringify({os,windows11,baseline:'0.1.3',migration:'0.2.0',target:'0.2.1',actualSettingsUpdate:true,authenticatedDriveDownloads:true,profileAndConnectionsPreserved:true,backupVerified:true,automaticReopenAcknowledged:true,modifiedSourcePreserved:true},null,2));
 }
}catch(error){
 if(page&&!page.isClosed()){try{await page.screenshot({path:'windows-private-in-app-failure.png'});const info=await page.evaluate(()=>window.householdDesktop?.updateInfo());console.log('Update failure state '+JSON.stringify(info));}catch{}}
 throw error;
}finally{await close();spawnSync('taskkill.exe',['/F','/IM','Ostrow Clan.exe'],{stdio:'ignore'});}
