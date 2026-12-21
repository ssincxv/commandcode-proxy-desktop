import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkUpdate, downloadUpdate, releasesUrl, selectUpdate } from '../main/updates.mjs';
import { chineseError } from '../renderer/errors.mjs';

const body=Buffer.from('fixture installer');
const digest=createHash('sha256').update(body).digest('hex');
const release={tag_name:'v1.10.0',assets:[{name:'CommandCode-Proxy-Setup-1.10.0.exe',
  browser_download_url:`${releasesUrl}/download/v1.10.0/CommandCode-Proxy-Setup-1.10.0.exe`,size:body.length,digest:`sha256:${digest}`}]};

test('property: update transport failures stay attributed to GitHub without sending cookies',async()=>{
  for(const failure of [new Error('net::ERR_PROXY_CONNECTION_FAILED'),new TypeError('fetch failed'),new DOMException('timed out','TimeoutError')]){
    await assert.rejects(checkUpdate('1.9.0',async (url,options)=>{
      assert.equal(new URL(url).origin,'https://api.github.com');
      assert.equal(options.credentials,'omit');
      assert.equal(options.signal.aborted,false);
      throw failure;
    }),error=>chineseError(error).includes('无法连接 GitHub') && error.cause===failure);
  }
});

test('updates only select newer stable versions with a verifiable installer from this repository',()=>{
  for(const version of ['0.99.99','1.9.99','1.9.0'])assert.equal(selectUpdate(release,version).version,'1.10.0');
  for(const version of ['1.10.0','1.10.1','1.11.0','2.0.0'])assert.equal(selectUpdate(release,version),null);
  for(const overrides of [{draft:true},{prerelease:true},{tag_name:'v2.0.0-beta.1'}])assert.equal(selectUpdate({...release,...overrides},'1.9.0'),null);
  for(const asset of [{digest:null},{size:0},{browser_download_url:'https://example.org/setup.exe'}])
    assert.throws(()=>selectUpdate({...release,assets:[{...release.assets[0],...asset}]},'1.9.0'),/没有可校验/);
});

test('property: GitHub rate limiting and other rejections retain their update-specific message',async()=>{
  for(const status of [401,403,404,429,500,503])for(const remaining of [undefined,'0','2'])for(const retryAfter of [undefined,'60']){
    const headers={};
    if(remaining!==undefined)headers['x-ratelimit-remaining']=remaining;
    if(retryAfter!==undefined)headers['retry-after']=retryAfter;
    const limited=status===429||(status===403&&(remaining==='0'||retryAfter!==undefined));
    await assert.rejects(checkUpdate('1.9.0',async()=>new Response(null,{status,headers})),error=>{
      const message=chineseError(error);
      return message.includes(limited?'GitHub 更新查询次数暂已用完':`响应代码 ${status}`)&&message.includes('GitHub 发布页');
    });
  }
});

test('update download accepts exact bytes and cleans up rejected installers',async context=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'cc-update-test-'));
  context.after(()=>rm(directory,{recursive:true,force:true}));
  let download=body;
  context.mock.method(globalThis,'fetch',async url=>{
    if(url==='https://api.github.com/repos/ssincxv/commandcode-proxy-desktop/releases/latest')return Response.json(release);
    assert.equal(url,release.assets[0].browser_download_url);
    return new Response(download);
  });
  const update=await checkUpdate('1.9.0');
  assert.deepEqual(await readFile(await downloadUpdate(update,directory)),body);
  const before=await readdir(directory);
  for(const invalid of [Buffer.alloc(body.length),body.subarray(1),Buffer.concat([body,body])]){
    download=invalid;
    await assert.rejects(downloadUpdate(update,directory),/校验失败|大小/);
    assert.deepEqual(await readdir(directory),before);
  }
});

test('property: invalid release bodies and interrupted transfers cannot report latest', async context=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'cc-update-body-'));
  context.after(()=>rm(directory,{recursive:true,force:true}));
  for(const payload of [null,{},[],{tag_name:'bad'},{tag_name:['v1.0.0']},{tag_name:'v2.0.0',draft:true}])
    await assert.rejects(checkUpdate('1.9.0',async()=>Response.json(payload)),/GitHub/);
  for(const failure of [new TypeError('network'),new DOMException('timed out','TimeoutError')]){
    const broken=async()=>new Response(new ReadableStream({start(controller){controller.error(failure);}}));
    await assert.rejects(checkUpdate('1.9.0',broken),error=>chineseError(error).includes('GitHub'));
    await assert.rejects(downloadUpdate(selectUpdate(release,'1.9.0'),directory,broken),error=>chineseError(error).includes('GitHub'));
    assert.deepEqual(await readdir(directory),[]);
  }
});
