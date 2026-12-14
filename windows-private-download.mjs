// Maintainer test runner only. This file and all test keys stay out of release assets.
import assert from 'node:assert/strict';
import {sign,verify,createHash} from 'node:crypto';
import {readFileSync,mkdirSync,createWriteStream,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const config=JSON.parse(readFileSync('release-config.json'));
const key=JSON.parse(process.env.OSTROW_TEST_READER_JSON||'null');
assert.ok(key&&key.client_email===process.env.OSTROW_TEST_READER_EMAIL);
assert.equal(key.client_email,'ostrow-update-tests@molten-gasket-513220-k3.iam.gserviceaccount.com');
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const seconds=Math.floor(Date.now()/1000);
const message=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iss:key.client_email,scope:'https://www.googleapis.com/auth/drive.readonly',aud:'https://oauth2.googleapis.com/token',iat:seconds,exp:seconds+600});
const assertion=message+'.'+sign('RSA-SHA256',Buffer.from(message),key.private_key).toString('base64url');
const authorization=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(20000)});
assert.equal(authorization.status,200,'Test identity authorization failed');
const credentials=await authorization.json();assert.equal(credentials.token_type.toLowerCase(),'bearer');assert.ok(credentials.expires_in<=3600);
const file=id=>{assert.match(id,/^[a-zA-Z0-9_-]{10,180}$/);return fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`,{redirect:'error',headers:{Authorization:'Bearer '+credentials.access_token},signal:AbortSignal.timeout(240000)});};
const manifestResponse=await file(config.manifestFileId);assert.equal(manifestResponse.status,200,'Private manifest access denied');
let size=0;const chunks=[];for await(const chunk of manifestResponse.body){size+=chunk.length;assert.ok(size<20000);chunks.push(chunk);}
const envelope=JSON.parse(Buffer.concat(chunks));const payload=Buffer.from(envelope.payload,'base64');
assert.ok(verify(null,payload,config.publicKey,Buffer.from(envelope.signature,'base64')),'Manifest signature did not match');
const release=JSON.parse(payload);
assert.equal(release.schema,2);assert.equal(release.appId,config.appId);assert.equal(release.feedId,config.feedId);assert.equal(release.manifestFileId,config.manifestFileId);
assert.equal(release.version,'0.2.1');assert.equal(release.platform,'win32');assert.equal(release.arch,'x64');assert.equal(release.installerFileId,'1cyIa3jdJE38V8VLFxMbTFluaKFp-MAAY');
assert.equal(release.size,122196585);assert.equal(release.sha256,'c553e7b4af6abea35265629ddb735c9a88898c1b7dc221073ac731c2108a1e6a');
mkdirSync('candidate',{recursive:true});
async function download(responsePromise,name,size,expectedHash){
 const response=await responsePromise;assert.equal(response.status,200,'Candidate download unavailable');
 const hash=createHash('sha256');let received=0;const temporary=join('candidate',name+'.part');
 const guard=new Transform({transform(chunk,encoding,callback){received+=chunk.length;if(received>size)return callback(Error('Invalid installer size'));hash.update(chunk);callback(null,chunk);}});
 try{await pipeline(Readable.fromWeb(response.body),guard,createWriteStream(temporary,{flags:'wx'}));assert.equal(received,size);assert.equal(hash.digest('hex'),expectedHash);renameSync(temporary,join('candidate',name));}
 finally{rmSync(temporary,{force:true});}
 console.log('Verified candidate '+name);
}
await download(file(release.installerFileId),'Ostrow-Clan-Setup-0.2.1.exe',release.size,release.sha256);
await download(file('1Xj63yWQcFTGoNje7O0cvM__yTT8hdYmm'),'Ostrow-Clan-Setup-0.2.0.exe',122196570,'630cb21965aee1cf9a39c169c1b4dab7d794f2918b02277e5a4201ec708e0ada');
await download(fetch('https://github.com/PresidentBusiness14/ostrow-clan-releases/releases/download/v0.1.3/Ostrow-Clan-Setup-0.1.3.exe',{signal:AbortSignal.timeout(240000)}),'Ostrow-Clan-Setup-0.1.3.exe',122190830,'ddfaf8815b6a7b76b1bd1c208ae41de8f37a5df4001c6890df9ecbf8d1cdf3fc');
console.log('Authenticated private candidates and signed release metadata verified.');
