import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const releasesUrl='https://github.com/ssincxv/commandcode-proxy-desktop/releases';
const latestUrl='https://api.github.com/repos/ssincxv/commandcode-proxy-desktop/releases/latest';
const versionPattern=/^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/;
const maxBytes=512*1024*1024;

export function selectUpdate(release,currentVersion) {
  const current=versionPattern.exec(currentVersion);
  const next=versionPattern.exec(release?.tag_name);
  if(!current || !next || release.draft || release.prerelease)return null;
  const difference=next.slice(1).map((part,index)=>Number(part)-Number(current[index+1])).find(Boolean);
  if(!(difference>0))return null;
  const version=next.slice(1).join('.');
  const name=`CommandCode-Proxy-Setup-${version}.exe`;
  const url=`${releasesUrl}/download/${release.tag_name}/${name}`;
  const asset=Array.isArray(release.assets)?release.assets.find(item=>item?.name===name && item.browser_download_url===url):null;
  if(!asset || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest) || !Number.isSafeInteger(asset.size) || asset.size<1 || asset.size>maxBytes)
    throw new Error('新版本没有可校验的 Windows 安装包，请查看 GitHub 发布页。');
  return {version,name,url,size:asset.size,digest:asset.digest.slice(7).toLowerCase(),notes:typeof release.body==='string'?release.body.slice(0,20000):''};
}

async function fetchRelease(fetchRequest,url,options) {
  try {return await fetchRequest(url,{...options,credentials:'omit'});}
  catch(error){throw new Error('无法连接 GitHub。请检查系统网络设置，或通过 GitHub 发布页手动查看。',{cause:error});}
}

export async function checkUpdate(currentVersion,fetchRequest=fetch) {
  const response=await fetchRelease(fetchRequest,latestUrl,{headers:{Accept:'application/vnd.github+json','User-Agent':'CommandCode-Proxy-Desktop'},signal:AbortSignal.timeout(15000)});
  if(response.status===429 || (response.status===403 && (response.headers.get('x-ratelimit-remaining')==='0' || response.headers.has('retry-after'))))
    throw new Error('GitHub 更新查询次数暂已用完。请稍后重试，或通过 GitHub 发布页手动查看。');
  if(!response.ok)throw new Error(`GitHub 未接受更新查询（响应代码 ${response.status}）。请通过 GitHub 发布页手动查看。`);
  let release;
  try {release=await response.json();}
  catch(error){throw new Error('无法读取 GitHub 发布信息，请稍后重试。',{cause:error});}
  if(typeof release?.tag_name!=='string' || !versionPattern.test(release.tag_name) || !versionPattern.test(currentVersion) || release.draft || release.prerelease)
    throw new Error('GitHub 正式版版本信息无效，请查看发布页。');
  return selectUpdate(release,currentVersion);
}

export async function downloadUpdate(update,directory,fetchRequest=fetch) {
  const workspace=await mkdtemp(path.join(directory,'update-'));
  const installer=path.join(workspace,update.name);
  try {
    const response=await fetchRelease(fetchRequest,update.url,{signal:AbortSignal.timeout(300000)});
    if(!response.ok || !response.body)throw new Error(`从 GitHub 下载安装包失败（响应代码 ${response.status}）。请通过 GitHub 发布页手动下载。`);
    const hash=createHash('sha256');
    let bytes=0;
    await pipeline(response.body,new Transform({transform(chunk,_encoding,callback){
      bytes+=chunk.length;
      if(bytes>update.size)return callback(new Error('安装包大小与发布信息不一致。'));
      hash.update(chunk);
      callback(null,chunk);
    }}),createWriteStream(installer,{flags:'wx'}));
    if(bytes!==update.size || hash.digest('hex')!==update.digest)throw new Error('安装包校验失败，未启动更新。');
    return installer;
  } catch(error) {
    await rm(workspace,{recursive:true,force:true}).catch(()=>{});
    if(!/[\u3400-\u9fff]/.test(error.message) && !['EACCES','EPERM','ENOSPC','ENOENT'].includes(error.code))
      throw new Error('从 GitHub 下载安装包时连接中断，请稍后重试。',{cause:error});
    throw error;
  }
}
