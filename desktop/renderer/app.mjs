import { chineseError } from './errors.mjs';
import { ModelLibrary } from './model-library.mjs';
import { KeyField } from './key-field.mjs';
import { LogFilter } from './log-filter.mjs';
import { bindNavigation, notify, renderSnapshot } from './view.mjs';
const api=window.commandcode;
const keyField=new KeyField(document.getElementById('apiKey'),document.getElementById('key-visibility'),()=>api['reveal-key'](),error=>notify(chineseError(error),true));
new LogFilter(document.getElementById('log-filter'),document.getElementById('log-filter-menu'));
let snapshot, busy=false;
let refreshSequence=0, appliedRefresh=0;
bindNavigation();
async function refresh() {
 const sequence=++refreshSequence;
 const previous=snapshot;
 const next=await api.state(previous?.logRevision);
 if(sequence<appliedRefresh)return;
 appliedRefresh=sequence;
 snapshot={...next,logs:next.logs??previous.logs};
 renderSnapshot(snapshot);
}
function notifyModel(message,error=false) {
 const node=document.getElementById("model-notice");
 node.hidden=false;node.textContent=message;node.classList.toggle("error",error);
}
const modelLibrary=new ModelLibrary(api,notifyModel);
async function act(fn,onError=error=>notify(chineseError(error),true)) {
 if(busy)return;
 busy=true;
 document.querySelectorAll('button').forEach(b=>b.disabled=true);
 try {await fn();await refresh();}
 catch(error){onError(error);}
 finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false);}
}
function fillSettings(c) {
 for(const key of ['port','apiBase','model','logLevel'])document.getElementById(key).value=c[key];
 for(const key of ['autoStart','launchAtLogin','closeToTray'])document.getElementById(key).checked=c[key];
 keyField.reset(c.hasApiKey);

}
document.getElementById('toggle').onclick=()=>act(()=>api[snapshot.status.state==='running'?'stop':'start']());
document.getElementById('settings-form').onsubmit=event=>{
 event.preventDefault();act(async()=>{
 const patch={port:Number(document.getElementById('port').value)};
 for(const key of ['apiBase','model','logLevel'])patch[key]=document.getElementById(key).value.trim();
 for(const key of ['autoStart','launchAtLogin','closeToTray'])patch[key]=document.getElementById(key).checked;
 Object.assign(patch,keyField.patch());
 fillSettings(await api.save(patch));notify('设置已保存。');
 });
};
document.querySelectorAll('[data-action]').forEach(button=>button.onclick=()=>act(async()=>{
 const name=button.dataset.action;
 if(name==='models')notifyModel('正在读取模型…');
 else if(name==='health')document.getElementById('health-result').textContent='检查中…';
 else if(name==='releases'){await api[name]();return;}
 else notify(name==='test'?'正在测试连接，请稍候…':'正在处理…');
 const result=await api[name]();
 if(name==='models'){
 modelLibrary.render(result);
 notifyModel('已读取 '+modelLibrary.list.children.length+' 个模型。');
 }else if(name==='import'){if(result)fillSettings(result);notify(result?'已导入配置。':'已取消导入。');}
 else if(name==='test')notify(result);
 else if(name==='health')document.getElementById('health-result').textContent=result?'正常':'未响应';
 else if(name.startsWith('copy-'))notify('已复制到剪贴板。');
 else notify('操作完成。');
},error=>button.dataset.action==='models'?notifyModel(chineseError(error),true):notify(chineseError(error),true)));
const updateDialog=document.getElementById('update-dialog');
const updateCheck=document.getElementById('check-update');
const updateClose=document.getElementById('update-close');
const updateInstall=document.getElementById('update-install');
const updateTitle=document.getElementById('update-title');
const updateStatus=document.getElementById('update-status');
const updateNotes=document.getElementById('update-notes');
let updateSequence=0;
updateCheck.onclick=async()=>{
 if(busy || updateDialog.open)return;
 const sequence=++updateSequence;
 updateTitle.textContent='检查更新';
 document.getElementById('update-current').textContent='当前版本 v'+snapshot.version;
 updateStatus.textContent='正在检查更新…';
 updateNotes.hidden=true;updateNotes.textContent='';updateInstall.hidden=true;
 updateDialog.showModal();
 try {
   const update=await api['check-update']();
   if(sequence!==updateSequence || !updateDialog.open)return;
   if(!update){updateStatus.textContent='当前已是最新正式版。';return;}
   updateTitle.textContent='更新到 v'+update.version;
   updateStatus.textContent='更新内容';
   updateNotes.textContent=update.notes.trim()||'本次发布未提供更新说明。';
   updateNotes.hidden=false;updateInstall.hidden=false;
 }catch(error){if(sequence===updateSequence && updateDialog.open)updateStatus.textContent=chineseError(error);}
};
updateClose.onclick=()=>updateDialog.close();
updateDialog.oncancel=event=>{if(updateClose.disabled)event.preventDefault();};
updateInstall.onclick=async()=>{
 updateClose.disabled=true;updateInstall.disabled=true;
 updateStatus.textContent='正在下载并校验安装包…';
 try {await api['install-update']();updateStatus.textContent='已启动安装向导。';}
 catch(error){updateStatus.textContent=chineseError(error);}
 finally{updateInstall.hidden=true;updateInstall.disabled=false;updateClose.disabled=false;updateClose.focus();}
};
document.getElementById('log-filter').onchange=()=>renderSnapshot(snapshot,true);
try {await refresh();fillSettings(snapshot.config);setInterval(()=>{if(!busy)refresh().catch(()=>{});},1500);}
catch(error){notify('界面初始化失败：'+chineseError(error),true);}
