
(function(){
'use strict';
const $ = id => document.getElementById(id);
const STORAGE_KEY = 'orbit-p2p-state-v3';
const TURN_KEY = 'p2p-turn';
const NAME_KEY = 'p2p-name';
const ID_KEY = 'orbit-p2p-user-id';
const DEVICE_SEED_KEY = 'nacreline-device-code-seed';
const DEVICE_MANAGED_KEY = 'nacreline-device-managed';
const NTFY = 'https://ntfy.sh/';
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
// Auto-updates are read from this public GitHub repository. Bump version.json with each release.
const APP_VERSION = '2.8.2';
const UPDATE_OWNER = 'adagor320';
const UPDATE_REPO = 'nacreline-messenger';
const UPDATE_BRANCH = 'main';
const UPDATE_CHECK_KEY = 'orbit-last-update-check';
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const ATTACHMENT_CHUNK_BYTES = 12 * 1024;
const ATTACHMENT_FALLBACK_MAX = 180 * 1024;
const ATTACHMENT_FALLBACK_PREFIX = 'orbit-attachment-';
let availableUpdate = null;
let dbPromise = null;
let activeId = null;
let activeServerId = null;
let selectedType = 'dm';
let seenServerRoutes = new Set();
let peersByConversation = new Map();
let pendingOffers = new Map();
let activeInviteId = null;
let signalSources = new Map();
let presenceSeenAt = new Map();
let presenceReplies = new Map();
let pendingReconnects = new Map();
let reconnectAttempts = new Map();
let manualHandshakeUntil = new Map();
let seenReconnectOffers = new Set();
let shortEventSource = null;
let seenRoutes = new Set();
let voiceByConversation = new Map();
let seenVoiceRoutes = new Set();
let seenVoiceSignals = new Set();
let videoByConversation = new Map();
let seenVideoRoutes = new Set();
let seenVideoSignals = new Set();
let toastTimer = null;
let saveTimer = null;
let hasLocalEdits = false;
let hadLocalSnapshot = false;
const incomingAttachments = new Map();
const serverJoinSources = new Map();
const serverAnswerSources = new Map();
const serverJoinRequestsSeen = new Set();
const serverJoinLastIssued = new Map();
const seenServerMasterRequests = new Set();
const seenServerMasterSyncs = new Set();
const seenServerControlRoutes = new Set();

function makeId(){
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==='x'?r:(r&3|8)).toString(16)});
}
let memoryDeviceSeed = '';
let memoryManagedStatus = '';
function browserCodePrefix(){
  const ua=String(navigator.userAgent||'');
  if(/SamsungBrowser\//i.test(ua))return 'A';
  if(/Edg(?:e|A|iOS)?\//i.test(ua))return 'E';
  if(/OPR\//i.test(ua)||/Opera/i.test(ua))return 'O';
  if(/FxiOS\//i.test(ua)||/Firefox\//i.test(ua))return 'F';
  if(/CriOS\//i.test(ua)||/Chrome\//i.test(ua))return 'C';
  if(/Safari\//i.test(ua))return 'S';
  return 'B';
}
function getDeviceSeed(){
  if(memoryDeviceSeed)return memoryDeviceSeed;
  try{
    const saved=String(localStorage.getItem(DEVICE_SEED_KEY)||'').toUpperCase();
    if(/^[A-Z2-9]{12}$/.test(saved))return saved;
  }catch(e){}
  let seed='';
  try{
    if(window.crypto&&window.crypto.getRandomValues){
      const bytes=new Uint8Array(12);window.crypto.getRandomValues(bytes);
      seed=Array.from(bytes,value=>ALPHA[value%ALPHA.length]).join('');
    }
  }catch(e){}
  if(!seed)seed=makeId().replace(/-/g,'').toUpperCase().slice(0,12).replace(/0/g,'2').replace(/1/g,'3');
  try{localStorage.setItem(DEVICE_SEED_KEY,seed);}catch(e){memoryDeviceSeed=seed;}
  return seed;
}
function getDeviceManagedStatus(){
  if(memoryManagedStatus)return memoryManagedStatus;
  try{return localStorage.getItem(DEVICE_MANAGED_KEY)==='managed'?'managed':'personal';}
  catch(e){return 'personal';}
}
function getDeviceProfileCode(){
  const marker=getDeviceManagedStatus()==='managed'?'M':'P',seed=getDeviceSeed();
  return browserCodePrefix()+marker+'-'+seed.slice(0,4)+'-'+seed.slice(4,8)+'-'+seed.slice(8,12);
}
function normalizeDeviceProfileCode(value){
  const code=String(value||'').trim().toUpperCase();
  return /^[A-Z]{2}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)?code:'';
}
function updateLocalDeviceCodes(persist=true){
  const code=getDeviceProfileCode();
  (state.conversations||[]).forEach(c=>{
    const own=c.members&&c.members[state.userId];
    if(own){own.deviceCode=code;own.name=getName();}
    const packet={kind:'member-profile',peerId:state.userId,name:getName(),deviceCode:code};
    getOpenPeers(c.id).forEach(peer=>sendPacket(peer,packet));
  });
  const display=$('deviceCodeValue');if(display)display.textContent=code;
  if(persist&&typeof saveState==='function')saveState();
  if(activeId&&typeof renderMembers==='function')renderMembers();
}
function loadDeviceIdentityFields(){
  const display=$('deviceCodeValue'),selector=$('deviceManagedSelect');
  if(display)display.textContent=getDeviceProfileCode();
  if(selector)selector.value=getDeviceManagedStatus();
}
function setDeviceManagedStatus(value){
  memoryManagedStatus=value==='managed'?'managed':'personal';
  try{localStorage.setItem(DEVICE_MANAGED_KEY,memoryManagedStatus);}catch(e){showToast('This browser blocked local storage; the marker may not persist after closing the tab.');}
  updateLocalDeviceCodes();loadDeviceIdentityFields();
  showToast(memoryManagedStatus==='managed'?'Managed profile code updated':'Personal profile code updated');
}
function initials(name){return (String(name||'?').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('')||'?').toUpperCase();}
function escName(v,max){return String(v||'').trim().slice(0,max||48);}
function showToast(message){const t=$('toast');if(!t)return;t.textContent=message;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2600);}
function applySettings(){const settings=normalizeSettings(state.settings);state.settings=settings;const effectiveTheme=settings.theme==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):settings.theme;document.body.dataset.theme=effectiveTheme;document.body.dataset.density=settings.density;document.body.dataset.font=settings.fontScale;document.documentElement.style.setProperty('--accent',settings.accent);document.documentElement.style.setProperty('--accent-strong',settings.accent);}
function playNotificationSound(){if(!state.settings.notificationSound)return;try{const Ctx=window.AudioContext||window.webkitAudioContext;if(!Ctx)return;const ctx=new Ctx(),osc=ctx.createOscillator(),gain=ctx.createGain();osc.type='sine';osc.frequency.value=740;gain.gain.setValueAtTime(.0001,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.045,ctx.currentTime+.015);gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.16);osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.17);osc.onended=()=>ctx.close();}catch(e){}}
function isMentionForMe(text){const tokens=String(text||'').toLocaleLowerCase().replace(/[.,;:!?(){}\[\]<>]/g,' ').split(/\s+/);return tokens.includes('@'+getName().toLocaleLowerCase())||tokens.includes('@everyone')||tokens.includes('@here');}
function notifyIncomingMessage(c,m){if(!state.settings.notifications||!m||m.senderId===state.userId)return;const mention=isMentionForMe(m.text);if(state.settings.mentionsOnly&&!mention)return;if(activeId===c.id&&document.visibilityState==='visible')return;const title=(mention?'You were mentioned · ':'New message · ')+(c.name||'Nacreline');const body=(m.name||'Someone')+': '+(m.text||'Sent an attachment').slice(0,180);if('Notification'in window&&Notification.permission==='granted'){try{const n=new Notification(title,{body,tag:'orbit-'+c.id,renotify:true});n.onclick=()=>{window.focus();openConversation(c.id);n.close();};}catch(e){}}else if('Notification'in window&&Notification.permission==='default'){showToast('New message · enable desktop notifications in Settings');}playNotificationSound();}
async function requestNotificationPermission(){if(!('Notification'in window)){showToast('This browser does not support desktop notifications');return;}try{const result=await Notification.requestPermission();showToast(result==='granted'?'Desktop notifications enabled':result==='denied'?'Notifications blocked by browser settings':'Notification permission not changed');}catch(e){showToast('Could not request notification permission');}}
function showModal(id){$(id).classList.add('show');const first=$(id).querySelector('input,textarea,button');if(first)setTimeout(()=>first.focus(),30);}
function closeModal(id){$(id).classList.remove('show');}
function setStatus(text){$('connectionPill').textContent=text;}
function getName(){return escName(state.name,20)||'Guest';}
function emptyState(){let savedId='',savedName='Guest';try{savedId=localStorage.getItem(ID_KEY)||'';savedName=localStorage.getItem(NAME_KEY)||'Guest';}catch(e){}return {version:5,userId:savedId||makeId(),name:savedName,servers:[],conversations:[],settings:defaultSettings(),updatedAt:Date.now()};}
function defaultSettings(){return {theme:'dark',accent:'#586bea',density:'comfortable',fontScale:'normal',notifications:true,mentionsOnly:false,notificationSound:true};}
function normalizeSettings(raw){const d=defaultSettings(),s=raw&&typeof raw==='object'?raw:{};return {theme:['dark','light','system'].includes(s.theme)?s.theme:d.theme,accent:/^#[0-9a-f]{6}$/i.test(String(s.accent||''))?String(s.accent):d.accent,density:s.density==='compact'?'compact':'comfortable',fontScale:s.fontScale==='large'?'large':'normal',notifications:s.notifications!==false,mentionsOnly:!!s.mentionsOnly,notificationSound:s.notificationSound!==false};}
let state = emptyState();
try{localStorage.setItem(ID_KEY,state.userId);}catch(e){}

function normalizeServerRecord(server){
  if(!server||typeof server!=='object')return null;
  const id=String(server.id||'');if(!id)return null;
  const channels=Array.isArray(server.channels)?server.channels.slice(0,60).map(ch=>({
    id:String(ch&&ch.id||''),
    name:escName(ch&&ch.name,48)||'general',
    kind:['text','voice','video'].includes(ch&&ch.kind)?ch.kind:'text',
    createdAt:Number(ch&&ch.createdAt)||Date.now()
  })).filter(ch=>ch.id):[];
  const ownerId=String(server.ownerId||'');
  const roles={};if(server.roles&&typeof server.roles==='object')Object.keys(server.roles).slice(0,100).forEach(memberId=>{const role=String(server.roles[memberId]||'member');roles[String(memberId)]=['owner','admin','moderator','member'].includes(role)?role:'member';});
  if(ownerId)roles[ownerId]='owner';
  const banned=Array.isArray(server.banned)?Array.from(new Set(server.banned.map(String))).slice(0,500):[];
  return {id,name:escName(server.name,48)||'New server',ownerId,transportId:String(server.transportId||channels[0]?.id||''),createdAt:Number(server.createdAt)||Date.now(),channels,roles,banned,mutedMembers:normalizeModerationRecords(server.mutedMembers),tempBans:normalizeModerationRecords(server.tempBans),joinCode:/^[A-Z2-9]{10}$/.test(String(server.joinCode||''))?String(server.joinCode):'',masterUpdatedAt:Number(server.masterUpdatedAt)||Date.now()};
}
function normalizeConversation(c){
  if(!c||typeof c!=='object')return null;
  const id=String(c.id||makeId());
  const type=c.type==='group'?'group':'dm';
  const members=(c.members&&typeof c.members==='object')?c.members:{};
  const safeMembers={};
  Object.keys(members).slice(0,100).forEach(k=>{const m=members[k]||{};safeMembers[String(k)]={id:String(k),name:escName(m.name,32)||'Guest',deviceCode:normalizeDeviceProfileCode(m.deviceCode),online:false,joinedAt:Number(m.joinedAt)||Date.now()};});
  if(!safeMembers[state.userId])safeMembers[state.userId]={id:state.userId,name:getName(),deviceCode:getDeviceProfileCode(),online:true,joinedAt:Number(c.createdAt)||Date.now()};
  const messages=Array.isArray(c.messages)?c.messages.slice(-1500).map(m=>({
    id:String(m.id||makeId()),senderId:String(m.senderId||''),name:escName(m.name,32)||'Guest',text:String(m.text||'').slice(0,4000),ts:Number(m.ts)||Date.now(),system:!!m.system,
    attachments:Array.isArray(m.attachments)?m.attachments.slice(0,4).map(a=>({id:String(a.id||''),name:escName(a.name,120)||'attachment',type:String(a.type||'application/octet-stream').slice(0,120),size:Math.max(0,Number(a.size)||0)})).filter(a=>a.id):[]
  })).filter(m=>m.system||m.text||m.attachments.length):[];
  return {id,type,name:escName(c.name,48)||(type==='group'?'New group':'New conversation'),createdAt:Number(c.createdAt)||Date.now(),updatedAt:Number(c.updatedAt)||Date.now(),serverId:String(c.serverId||''),channelKind:['text','voice','video'].includes(c.channelKind)?c.channelKind:'text',members:safeMembers,messages,deletedMessages:Array.isArray(c.deletedMessages)?Array.from(new Set(c.deletedMessages.map(String))).slice(-5000):[],deletedAttachments:Array.isArray(c.deletedAttachments)?Array.from(new Set(c.deletedAttachments.map(String))).slice(-10000):[]};
}
function loadLocal(){
  try{
    const raw=localStorage.getItem(STORAGE_KEY);
    if(raw){const parsed=JSON.parse(raw);if(parsed&&Array.isArray(parsed.conversations)){hadLocalSnapshot=true;state={version:5,userId:String(parsed.userId||state.userId),name:escName(parsed.name,20)||'Guest',servers:Array.isArray(parsed.servers)?parsed.servers.map(normalizeServerRecord).filter(Boolean):[],conversations:[],settings:normalizeSettings(parsed.settings),updatedAt:Number(parsed.updatedAt)||Date.now()};state.conversations=parsed.conversations.map(normalizeConversation).filter(Boolean);}}
    if(!hadLocalSnapshot)state.updatedAt=0;
  }catch(e){console.warn('Could not read local chat history',e);}
  try{localStorage.setItem(ID_KEY,state.userId);localStorage.setItem(NAME_KEY,state.name);}catch(e){}
  // A refresh must not make old peers look online.
  state.conversations.forEach(c=>Object.values(c.members).forEach(m=>m.online=m.id===state.userId));
}
function openDatabase(){
  if(!('indexedDB' in window))return Promise.resolve(null);
  if(dbPromise)return dbPromise;
  dbPromise=new Promise(resolve=>{
    try{
      const req=indexedDB.open('orbit-p2p-chat-db',2);
      req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('snapshots'))db.createObjectStore('snapshots');if(!db.objectStoreNames.contains('attachments'))db.createObjectStore('attachments');};
      req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{try{db.close();}catch(e){}dbPromise=null;};resolve(db);};
      req.onerror=()=>resolve(null);req.onblocked=()=>resolve(null);
    }catch(e){resolve(null);}
  });
  return dbPromise;
}
async function readDatabase(){
  const db=await openDatabase();if(!db)return null;
  return new Promise(resolve=>{try{const tx=db.transaction('snapshots','readonly');const req=tx.objectStore('snapshots').get('state');req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>resolve(null);}catch(e){resolve(null);}});
}
function dataUrlToBlob(value){const parts=String(value||'').split(',');if(parts.length<2)throw new Error('Attachment backup data is invalid.');const match=parts[0].match(/data:([^;]+);base64/);const binary=atob(parts[1]);const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return new Blob([bytes],{type:match?match[1]:'application/octet-stream'});}
function blobToDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Could not prepare attachment fallback storage.'));reader.readAsDataURL(blob);});}
async function storeAttachmentBlob(id,blob){
  if(!(blob instanceof Blob))throw new Error('Attachment data is unavailable.');
  const saveSmallFallback=async()=>{
    if(blob.size>ATTACHMENT_FALLBACK_MAX)throw new Error('IndexedDB storage failed. Only small files (180 KB or less) can use the local-storage fallback.');
    try{localStorage.setItem(ATTACHMENT_FALLBACK_PREFIX+id,await blobToDataUrl(blob));return true;}
    catch(error){throw new Error('No supported attachment storage is available. Export a backup or use a smaller file.');}
  };
  const db=await openDatabase();
  if(db){
    try{return await new Promise((resolve,reject)=>{
      try{const tx=db.transaction('attachments','readwrite');tx.objectStore('attachments').put(blob,String(id));tx.oncomplete=()=>resolve(true);tx.onerror=()=>reject(new Error('Attachment storage failed.'));tx.onabort=()=>reject(new Error('Attachment storage was interrupted.'));}
      catch(error){reject(error);}
    });}
    catch(error){console.warn('IndexedDB attachment write failed; trying local fallback:',error);}
  }
  return saveSmallFallback();
}
async function getAttachmentBlob(id){const db=await openDatabase();if(db){const found=await new Promise(resolve=>{try{const tx=db.transaction('attachments','readonly'),req=tx.objectStore('attachments').get(String(id));req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>resolve(null);}catch(e){resolve(null);}});if(found)return found;}try{const raw=localStorage.getItem(ATTACHMENT_FALLBACK_PREFIX+id);return raw?dataUrlToBlob(raw):null;}catch(e){return null;}}
function roleOf(server,memberId){if(!server)return 'member';if(memberId===server.ownerId)return 'owner';return ['owner','admin','moderator','member'].includes(server.roles&&server.roles[memberId])?server.roles[memberId]:'member';}
function canManageServer(server,memberId){const role=roleOf(server,memberId);return role==='owner'||role==='admin';}
function normalizeModerationRecords(raw){
  const records={};if(!raw||typeof raw!=='object')return records;
  Object.keys(raw).slice(0,500).forEach(memberId=>{
    const entry=raw[memberId];if(!entry||typeof entry!=='object')return;
    records[String(memberId)]={until:Math.max(0,Number(entry.until)||0),updatedAt:Math.max(0,Number(entry.updatedAt)||0),issuerId:String(entry.issuerId||''),active:entry.active!==false};
  });
  return records;
}
function mergeModerationRecords(current,incoming){
  const merged=normalizeModerationRecords(current),next=normalizeModerationRecords(incoming);
  Object.keys(next).forEach(memberId=>{if(!merged[memberId]||next[memberId].updatedAt>=merged[memberId].updatedAt)merged[memberId]=next[memberId];});
  return merged;
}
function canModerateServer(server,memberId){return canManageServer(server,memberId)||roleOf(server,memberId)==='moderator';}

function refreshServerModeration(server){
  if(!server)return false;let changed=false;const now=Date.now();
  ['mutedMembers','tempBans'].forEach(key=>{
    server[key]=server[key]&&typeof server[key]==='object'?server[key]:{};
    Object.keys(server[key]).forEach(memberId=>{
      const entry=server[key][memberId];
      if(entry&&entry.active&&Number(entry.until)>0&&Number(entry.until)<=now){entry.active=false;entry.updatedAt=now;changed=true;}
    });
  });
  if(changed){server.masterUpdatedAt=now;saveState();if(server.ownerId===state.userId&&server.transportId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});}
  return changed;
}
function isServerMuted(server,memberId){
  if(!server||!memberId)return false;refreshServerModeration(server);
  const entry=server.mutedMembers&&server.mutedMembers[memberId];return !!(entry&&entry.active&&entry.until>Date.now());
}
function isServerTempBanned(server,memberId){
  if(!server||!memberId)return false;refreshServerModeration(server);
  const entry=server.tempBans&&server.tempBans[memberId];return !!(entry&&entry.active&&entry.until>Date.now());
}
function isServerBanned(server,memberId){return !!(server&&(server.banned||[]).includes(String(memberId))||isServerTempBanned(server,memberId));}
function moderationUntilLabel(until){return Number(until)>0?new Date(Number(until)).toLocaleString():'unknown';}
function promptModerationMinutes(action,defaultMinutes){
  const raw=window.prompt(action+' duration in minutes (1–10080; maximum 7 days):',String(defaultMinutes));
  if(raw===null)return null;
  const minutes=Number(String(raw).trim());
  if(!Number.isInteger(minutes)||minutes<1||minutes>10080)throw new Error('Enter a whole number from 1 to 10080 minutes.');
  return minutes;
}
function disconnectServerMemberMedia(server,targetId){
  if(!server||!targetId)return;
  (server.channels||[]).forEach(channel=>{
    const c=findConversation(channel.id);if(!c)return;
    const voice=getVoiceState(c.id);
    if(voice){
      if(targetId===state.userId&&voice.joined)leaveVoice(c);
      else{delete voice.participants[targetId];closeVoicePeer(voice,targetId);if(!Object.keys(voice.participants||{}).length&&!voice.joined)voiceByConversation.delete(c.id);}
    }
    const video=getVideoState(c.id);
    if(video){
      if(targetId===state.userId&&video.joined)leaveVideo(c);
      else{delete video.participants[targetId];closeVideoPeer(video,targetId);if(!Object.keys(video.participants||{}).length&&!video.joined)videoByConversation.delete(c.id);}
    }
    if(activeId===c.id){if(channel.kind==='voice')renderVoicePanel();if(channel.kind==='video')renderVideoPanel();}
  });
}
function setServerMemberMute(server,targetId,minutes){
  if(!server||!canModerateServer(server,state.userId))throw new Error('You do not have permission to mute members.');
  if(!targetId||targetId===server.ownerId||targetId===state.userId)throw new Error('You cannot mute the server owner or yourself.');
  const until=Date.now()+minutes*60*1000,updatedAt=Date.now();
  server.mutedMembers=server.mutedMembers||{};
  server.mutedMembers[targetId]={until,updatedAt,issuerId:state.userId,active:true};server.masterUpdatedAt=updatedAt;
  const packet={kind:'server-mute',serverId:server.id,targetId,until,updatedAt,issuerId:state.userId,issuerRole:roleOf(server,state.userId),routeId:makeId()};
  saveState();broadcast(server.transportId,packet);
  if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});
  disconnectServerMemberMedia(server,targetId);renderMembers();showToast('Member muted for '+minutes+' minute(s)');
}
function unmuteServerMember(server,targetId){
  if(!server||!canModerateServer(server,state.userId))throw new Error('You do not have permission to unmute members.');
  if(!targetId||targetId===server.ownerId||targetId===state.userId)throw new Error('You cannot unmute the server owner or yourself.');
  const updatedAt=Date.now();server.mutedMembers=server.mutedMembers||{};
  server.mutedMembers[targetId]={until:0,updatedAt,issuerId:state.userId,active:false};server.masterUpdatedAt=updatedAt;
  const packet={kind:'server-unmute',serverId:server.id,targetId,updatedAt,issuerId:state.userId,issuerRole:roleOf(server,state.userId),routeId:makeId()};
  saveState();broadcast(server.transportId,packet);
  if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});
  renderMembers();showToast('Member unmuted');
}
function tempBanServerMember(server,targetId,minutes){
  if(!server||!canModerateServer(server,state.userId))throw new Error('You do not have permission to temporarily ban members.');
  if(!targetId||targetId===server.ownerId||targetId===state.userId)throw new Error('You cannot ban the server owner or yourself.');
  const until=Date.now()+minutes*60*1000,updatedAt=Date.now();server.tempBans=server.tempBans||{};
  server.tempBans[targetId]={until,updatedAt,issuerId:state.userId,active:true};server.masterUpdatedAt=updatedAt;
  const packet={kind:'server-temp-ban',serverId:server.id,targetId,until,updatedAt,issuerId:state.userId,issuerRole:roleOf(server,state.userId),routeId:makeId()};
  saveState();broadcast(server.transportId,packet);
  if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});
  disconnectServerMemberMedia(server,targetId);server.channels.forEach(ch=>{const c=findConversation(ch.id);if(c&&c.members[targetId])c.members[targetId].online=false;});
  renderMembers();showToast('Member temporarily banned for '+minutes+' minute(s)');
}
function unbanServerMember(server,targetId,banType){
  if(!server||!canModerateServer(server,state.userId))throw new Error('You do not have permission to unban members.');
  if(!targetId||targetId===server.ownerId||targetId===state.userId)throw new Error('You cannot unban the server owner or yourself.');
  const type=banType==='permanent'?'permanent':banType==='temporary'?'temporary':'';
  if(!type)throw new Error('Choose a valid ban type.');
  const updatedAt=Date.now();
  if(type==='permanent'){
    if(!(server.banned||[]).includes(targetId))throw new Error('This member does not have a permanent ban.');
    server.banned=(server.banned||[]).filter(id=>id!==targetId);
  }else{
    const previous=server.tempBans&&server.tempBans[targetId];
    if(!previous||!previous.active||Number(previous.until)<=updatedAt)throw new Error('This member does not have an active temporary ban.');
    server.tempBans[targetId]={until:0,updatedAt,issuerId:state.userId,active:false};
  }
  server.masterUpdatedAt=updatedAt;
  const packet={kind:'server-unban',banType:type,serverId:server.id,targetId,updatedAt,issuerId:state.userId,issuerRole:roleOf(server,state.userId),routeId:makeId()};
  saveState();broadcast(server.transportId,packet);
  if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});
  renderMembers();showToast(type==='permanent'?'Permanent ban removed':'Temporary ban lifted');
}
function removeServerLocally(serverId,message){const server=findServer(serverId);if(!server)return;state.servers=state.servers.filter(item=>item.id!==serverId);state.conversations=state.conversations.filter(item=>item.serverId!==serverId);if(activeId&&!findConversation(activeId))activeId=null;saveState();renderAll();showToast(message||'You are no longer a member of this server');}
function setServerRole(server,memberId,role){if(!server||server.ownerId!==state.userId)throw new Error('Only the server owner can change roles.');if(memberId===server.ownerId)throw new Error('The owner role cannot be changed.');if(!['admin','moderator','member'].includes(role))throw new Error('Choose a valid role.');server.roles=server.roles||{};server.roles[memberId]=role;server.masterUpdatedAt=Date.now();saveState();broadcast(server.transportId,{kind:'server-role',serverId:server.id,memberId,role,issuerId:state.userId,routeId:makeId()});broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});renderMembers();showToast('Role updated');}
function moderateServerMember(server,targetId,action){if(!server||!canModerateServer(server,state.userId))throw new Error('You do not have permission to moderate this server.');if(targetId===server.ownerId||targetId===state.userId)throw new Error('You cannot remove the server owner or yourself here.');if(action==='ban'&&server.ownerId!==state.userId)throw new Error('Only the owner can ban members.');if(action==='ban'){server.banned=Array.from(new Set([...(server.banned||[]),targetId]));server.masterUpdatedAt=Date.now();}broadcast(server.transportId,{kind:action==='ban'?'server-ban':'server-kick',serverId:server.id,targetId,issuerId:state.userId,issuerRole:roleOf(server,state.userId),routeId:makeId()});if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});if(action==='ban')showToast('Member banned');else showToast('Member removed');if(action==='ban'||action==='kick')server.channels.forEach(ch=>{const c=findConversation(ch.id);if(c&&c.members[targetId])c.members[targetId].online=false;});saveState();renderMembers();}
function makeSnapshot(){return {version:5,userId:state.userId,name:state.name,servers:state.servers||[],conversations:state.conversations,settings:normalizeSettings(state.settings),updatedAt:state.updatedAt};}
function scheduleDatabaseSave(snapshot){
  clearTimeout(saveTimer);
  saveTimer=setTimeout(async()=>{const db=await openDatabase();if(!db)return;try{const tx=db.transaction('snapshots','readwrite');tx.objectStore('snapshots').put(snapshot,'state');}catch(e){console.warn('IndexedDB save failed',e);}},120);
}
function saveState(){
  state.updatedAt=Date.now();
  const snapshot=makeSnapshot();
  let localOk=true;
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify(snapshot));localStorage.setItem(NAME_KEY,state.name);localStorage.setItem(ID_KEY,state.userId);hadLocalSnapshot=true;}catch(e){localOk=false;console.warn('Local save failed',e);}
  scheduleDatabaseSave(snapshot);
  $('saveState').textContent=localOk?'Saved locally':'Backup storage only';
  $('saveState').style.color=localOk?'':'#e2b56f';
  hasLocalEdits=true;
}
async function hydrateFromDatabase(){
  const before=state.updatedAt;
  const backup=await readDatabase();
  if(!backup||!Array.isArray(backup.conversations))return;
  if(Number(backup.updatedAt)>Number(state.updatedAt)&&!hasLocalEdits){
    state={version:5,userId:String(backup.userId||state.userId),name:escName(backup.name,20)||'Guest',servers:Array.isArray(backup.servers)?backup.servers.map(normalizeServerRecord).filter(Boolean):[],conversations:[],settings:normalizeSettings(backup.settings),updatedAt:Number(backup.updatedAt)||Date.now()};
    state.conversations=backup.conversations.map(normalizeConversation).filter(Boolean);
    state.conversations.forEach(c=>Object.values(c.members).forEach(m=>m.online=m.id===state.userId));
    updateLocalDeviceCodes();
    renderAll();
  }
}
function persistNow(){
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify(makeSnapshot()));hadLocalSnapshot=true;}catch(e){}
}
window.addEventListener('beforeunload',persistNow);
window.addEventListener('pagehide',persistNow);
window.addEventListener('pagehide',()=>{voiceByConversation.forEach((v,convId)=>{if(v.joined){const c=findConversation(convId);if(c)sendVoiceBroadcast(c,{kind:'voice-presence',roomId:v.roomId,peerId:state.userId,name:getName(),joined:false});}closeVoiceState(v,true);});voiceByConversation.clear();videoByConversation.forEach((v,convId)=>{if(v.joined){const c=findConversation(convId);if(c)sendVideoBroadcast(c,{kind:'video-presence',roomId:v.roomId,peerId:state.userId,name:getName(),joined:false});}closeVideoState(v,true);});videoByConversation.clear();signalSources.forEach((source,convId)=>{const current=findConversation(convId);if(current)publishSignal(current,{kind:'presence',online:false,peerId:state.userId,name:getName()},true);try{source.close();}catch(e){}});signalSources.clear();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persistNow();});

function findConversation(id){return state.conversations.find(c=>c.id===id)||null;}
function findServer(id){return (state.servers||[]).find(server=>server.id===id)||null;}
function getTransportConversation(c){
  if(!c)return null;
  const server=c.serverId&&findServer(c.serverId);
  return server&&server.transportId&&findConversation(server.transportId)||c;
}
function getServerManifest(server){
  if(!server)return null;
  return {id:server.id,name:server.name,ownerId:server.ownerId,createdAt:server.createdAt,transportId:server.transportId,channels:(server.channels||[]).map(channel=>({...channel})),roles:{...(server.roles||{})},banned:(server.banned||[]).slice(),mutedMembers:normalizeModerationRecords(server.mutedMembers),tempBans:normalizeModerationRecords(server.tempBans),joinCode:server.joinCode||'',masterUpdatedAt:server.masterUpdatedAt||Date.now()};
}
function upsertServerManifest(raw){
  const incoming=normalizeServerRecord(raw);if(!incoming)return null;
  let server=findServer(incoming.id);
  if(!server){server=incoming;state.servers.push(server);}
  else{
    server.name=incoming.name||server.name;server.ownerId=incoming.ownerId||server.ownerId;
    server.createdAt=Math.min(server.createdAt||Date.now(),incoming.createdAt||Date.now());
    const byId=new Map((server.channels||[]).map(channel=>[channel.id,channel]));
    incoming.channels.forEach(channel=>byId.set(channel.id,channel));
    server.channels=Array.from(byId.values()).slice(0,60);
    server.transportId=incoming.transportId||server.transportId;
    server.roles={...(server.roles||{}),...(incoming.roles||{})};if(server.ownerId)server.roles[server.ownerId]='owner';
    server.banned=Array.from(new Set([...(server.banned||[]),...(incoming.banned||[])])).slice(0,500);
    server.mutedMembers=mergeModerationRecords(server.mutedMembers,incoming.mutedMembers);
    server.tempBans=mergeModerationRecords(server.tempBans,incoming.tempBans);
    server.joinCode=server.joinCode||incoming.joinCode||'';server.masterUpdatedAt=Math.max(server.masterUpdatedAt||0,incoming.masterUpdatedAt||0);
  }
  incoming.channels.forEach(channel=>{
    let c=findConversation(channel.id);
    if(!c){
      c={id:channel.id,type:'group',name:channel.name,createdAt:channel.createdAt,updatedAt:Date.now(),serverId:server.id,channelKind:channel.kind,members:{},messages:[]};
      c.members[state.userId]={id:state.userId,name:getName(),deviceCode:getDeviceProfileCode(),online:true,joinedAt:Date.now()};
      state.conversations.push(c);
    }else{
      c.type='group';c.name=channel.name;c.serverId=server.id;c.channelKind=channel.kind;
    }
  });
  if(!server.transportId||!findConversation(server.transportId))server.transportId=server.channels[0]?.id||incoming.channels[0]?.id||'';
  return server;
}
function addServerMember(serverId,id,name,online,deviceCode){
  const server=findServer(serverId);if(!server)return;
  (server.channels||[]).forEach(channel=>{const c=findConversation(channel.id);if(c)addMember(c,id,name,online,deviceCode);});
  if(server.ownerId===state.userId&&id!==state.userId&&!server.roles[id]){server.roles[id]='member';server.masterUpdatedAt=Date.now();saveState();broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});}
}
function createServerChannel(server,name,kind,announce){
  if(!server)throw new Error('Choose a server first.');
  if((server.channels||[]).length>=60)throw new Error('A server can have up to 60 channels in this version.');
  const channelName=escName(name,48).replace(/^#+/,'').trim()||'new-channel';
  const channel={id:makeId(),name:channelName,kind:['text','voice','video'].includes(kind)?kind:'text',createdAt:Date.now()};
  server.channels.push(channel);
  const c={id:channel.id,type:'group',name:channel.name,createdAt:channel.createdAt,updatedAt:Date.now(),serverId:server.id,channelKind:channel.kind,members:{},messages:[],deletedMessages:[],deletedAttachments:[]};
  c.members[state.userId]={id:state.userId,name:getName(),deviceCode:getDeviceProfileCode(),online:true,joinedAt:Date.now()};
  state.conversations.push(c);if(!server.transportId)server.transportId=c.id;
  saveState();
  if(announce)broadcast(server.transportId,{kind:'server-manifest',server:getServerManifest(server),issuerId:state.userId,routeId:makeId()});
  return c;
}
function createServer(name){
  const safeName=escName(name,48);if(!safeName)throw new Error('Enter a server name first.');
  const server={id:makeId(),name:safeName,ownerId:state.userId,createdAt:Date.now(),transportId:'',channels:[],roles:{[state.userId]:'owner'},banned:[],mutedMembers:{},tempBans:{},joinCode:newCode(10),masterUpdatedAt:Date.now()};
  state.servers.push(server);
  const general=createServerChannel(server,'general','text',false);
  createServerChannel(server,'Lounge','voice',false);
  createServerChannel(server,'Stage','video',false);
  server.transportId=general.id;activeServerId=server.id;activeId=general.id;
  saveState();renderSidebar();openConversation(general.id);startServerJoinListener(server);showToast('Server created · invite people to join');
  return server;
}
function createChannelFromModal(){
  const server=findServer(activeServerId);if(!server)throw new Error('Select a server first.');
  if(!canManageServer(server,state.userId))throw new Error('Only the owner or an admin can create channels.');
  const c=createServerChannel(server,$('channelNameInput').value,$('channelKindInput').value,true);
  closeModal('channelModal');$('channelNameInput').value='';activeServerId=server.id;openConversation(c.id);showToast('Channel created');
}
function createServerFromModal(){
  const name=$('serverNameInput').value;createServer(name);$('serverNameInput').value='';closeModal('serverModal');
}
function getPeers(id){
  const c=findConversation(id),transport=c?getTransportConversation(c):null,key=transport?transport.id:id;
  if(!peersByConversation.has(key))peersByConversation.set(key,[]);
  return peersByConversation.get(key);
}
function getOpenPeers(id){return getPeers(id).filter(p=>p.dc&&p.dc.readyState==='open');}
function sortConversations(){return state.conversations.slice().sort((a,b)=>b.updatedAt-a.updatedAt);}
function lastMessage(c){return c.messages.length?c.messages[c.messages.length-1]:null;}
function preview(c){const m=lastMessage(c);if(!m)return c.type==='group'?'Group chat · No messages yet':'Direct message · No messages yet';return m.system?m.text:(m.senderId===state.userId?'You: ':'')+m.text;}
function timeLabel(ts){const d=new Date(ts||Date.now()),now=new Date();if(d.toDateString()===now.toDateString())return d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});return d.toLocaleDateString([],{month:'numeric',day:'numeric'});}
function updateIdentity(){const n=getName();$('sideName').textContent=n;$('railUser').textContent=initials(n);$('sideUser').textContent=initials(n);$('profileName').value=n;}
function renderSidebar(){
  const query=$('search').value.trim().toLowerCase(),servers=$('serverList');servers.textContent='';
  const dmMode=document.createElement('button');dmMode.type='button';dmMode.className='server-switch'+(!activeServerId?' active':'');dmMode.textContent='✉ Direct messages';dmMode.onclick=()=>{activeServerId=null;renderSidebar();const first=sortConversations().find(c=>!c.serverId);if(first)openConversation(first.id);};servers.appendChild(dmMode);
  (state.servers||[]).forEach(server=>{
    const btn=document.createElement('button');btn.type='button';btn.className='server-switch'+(activeServerId===server.id?' active':'');btn.title=server.name;btn.textContent=initials(server.name).slice(0,2)+'  '+server.name;
    btn.onclick=()=>{activeServerId=server.id;const channels=(server.channels||[]).map(ch=>findConversation(ch.id)).filter(Boolean);const target=channels.find(ch=>ch.channelKind==='text')||channels[0];renderSidebar();if(target)openConversation(target.id);else{$('sidebarTitle').textContent=server.name;$('navSectionTitle').textContent='CHANNELS';$('conversationList').textContent='';}};
    servers.appendChild(btn);
  });
  const list=$('conversationList');list.textContent='';
  const server=findServer(activeServerId);
  $('sidebarTitle').textContent=server?server.name:'Messages';
  $('quickActions').classList.toggle('hidden',!!server);
  $('addChannelBtn').classList.toggle('hidden',!server||!canManageServer(server,state.userId));
  $('navSectionTitle').textContent=server?'CHANNELS':'DIRECT MESSAGES & GROUPS';
  let cs=server?(server.channels||[]).map(ch=>findConversation(ch.id)).filter(Boolean):sortConversations().filter(c=>!c.serverId);
  if(query)cs=cs.filter(c=>(c.name+' '+preview(c)).toLowerCase().includes(query));
  $('convCount').textContent=String(cs.length);
  if(!cs.length){const empty=document.createElement('div');empty.className='empty-list';empty.textContent=query?'No matching channels.':server?'No channels yet. Add a channel to this server.':'Your conversations will appear here. Start a DM, create a group, or make a server.';list.appendChild(empty);return;}
  cs.forEach(c=>{
    const btn=document.createElement('button');btn.className='conv-item'+(c.id===activeId?' active':'');btn.type='button';btn.addEventListener('click',()=>{openConversation(c.id);$('sidebar').classList.remove('mobile-open');});
    const av=document.createElement('div');av.className='conv-avatar'+(c.type==='group'?' group':'');
    const kind=c.channelKind||'text';av.textContent=c.serverId ? (kind==='voice' ? '◖))' : kind==='video' ? '▣' : '#') : (c.type==='group' ? '♧' : initials(c.name));
    if(!c.serverId&&c.type==='dm'&&Object.values(c.members).some(m=>m.id!==state.userId&&m.online)){const dot=document.createElement('i');dot.className='online-dot';av.appendChild(dot);}
    const copy=document.createElement('div');copy.className='conv-copy';
    const row=document.createElement('div');row.className='conv-title-row';const title=document.createElement('div');title.className='conv-title';title.textContent=c.name;const time=document.createElement('div');time.className='conv-time';time.textContent=lastMessage(c)?timeLabel(lastMessage(c).ts):'';row.append(title,time);
    const p=document.createElement('div');p.className='conv-preview';p.textContent=c.serverId ? (kind==='voice' ? 'Voice channel' : kind==='video' ? 'Video stage' : preview(c)) : preview(c);copy.append(row,p);btn.append(av,copy);list.appendChild(btn);
  });
}
function updateComposerPermissions(c){
  const server=c&&c.serverId?findServer(c.serverId):null;
  const banned=!!(server&&isServerBanned(server,state.userId));
  const muted=!!(server&&isServerMuted(server,state.userId));
  const blocked=banned||muted;
  $('messageInput').disabled=blocked;$('sendBtn').disabled=blocked;$('attachBtn').disabled=blocked;$('attachmentInput').disabled=blocked;
  $('messageInput').placeholder=banned?'Server access is temporarily or permanently blocked':muted?'Muted · messages are disabled until the mute expires':c?'Message '+c.name+'…':'Message this conversation…';
}
function openConversation(id){
  const c=findConversation(id);if(!c)return;activeId=id;activeServerId=c.serverId||null;startSignaling(c);
  $('welcome').classList.add('hidden');$('chatView').style.display='flex';$('inviteBtn').disabled=false;
  $('headerAvatar').textContent=c.type==='group'?'♧':initials(c.name);$('headerAvatar').className='chat-avatar'+(c.type==='group'?' group':'');
  const kind=c.channelKind||'text',server=findServer(c.serverId);
  $('headerEyebrow').textContent=server?server.name.toUpperCase()+' · '+kind.toUpperCase()+' CHANNEL':c.type==='group'?'GROUP CHAT':'DIRECT MESSAGE';
  $('chatTitle').textContent=server ? ((kind==='text'?'# ':kind==='voice'?'◖)) ':'▣ ')+c.name) : c.name;
  $('log').classList.toggle('hidden',kind!=='text');$('composerWrap').classList.toggle('hidden',kind!=='text');
  renderSidebar();renderMessages();renderMembers();renderVoicePanel();renderVideoPanel();updateConnectionStatus();updateComposerPermissions(c);
  setTimeout(()=>$('messageInput').focus(),20);
}
function renderAll(){updateIdentity();renderSidebar();if(activeId&&findConversation(activeId))openConversation(activeId);else if(state.servers&&state.servers.length&&state.servers[0].channels.length){openConversation(state.servers[0].channels[0].id);}else if(state.conversations.length){openConversation(sortConversations()[0].id);}else{$('welcome').classList.remove('hidden');$('chatView').style.display='none';$('inviteBtn').disabled=true;setStatus('Not connected');}}
function addSystemMessage(c,text){const msg={id:makeId(),senderId:'',name:'System',text,ts:Date.now(),system:true};c.messages.push(msg);c.updatedAt=Date.now();if(c.messages.length>1500)c.messages=c.messages.slice(-1500);saveState();if(activeId===c.id)renderMessages();renderSidebar();}
async function removeAttachmentBlob(id){
  const key=String(id||'');if(!key)return;
  const db=await openDatabase();
  if(db)await new Promise(resolve=>{try{const tx=db.transaction('attachments','readwrite');tx.objectStore('attachments').delete(key);tx.oncomplete=resolve;tx.onerror=resolve;tx.onabort=resolve;}catch(e){resolve();}});
  try{localStorage.removeItem(ATTACHMENT_FALLBACK_PREFIX+key);}catch(e){}
}
function mergeConversationTombstones(c,messageIds,attachmentIds){
  if(!c)return false;
  const beforeMessages=(c.deletedMessages||[]).length,beforeFiles=(c.deletedAttachments||[]).length;
  const messageSet=new Set([...(c.deletedMessages||[]),...(Array.isArray(messageIds)?messageIds.map(String):[])]);
  const priorFileSet=new Set(c.deletedAttachments||[]);
  const fileSet=new Set([...priorFileSet,...(Array.isArray(attachmentIds)?attachmentIds.map(String):[])]);
  const removedFiles=new Set();
  c.messages=(c.messages||[]).filter(message=>{
    if(messageSet.has(String(message.id||''))){(message.attachments||[]).forEach(file=>{if(file&&file.id)removedFiles.add(String(file.id));});return false;}
    const old=Array.isArray(message.attachments)?message.attachments:[];
    message.attachments=old.filter(file=>!fileSet.has(String(file.id||'')));
    old.forEach(file=>{if(file&&file.id&&fileSet.has(String(file.id)))removedFiles.add(String(file.id));});
    return true;
  });
  c.deletedMessages=Array.from(messageSet).slice(-5000);
  c.deletedAttachments=Array.from(new Set([...fileSet,...removedFiles])).slice(-10000);
  const cleanupIds=new Set([...removedFiles,...Array.from(fileSet).filter(fileId=>!priorFileSet.has(fileId))]);
  cleanupIds.forEach(fileId=>{void removeAttachmentBlob(fileId);incomingAttachments.delete(c.id+'|'+fileId);});
  return messageSet.size!==beforeMessages||fileSet.size!==beforeFiles||removedFiles.size>0;
}
function deleteMessage(c,messageId,remoteIssuer){
  if(!c||!messageId)return false;
  const issuer=String(remoteIssuer||state.userId),server=c.serverId?findServer(c.serverId):null;
  const message=c.messages.find(item=>item.id===messageId);
  if(message&&message.senderId!==issuer&&!(server&&canModerateServer(server,issuer)))return false;
  if(!message&&!(server&&canModerateServer(server,issuer)))return false;
  mergeConversationTombstones(c,[String(messageId)],[]);
  c.updatedAt=Date.now();saveState();if(activeId===c.id)renderMessages();renderSidebar();return true;
}
function deleteAttachmentFromMessage(c,messageId,attachmentId,remoteIssuer){
  if(!c||!messageId||!attachmentId)return false;
  const issuer=String(remoteIssuer||state.userId),server=c.serverId?findServer(c.serverId):null;
  const message=c.messages.find(item=>item.id===messageId);
  if(message&&!(message.senderId===issuer||(server&&canModerateServer(server,issuer))))return false;
  if(!message&&!(server&&canModerateServer(server,issuer)))return false;
  const id=String(attachmentId);
  if(message&&!(message.attachments||[]).some(file=>String(file.id)===id)&&!(c.deletedAttachments||[]).includes(id))return false;
  mergeConversationTombstones(c,[],[id]);
  c.updatedAt=Date.now();saveState();if(activeId===c.id)renderMessages();renderSidebar();return true;
}
function downloadAttachment(meta){getAttachmentBlob(meta.id).then(blob=>{if(!blob){showToast('This attachment is not stored on this device yet. Ask the sender to come online.');return;}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=meta.name||'attachment';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}).catch(error=>showToast(error.message||'Could not download attachment'));}
function refreshFullscreenChatPanels(){
  const c=findConversation(activeId);
  document.querySelectorAll('.video-fullscreen-chat').forEach(panel=>{
    const log=panel.querySelector('.video-fullscreen-chat-log');if(!log)return;
    const nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<90;
    log.textContent='';
    if(!c)return;
    const messages=c.messages.slice(-120);let lastDate='';
    messages.forEach(message=>{
      const date=new Date(message.ts||Date.now()),dateKey=date.toDateString();
      if(dateKey!==lastDate){const divider=document.createElement('div');divider.className='video-fullscreen-chat-date';divider.textContent=date.toLocaleDateString([],{month:'short',day:'numeric',year:date.getFullYear()!==new Date().getFullYear()?'numeric':undefined});log.appendChild(divider);lastDate=dateKey;}
      if(message.system){const system=document.createElement('div');system.className='video-fullscreen-chat-system';system.textContent=message.text;log.appendChild(system);return;}
      const row=document.createElement('article');row.className='video-fullscreen-chat-message'+(isMentionForMe(message.text)?' mention-message':'');
      const meta=document.createElement('div');meta.className='video-fullscreen-chat-meta';
      const who=document.createElement('strong');who.textContent=message.senderId===state.userId?'You':message.name;
      const time=document.createElement('time');time.textContent=date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});meta.append(who,time);
      const text=document.createElement('div');text.className='video-fullscreen-chat-text';text.textContent=message.text||'';
      row.append(meta,text);
      (message.attachments||[]).forEach(file=>{const link=document.createElement('button');link.type='button';link.className='video-fullscreen-chat-attachment';link.textContent='📎 '+file.name+' · '+(file.size<1024*1024?Math.max(1,Math.round(file.size/1024))+' KB':(file.size/1024/1024).toFixed(1)+' MB');link.onclick=()=>downloadAttachment(file);row.appendChild(link);});
      log.appendChild(row);
    });
    if(nearBottom||messages.length<4)log.scrollTop=log.scrollHeight;
    const input=panel.querySelector('textarea');if(input)input.placeholder='Message '+c.name+'…';
    const title=panel.querySelector('.video-fullscreen-chat-title');if(title)title.textContent='CHAT · '+c.name;
  });
}
function renderMessages(){
  const c=findConversation(activeId);if(!c)return;const log=$('log');const wasNearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<100;log.textContent='';let lastDate='';
  c.messages.forEach(m=>{
    const d=new Date(m.ts||Date.now());const dateKey=d.toDateString();
    if(dateKey!==lastDate){const divider=document.createElement('div');divider.className='date-divider';divider.textContent=d.toLocaleDateString([],{weekday:'long',month:'long',day:'numeric',year:d.getFullYear()!==new Date().getFullYear()?'numeric':undefined});log.appendChild(divider);lastDate=dateKey;}
    if(m.system){const sys=document.createElement('div');sys.className='system-message';sys.textContent=m.text;log.appendChild(sys);return;}
    const row=document.createElement('article');row.className='message'+(isMentionForMe(m.text)?' mention-message':'');
    const avatar=document.createElement('div');avatar.className='msg-avatar';avatar.textContent=initials(m.name);
    const body=document.createElement('div');body.className='message-body';
    const meta=document.createElement('div');meta.className='message-meta';const who=document.createElement('strong');who.textContent=m.senderId===state.userId?'You':m.name;const time=document.createElement('time');time.textContent=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});meta.append(who,time);
    const text=document.createElement('div');text.className='message-text';text.textContent=m.text||'';body.append(meta,text);
    const canDeleteContent=m.senderId===state.userId||(c.serverId&&canModerateServer(findServer(c.serverId),state.userId));
    (m.attachments||[]).forEach(file=>{
      const attachmentRow=document.createElement('div');attachmentRow.className='attachment-row';
      const link=document.createElement('button');link.type='button';link.className='file-attachment';link.textContent='📎 '+file.name+' · '+(file.size<1024*1024?Math.max(1,Math.round(file.size/1024))+' KB':(file.size/1024/1024).toFixed(1)+' MB');link.addEventListener('click',()=>downloadAttachment(file));attachmentRow.appendChild(link);
      if(canDeleteContent){const remove=document.createElement('button');remove.type='button';remove.className='attachment-delete member-moderate danger';remove.textContent='×';remove.title='Delete this attachment for connected members';remove.setAttribute('aria-label','Delete attachment '+file.name);remove.onclick=()=>{if(!confirm('Delete '+file.name+' from this message for connected members?'))return;const packet={kind:'attachment-delete',channelId:c.id,messageId:m.id,attachmentId:file.id,issuerId:state.userId,routeId:makeId()};if(deleteAttachmentFromMessage(c,m.id,file.id,state.userId))broadcast(c.id,packet);};attachmentRow.appendChild(remove);}
      body.appendChild(attachmentRow);
    });
    if(canDeleteContent){const actions=document.createElement('div');actions.className='message-actions';const del=document.createElement('button');del.type='button';del.textContent='Delete';del.title='Delete this message';del.onclick=()=>{if(!confirm('Delete this message for connected members?'))return;const packet={kind:'message-delete',channelId:c.id,messageId:m.id,issuerId:state.userId,routeId:makeId()};if(deleteMessage(c,m.id,state.userId))broadcast(c.id,packet);};actions.appendChild(del);body.appendChild(actions);}
    row.append(avatar,body);log.appendChild(row);
  });
  if(wasNearBottom||c.messages.length<4)log.scrollTop=log.scrollHeight;
  refreshFullscreenChatPanels();
}
function renderMembers(){
  const c=findConversation(activeId),list=$('membersList');list.textContent='';if(!c){$('memberCount').textContent='0';return;}
  const server=c.serverId?findServer(c.serverId):null;if(server)refreshServerModeration(server);
  const members=Object.values(c.members).sort((a,b)=>(a.id===state.userId?-1:b.id===state.userId?1:(b.online?1:0)-(a.online?1:0)));
  $('memberCount').textContent=String(members.length);
  const online=members.filter(m=>m.id===state.userId||m.online),offline=members.filter(m=>m.id!==state.userId&&!m.online);
  function addSection(label,items){
    if(!items.length)return;const h=document.createElement('div');h.className='member-section';h.textContent=label+' — '+items.length;list.appendChild(h);
    items.forEach(m=>{
      const row=document.createElement('div');row.className='member';
      const av=document.createElement('div');av.className='member-avatar'+((m.id===state.userId||m.online)?' online':'');av.textContent=initials(m.name);
      const names=document.createElement('div');names.style.minWidth='0';names.style.flex='1';
      const n=document.createElement('div');n.className='member-name';n.textContent=m.id===state.userId?getName()+' (you)':m.name;
      const role=server?roleOf(server,m.id):'',muted=server&&isServerMuted(server,m.id),tempBanned=server&&isServerTempBanned(server,m.id),permanentBanned=!!(server&&(server.banned||[]).includes(m.id));
      const st=document.createElement('div');st.className='member-state';
      st.textContent=(m.id===state.userId?'This device':m.online?'Connected':'Offline')+(m.deviceCode?' · '+m.deviceCode:'')+(role?' · '+role:'')+(muted?' · muted until '+moderationUntilLabel(server.mutedMembers[m.id].until):'')+(tempBanned?' · temp banned until '+moderationUntilLabel(server.tempBans[m.id].until):'')+(permanentBanned?' · permanently banned':'');
      names.append(n,st);row.append(av,names);
      if(server&&server.ownerId===state.userId&&m.id!==server.ownerId){
        const select=document.createElement('select');select.className='member-role-select';['admin','moderator','member'].forEach(value=>{const option=document.createElement('option');option.value=value;option.textContent=value;option.selected=role===value;select.appendChild(option);});
        select.onchange=()=>{try{setServerRole(server,m.id,select.value);}catch(error){showToast(error.message);renderMembers();}};row.appendChild(select);
      }
      if(server&&canModerateServer(server,state.userId)&&m.id!==server.ownerId&&m.id!==state.userId){
        const mute=document.createElement('button');mute.className='member-moderate';mute.textContent=muted?'Unmute':'Mute';
        mute.title=muted?'Remove this member’s mute':'Mute this member for a set number of minutes';
        mute.onclick=()=>{try{if(muted)unmuteServerMember(server,m.id);else{const minutes=promptModerationMinutes('Mute this member',10);if(minutes!==null)setServerMemberMute(server,m.id,minutes);}}catch(error){showToast(error.message||'Could not update mute.');}};
        row.appendChild(mute);
        if(tempBanned||permanentBanned){
          const unban=document.createElement('button');unban.className='member-moderate';unban.textContent='Unban';unban.title=permanentBanned?'Remove this permanent ban':'Lift this temporary ban';
          unban.onclick=()=>{const type=permanentBanned?'permanent':'temporary';if(confirm(type==='permanent'?'Remove this permanent ban?':'Lift this temporary ban now?'))try{unbanServerMember(server,m.id,type);}catch(error){showToast(error.message||'Could not unban this member.');}};
          row.appendChild(unban);
        }else{
          const tempBan=document.createElement('button');tempBan.className='member-moderate danger';tempBan.textContent='Temp ban';tempBan.title='Temporarily block this member from the server';
          tempBan.onclick=()=>{try{const minutes=promptModerationMinutes('Temporarily ban this member',60);if(minutes!==null&&confirm('Temporarily ban this member for '+minutes+' minute(s)?'))tempBanServerMember(server,m.id,minutes);}catch(error){showToast(error.message||'Could not temporarily ban this member.');}};
          row.appendChild(tempBan);
        }
        const kick=document.createElement('button');kick.className='member-moderate';kick.textContent='Kick';kick.onclick=()=>{if(confirm('Remove this member from the server?'))try{moderateServerMember(server,m.id,'kick');}catch(error){showToast(error.message);}};row.appendChild(kick);
        if(server.ownerId===state.userId&&!permanentBanned){const ban=document.createElement('button');ban.className='member-moderate danger';ban.textContent='Ban';ban.onclick=()=>{if(confirm('Permanently ban this member from the server?'))try{moderateServerMember(server,m.id,'ban');}catch(error){showToast(error.message);}};row.appendChild(ban);}
      }
      list.appendChild(row);
    });
  }
  addSection('ONLINE',online);addSection('OFFLINE',offline);
  if(!members.length){const e=document.createElement('div');e.className='empty-list';e.textContent='No members yet.';list.appendChild(e);}
  if(server){const note=document.createElement('div');note.className='server-role-note';note.textContent='Mute blocks server text, voice and video for the selected time. Temporary bans block server access until they expire. These are cooperative browser-side controls, not enforcement by a trusted server.';list.appendChild(note);}
}
function updateConnectionStatus(){const c=findConversation(activeId);if(!c){setStatus('Not connected');$('connectionPill').classList.remove('online');return;}const n=getOpenPeers(c.id).length;setStatus(n?`Connected · ${n} ${n===1?'peer':'peers'}`:'Not connected');$('connectionPill').classList.toggle('online',n>0);}
function createConversation(type,name){
  activeServerId=null;
  const c={id:makeId(),type:type==='group'?'group':'dm',name:escName(name,48)||(type==='group'?'New group':'New DM'),createdAt:Date.now(),updatedAt:Date.now(),serverId:'',channelKind:'text',members:{},messages:[],deletedMessages:[],deletedAttachments:[]};
  c.members[state.userId]={id:state.userId,name:getName(),deviceCode:getDeviceProfileCode(),online:true,joinedAt:Date.now()};state.conversations.push(c);saveState();openConversation(c.id);return c;
}
function addMember(c,id,name,online,deviceCode){
  if(!c||!id)return false;const existed=!!c.members[id],previous=c.members[id]||{};
  c.members[id]={id:String(id),name:escName(name,32)||'Guest',deviceCode:normalizeDeviceProfileCode(deviceCode)||previous.deviceCode||'',online:!!online,joinedAt:existed?previous.joinedAt:Date.now()};
  if(id===state.userId){c.members[id].name=getName();c.members[id].deviceCode=getDeviceProfileCode();}
  return !existed;
}
function promoteToGroup(c){
  if(c.type!=='dm')return;
  const remote=Object.keys(c.members).filter(id=>id!==state.userId);
  if(remote.length>=1){c.type='group';c.name=c.name&&c.name!=='New DM'?c.name+' group':getName()+'’s group';c.updatedAt=Date.now();const routeId=makeId();seenRoutes.add(c.id+'|'+routeId);broadcast(c.id,{kind:'metadata',conversation:{type:c.type,name:c.name},routeId});addSystemMessage(c,'This conversation became a group when another person was invited.');openConversation(c.id);}
}
function encodeSignal(obj){const raw=JSON.stringify(obj);return btoa(unescape(encodeURIComponent(raw)));}
function decodeSignal(value){const s=String(value||'').trim();if(!s)throw new Error('Paste an invite or reply code first.');try{if(s[0]==='{')return JSON.parse(s);return JSON.parse(decodeURIComponent(escape(atob(s.replace(/\s+/g,'')))));}catch(e){throw new Error('That code is not valid. Copy the full code and try again.');}}
function descriptionFromSignal(s){return s&&((s.offer&&s.offer.type)?s.offer:(s.answer&&s.answer.type)?s.answer:(s.description&&s.description.type)?s.description:(s.type&&s.sdp)?s:null);}
function gatherCandidates(pc){return new Promise(resolve=>{if(pc.iceGatheringState==='complete')return resolve();let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);resolve();};const check=()=>{if(pc.iceGatheringState==='complete')finish();};const timer=setTimeout(finish,8000);pc.addEventListener('icegatheringstatechange',check);});}
function getRtcConfig(){const servers=[{urls:['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302','stun:stun.cloudflare.com:3478']}];try{const t=JSON.parse(localStorage.getItem(TURN_KEY)||'null');if(t&&t.urls){servers.push({urls:String(t.urls).split(',').map(x=>x.trim()).filter(Boolean),username:t.username||'',credential:t.credential||''});}}catch(e){}return {iceServers:servers};}
function sendPacket(peer,packet){if(peer&&peer.dc&&peer.dc.readyState==='open'){try{peer.dc.send(JSON.stringify(packet));return true;}catch(e){return false;}}return false;}
function broadcast(convId,packet,exceptPeer){getOpenPeers(convId).forEach(p=>{if(p!==exceptPeer)sendPacket(p,packet);});}
function makeVoiceState(c,roomId){return {conversationId:c.id,roomId:roomId||makeId(),joined:false,stream:null,muted:false,deafened:false,participants:{},peers:new Map()};}
function getVoiceState(convId){return voiceByConversation.get(convId)||null;}
function findJoinedCall(map){
  for(const [conversationId,v] of map){if(v&&v.joined){const c=findConversation(conversationId);if(c)return {c,v};}}
  return null;
}
function renderVoiceDock(){
  const current=findConversation(activeId),currentServer=current&&current.serverId?findServer(current.serverId):null,canJoin=!!(current&&current.serverId&&current.channelKind==='voice'&&!(currentServer&&(isServerBanned(currentServer,state.userId)||isServerMuted(currentServer,state.userId))));
  const currentState=canJoin?getVoiceState(current.id):null;
  const joined=findJoinedCall(voiceByConversation),view=joined||(currentState&&Object.keys(currentState.participants||{}).length?{c:current,v:currentState}:null);
  const button=$('voiceBtn');button.disabled=!canJoin&&!joined;
  const blocked=!!(currentServer&&(isServerBanned(currentServer,state.userId)||isServerMuted(currentServer,state.userId)));
  button.title=canJoin?'Join this voice channel':blocked?'Voice is unavailable while muted or banned':'Voice is only available in server voice channels';
  $('voiceDockControls').classList.toggle('hidden',!view||(!joined&&!canJoin));
  if(!view){button.textContent=blocked?'Unavailable':canJoin?'🎙 Voice':'Voice channels only';return;}
  const people=Object.values(view.v.participants||{}),isJoined=!!joined;
  button.textContent=isJoined?'🎙 In voice':people.length?'Join voice':'🎙 Voice';
  $('voiceJoinBtn').classList.toggle('hidden',isJoined||!people.length);
  $('voiceMuteBtn').classList.toggle('hidden',!isJoined);
  $('voiceDeafenBtn').classList.toggle('hidden',!isJoined);
  $('voiceLeaveBtn').classList.toggle('hidden',!isJoined);
  $('voiceMuteBtn').textContent=view.v.muted?'Unmute mic':'Mic';
  $('voiceMuteBtn').setAttribute('aria-pressed',String(view.v.muted));
  $('voiceDeafenBtn').textContent=view.v.deafened?'Sound on':'Deafen';
  $('voiceDeafenBtn').setAttribute('aria-pressed',String(view.v.deafened));
}
function voiceParticipant(v,id,name,muted,deafened){if(!id)return null;const old=v.participants[id]||{};v.participants[id]={id:String(id),name:escName(name||old.name||'Guest',32)||'Guest',muted:muted===undefined?!!old.muted:!!muted,deafened:deafened===undefined?!!old.deafened:!!deafened};return v.participants[id];}
function markVoiceRoute(c,packet){const key=c.id+'|'+String(packet.routeId||'');if(!packet.routeId||seenVoiceRoutes.has(key))return false;seenVoiceRoutes.add(key);return true;}
function sendVoiceBroadcast(c,packet){const out={...packet,channelId:c.id,routeId:packet.routeId||makeId()};seenVoiceRoutes.add(c.id+'|'+out.routeId);broadcast(c.id,out);}
function sendVoiceTargeted(c,packet){const out={...packet,channelId:c.id,signalId:packet.signalId||makeId()};seenVoiceSignals.add(c.id+'|'+out.signalId);broadcast(c.id,out);}
function renderVoicePanel(){
  const c=findConversation(activeId);let v=c&&c.serverId&&c.channelKind==='voice'?getVoiceState(c.id):null;
  if(c&&c.serverId&&c.channelKind==='voice'&&!v){v=makeVoiceState(c,'voice-'+c.id);voiceByConversation.set(c.id,v);}
  if(!c||!c.serverId||c.channelKind!=='voice'||!v){$('voicePanel').classList.add('hidden');renderVoiceDock();return;}
  const people=Object.values(v.participants||{});
  const visible=v.joined||people.length>0||c.channelKind==='voice';
  $('voicePanel').classList.toggle('hidden',!visible);
  $('voiceTitle').textContent=c.name+' · Voice';
  $('voiceStatus').textContent=v.joined?`You are connected · ${people.length} ${people.length===1?'person':'people'} in voice`:people.length?`${people.length} ${people.length===1?'person is':'people are'} in voice · join to talk`:'Voice room is available';
  const list=$('voiceParticipants');list.textContent='';
  people.sort((a,b)=>a.id===state.userId?-1:b.id===state.userId?1:a.name.localeCompare(b.name)).forEach(person=>{
    const chip=document.createElement('span');chip.className='voice-chip'+(person.muted||person.deafened?' muted':'')+(person.id===state.userId?' you':'');
    chip.textContent=(person.id===state.userId?'You':person.name)+(person.deafened?' · deafened':person.muted?' · muted':'');list.appendChild(chip);
  });
  renderVoiceDock();
}
function applyVoiceAudio(v){
  if(v.stream)v.stream.getAudioTracks().forEach(track=>{track.enabled=!v.muted;});
  v.peers.forEach(rec=>{if(rec.audio)rec.audio.muted=!!v.deafened;});
}
function closeVoicePeer(v,remoteId){const rec=v&&v.peers.get(remoteId);if(!rec)return;try{rec.pc.close();}catch(e){}if(rec.audio){rec.audio.srcObject=null;rec.audio.remove();}v.peers.delete(remoteId);}
function closeVoiceState(v,stopTracks){if(!v)return;Array.from(v.peers.keys()).forEach(id=>closeVoicePeer(v,id));if(stopTracks&&v.stream)v.stream.getTracks().forEach(track=>{try{track.stop();}catch(e){}});v.stream=null;v.joined=false;}
function createVoicePeerRecord(c,v,remoteId,remoteName){
  const pc=new RTCPeerConnection(getRtcConfig());
  const audio=document.createElement('audio');audio.autoplay=true;audio.playsInline=true;audio.muted=!!v.deafened;audio.setAttribute('aria-label','Voice audio from '+(remoteName||'participant'));audio.style.display='none';document.body.appendChild(audio);
  const rec={pc,audio,remoteName:remoteName||'Guest'};v.peers.set(remoteId,rec);
  if(v.stream)v.stream.getAudioTracks().forEach(track=>pc.addTrack(track,v.stream));
  pc.ontrack=e=>{const stream=e.streams&&e.streams[0]?e.streams[0]:new MediaStream([e.track]);audio.srcObject=stream;audio.muted=!!v.deafened;audio.play().catch(()=>{if(activeId===c.id)setVoiceStatus('Voice audio is ready. Check this tab’s audio permissions.');});};
  pc.onconnectionstatechange=()=>{if(pc.connectionState==='failed'){closeVoicePeer(v,remoteId);if(activeId===c.id){setVoiceStatus('Voice connection to '+rec.remoteName+' failed.');renderVoicePanel();}}};
  return rec;
}
function setVoiceStatus(message){$('voiceStatus').textContent=message;}
function maybeStartVoicePeer(c,v,remote){
  if(!v||!v.joined||!remote||!remote.id||remote.id===state.userId||v.peers.has(remote.id))return;
  // A stable peer-ID ordering ensures only one side creates the offer for each pair.
  if(String(state.userId).localeCompare(String(remote.id))>0)return;
  createVoiceOffer(c,v,remote).catch(error=>{console.warn('Could not start voice connection',error);if(activeId===c.id)setVoiceStatus('Could not connect to '+remote.name+'. Check the network and try again.');});
}
async function createVoiceOffer(c,v,remote){
  if(!v.joined||v.roomId!==getVoiceState(c.id)?.roomId||v.peers.has(remote.id))return;
  const rec=createVoicePeerRecord(c,v,remote.id,remote.name);const offer=await rec.pc.createOffer();await rec.pc.setLocalDescription(offer);await gatherCandidates(rec.pc);
  sendVoiceTargeted(c,{kind:'voice-signal',targetId:remote.id,fromId:state.userId,fromName:getName(),roomId:v.roomId,description:{type:rec.pc.localDescription.type,sdp:rec.pc.localDescription.sdp}});
}
async function receiveVoiceSignal(c,packet){
  const v=getVoiceState(c.id);if(!v||!v.joined||v.roomId!==packet.roomId||!packet.fromId||!packet.description)return;
  if(packet.description.type==='offer'){
    let rec=v.peers.get(packet.fromId);if(rec){if(rec.pc.remoteDescription)return;closeVoicePeer(v,packet.fromId);}
    rec=createVoicePeerRecord(c,v,packet.fromId,packet.fromName||'Guest');
    await rec.pc.setRemoteDescription(packet.description);const answer=await rec.pc.createAnswer();await rec.pc.setLocalDescription(answer);await gatherCandidates(rec.pc);
    sendVoiceTargeted(c,{kind:'voice-signal',targetId:packet.fromId,fromId:state.userId,fromName:getName(),roomId:v.roomId,description:{type:rec.pc.localDescription.type,sdp:rec.pc.localDescription.sdp}});
  }else if(packet.description.type==='answer'){
    const rec=v.peers.get(packet.fromId);if(rec&&rec.pc.signalingState==='have-local-offer')await rec.pc.setRemoteDescription(packet.description);
  }
}
function handleVoicePacket(c,peer,packet){
  const kind=packet.kind;
  if(kind==='voice-signal'||kind==='voice-roster'){
    const key=c.id+'|'+String(packet.signalId||'');if(!packet.signalId||seenVoiceSignals.has(key))return;seenVoiceSignals.add(key);
    if(packet.targetId!==state.userId){broadcast(c.id,packet,peer);return;}
    if(kind==='voice-signal'){receiveVoiceSignal(c,packet).catch(error=>{console.warn('Voice signaling failed',error);if(activeId===c.id)setVoiceStatus('Could not establish voice connection. '+(error.message||''));});return;}
    let v=getVoiceState(c.id);if(!v||v.roomId!==packet.roomId)return;
    (Array.isArray(packet.participants)?packet.participants:[]).forEach(person=>{if(person&&person.id!==state.userId){voiceParticipant(v,person.id,person.name,person.muted,person.deafened);maybeStartVoicePeer(c,v,v.participants[person.id]);}});
    renderVoicePanel();return;
  }
  if(kind==='voice-room'){
    if(!markVoiceRoute(c,packet))return;
    if(packet.active){let v=getVoiceState(c.id);if(!v||(!v.joined&&v.roomId!==packet.roomId)){if(v)closeVoiceState(v,true);v=makeVoiceState(c,packet.roomId);voiceByConversation.set(c.id,v);}if(v&&v.roomId===packet.roomId){(packet.participants||[]).forEach(person=>{if(person&&person.id!==state.userId)voiceParticipant(v,person.id,person.name,person.muted,person.deafened);});if(activeId===c.id)renderVoicePanel();}}
    broadcast(c.id,packet,peer);return;
  }
  if(kind==='voice-presence'){
    if(!markVoiceRoute(c,packet))return;
    let v=getVoiceState(c.id);if(!v||v.roomId!==packet.roomId){if(packet.joined){v=makeVoiceState(c,packet.roomId);voiceByConversation.set(c.id,v);}else{broadcast(c.id,packet,peer);return;}}
    const id=String(packet.peerId||'');if(id&&id!==state.userId){
      if(packet.joined){voiceParticipant(v,id,packet.name,packet.muted,packet.deafened);if(c.members[id]){c.members[id].online=true;c.members[id].name=escName(packet.name,32)||c.members[id].name;}if(v.joined)maybeStartVoicePeer(c,v,v.participants[id]);}
      else{delete v.participants[id];closeVoicePeer(v,id);}
    }
    if(!Object.keys(v.participants).length&&!v.joined)voiceByConversation.delete(c.id);
    if(activeId===c.id)renderVoicePanel();broadcast(c.id,packet,peer);return;
  }
  if(kind==='voice-state'){
    if(!markVoiceRoute(c,packet))return;const v=getVoiceState(c.id);const person=v&&v.roomId===packet.roomId?v.participants[String(packet.peerId||'')]:null;
    if(person){person.muted=!!packet.muted;person.deafened=!!packet.deafened;if(activeId===c.id)renderVoicePanel();}broadcast(c.id,packet,peer);return;
  }
  if(kind==='voice-roster-request'){
    if(!markVoiceRoute(c,packet))return;const v=getVoiceState(c.id);
    if(v&&v.joined&&v.roomId===packet.roomId){const participants=Object.values(v.participants).map(person=>({...person}));sendVoiceTargeted(c,{kind:'voice-roster',targetId:String(packet.fromId||''),roomId:v.roomId,participants});}
    broadcast(c.id,packet,peer);return;
  }
}
async function joinVoice(c){
  if(!c||!c.serverId||c.channelKind!=='voice')throw new Error('Voice is only available in a server voice channel.');
  const server=findServer(c.serverId);if(server&&isServerBanned(server,state.userId))throw new Error('You are temporarily or permanently banned from this server.');if(server&&isServerMuted(server,state.userId))throw new Error('You are muted and cannot join voice until your mute expires.');
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)throw new Error('Microphone access is unavailable in this browser context. Use an up-to-date browser and allow microphone access.');
  const old=getVoiceState(c.id);if(old&&old.joined){if(activeId===c.id)renderVoicePanel();return;}
  // One active microphone session per browser tab avoids joining several rooms at once.
  Array.from(voiceByConversation.entries()).forEach(([conversationId,other])=>{if(conversationId!==c.id&&other.joined)leaveVoice(findConversation(conversationId));});
  setVoiceStatus('Requesting microphone permission…');
  const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
  let v=getVoiceState(c.id);if(!v||!Object.keys(v.participants).length){v=makeVoiceState(c,'voice-'+c.id);voiceByConversation.set(c.id,v);}
  const startingRoom=!v.participants||!Object.keys(v.participants).length;
  v.stream=stream;v.joined=true;v.muted=false;v.deafened=false;voiceParticipant(v,state.userId,getName(),false,false);applyVoiceAudio(v);
  if(startingRoom)sendVoiceBroadcast(c,{kind:'voice-room',active:true,roomId:v.roomId,participants:Object.values(v.participants).map(person=>({...person}))});
  sendVoiceBroadcast(c,{kind:'voice-presence',roomId:v.roomId,peerId:state.userId,name:getName(),joined:true,muted:false,deafened:false});
  sendVoiceBroadcast(c,{kind:'voice-roster-request',roomId:v.roomId,fromId:state.userId});
  Object.values(v.participants).forEach(person=>maybeStartVoicePeer(c,v,person));
  if(activeId===c.id)renderVoicePanel();else renderVoiceDock();showToast('Joined voice · microphone is on');
}
function leaveVoice(c){
  if(!c)return;const v=getVoiceState(c.id);if(!v||!v.joined)return;
  sendVoiceBroadcast(c,{kind:'voice-presence',roomId:v.roomId,peerId:state.userId,name:getName(),joined:false});
  delete v.participants[state.userId];closeVoiceState(v,true);
  if(!Object.keys(v.participants).length)voiceByConversation.delete(c.id);
  if(activeId===c.id)renderVoicePanel();else renderVoiceDock();showToast('Left voice');
}
function toggleVoiceMute(){const entry=findJoinedCall(voiceByConversation);if(!entry)return;const {c,v}=entry;v.muted=!v.muted;applyVoiceAudio(v);voiceParticipant(v,state.userId,getName(),v.muted,v.deafened);sendVoiceBroadcast(c,{kind:'voice-state',roomId:v.roomId,peerId:state.userId,muted:v.muted,deafened:v.deafened});renderVoicePanel();}
function toggleVoiceDeafen(){const entry=findJoinedCall(voiceByConversation);if(!entry)return;const {c,v}=entry;v.deafened=!v.deafened;applyVoiceAudio(v);voiceParticipant(v,state.userId,getName(),v.muted,v.deafened);sendVoiceBroadcast(c,{kind:'voice-state',roomId:v.roomId,peerId:state.userId,muted:v.muted,deafened:v.deafened});renderVoicePanel();}

function makeVideoState(c,roomId){return {conversationId:c.id,roomId:roomId||'video-'+c.id,joined:false,watchOnly:false,stream:null,screenStream:null,screenTrack:null,cameraTrack:null,previewStream:null,muted:false,cameraOff:false,participants:{},peers:new Map(),tiles:new Map()};}
function getVideoState(convId){return videoByConversation.get(convId)||null;}
function renderVideoDock(){
  const current=findConversation(activeId),currentServer=current&&current.serverId?findServer(current.serverId):null,canJoin=!!(current&&current.serverId&&current.channelKind==='video'&&!(currentServer&&(isServerBanned(currentServer,state.userId)||isServerMuted(currentServer,state.userId))));
  const currentState=canJoin?getVideoState(current.id):null;
  const joined=findJoinedCall(videoByConversation),view=joined||(currentState&&Object.keys(currentState.participants||{}).length?{c:current,v:currentState}:null);
  const button=$('videoBtn');button.disabled=!canJoin&&!joined;
  const blocked=!!(currentServer&&(isServerBanned(currentServer,state.userId)||isServerMuted(currentServer,state.userId)));
  button.title=canJoin?'Start or watch video in this channel':blocked?'Video is unavailable while muted or banned':'Video is only available in server video channels';
  $('videoDockControls').classList.toggle('hidden',!view||(!joined&&!canJoin));
  if(!view){button.textContent=blocked?'Unavailable':canJoin?'▣ Go live':'Video channels only';return;}
  const people=Object.values(view.v.participants||{});
  const isJoined=!!joined,watchOnly=!!(isJoined&&view.v.watchOnly);
  const streamers=people.filter(person=>person.id!==state.userId&&!person.watchOnly);
  button.textContent=isJoined?(watchOnly?'▣ Go live':'▣ Live now'):'▣ Go live';
  button.title=watchOnly?'Stop watching and start your own stream':'Start your camera and microphone';
  $('videoJoinBtn').classList.toggle('hidden',isJoined||!streamers.length);
  $('videoJoinBtn').textContent='Watch stream';
  $('videoMuteBtn').classList.toggle('hidden',!isJoined||watchOnly);
  $('videoCameraBtn').classList.toggle('hidden',!isJoined||watchOnly);
  $('videoLeaveBtn').classList.toggle('hidden',!isJoined);
  $('videoMuteBtn').textContent=view.v.muted?'Unmute mic':'Mic';
  $('videoCameraBtn').textContent=view.v.cameraOff?'Camera on':'Camera off';
  $('videoCameraBtn').title=view.v.cameraOff?'Turn your camera back on':'Stop sending your camera while staying in the call';
  $('videoLeaveBtn').textContent=watchOnly?'Stop watching':'Leave video';
  $('videoLeaveBtn').title=watchOnly?'Stop watching this stream':'Leave your live video session';
  $('videoMuteBtn').setAttribute('aria-pressed',String(view.v.muted));
  $('videoCameraBtn').setAttribute('aria-pressed',String(view.v.cameraOff));
}
function videoParticipant(v,id,name,muted,cameraOff,watchOnly){
  if(!id)return null;const old=v.participants[id]||{};
  v.participants[id]={id:String(id),name:escName(name||old.name||'Guest',32)||'Guest',muted:muted===undefined?!!old.muted:!!muted,cameraOff:cameraOff===undefined?!!old.cameraOff:!!cameraOff,watchOnly:watchOnly===undefined?!!old.watchOnly:!!watchOnly};
  return v.participants[id];
}
function markVideoRoute(c,packet){const key=c.id+'|'+String(packet.routeId||'');if(!packet.routeId||seenVideoRoutes.has(key))return false;seenVideoRoutes.add(key);return true;}
function sendVideoBroadcast(c,packet){const out={...packet,channelId:c.id,routeId:packet.routeId||makeId()};seenVideoRoutes.add(c.id+'|'+out.routeId);broadcast(c.id,out);}
function sendVideoTargeted(c,packet){const out={...packet,channelId:c.id,signalId:packet.signalId||makeId()};seenVideoSignals.add(c.id+'|'+out.signalId);broadcast(c.id,out);}
function toggleSidebarPanel(side){
  const app=$('app'),isLeft=side==='left',className=isLeft?'sidebar-collapsed':'members-collapsed';
  app.classList.toggle(className);
  const collapsed=app.classList.contains(className),button=$(isLeft?'toggleSidebarBtn':'toggleMembersBtn');
  button.setAttribute('aria-pressed',String(collapsed));
  button.title=collapsed?(isLeft?'Show conversations sidebar':'Show members sidebar'):(isLeft?'Hide conversations sidebar':'Hide members sidebar');
  button.setAttribute('aria-label',button.title);button.textContent=collapsed?(isLeft?'☰':'▥'):(isLeft?'◧':'◨');
  try{localStorage.setItem(isLeft?'orbit-sidebar-left-collapsed':'orbit-sidebar-right-collapsed',String(collapsed));}catch(e){}
}
function restoreSidebarPanels(){
  try{$('app').classList.toggle('sidebar-collapsed',localStorage.getItem('orbit-sidebar-left-collapsed')==='true');$('app').classList.toggle('members-collapsed',localStorage.getItem('orbit-sidebar-right-collapsed')==='true');}catch(e){}
  ['left','right'].forEach(side=>{const isLeft=side==='left',className=isLeft?'sidebar-collapsed':'members-collapsed',collapsed=$('app').classList.contains(className),button=$(isLeft?'toggleSidebarBtn':'toggleMembersBtn');button.setAttribute('aria-pressed',String(collapsed));button.title=collapsed?(isLeft?'Show conversations sidebar':'Show members sidebar'):(isLeft?'Hide conversations sidebar':'Hide members sidebar');button.setAttribute('aria-label',button.title);button.textContent=collapsed?(isLeft?'☰':'▥'):(isLeft?'◧':'◨');});
}
function updateVideoFullscreenButtons(){document.querySelectorAll('.video-tile').forEach(tile=>{const button=tile.querySelector('.video-fullscreen-btn');if(!button)return;const active=document.fullscreenElement===tile||tile.classList.contains('fullscreen-fallback');button.textContent=active?'×':'⛶';button.title=active?'Exit fullscreen':'View video fullscreen';button.setAttribute('aria-label',button.title);});}
async function toggleVideoTileFullscreen(tile,video){
  if(tile.classList.contains('fullscreen-fallback')){tile.classList.remove('fullscreen-fallback');document.body.classList.remove('video-fullscreen-fallback');updateVideoFullscreenButtons();return;}
  if(document.fullscreenElement===tile){try{await document.exitFullscreen();}catch(error){console.warn('Could not exit fullscreen',error);}return;}
  if(tile.requestFullscreen){try{await tile.requestFullscreen();return;}catch(error){console.warn('Native fullscreen unavailable; using visual fullscreen fallback',error);}}
  tile.classList.add('fullscreen-fallback');document.body.classList.add('video-fullscreen-fallback');updateVideoFullscreenButtons();
}
function exitFallbackVideoFullscreen(){const tile=document.querySelector('.video-tile.fullscreen-fallback');if(!tile)return;tile.classList.remove('fullscreen-fallback');document.body.classList.remove('video-fullscreen-fallback');updateVideoFullscreenButtons();}
function buildFullscreenChatPanel(tile){
  if(tile.querySelector('.video-fullscreen-chat'))return;
  tile.classList.add('fullscreen-chat-enabled');
  const panel=document.createElement('aside');panel.className='video-fullscreen-chat';panel.setAttribute('aria-label','Fullscreen chat');
  panel.addEventListener('click',event=>event.stopPropagation());
  const head=document.createElement('div');head.className='video-fullscreen-chat-head';
  const title=document.createElement('strong');title.className='video-fullscreen-chat-title';title.textContent='CHAT';
  const toggle=document.createElement('button');toggle.type='button';toggle.className='video-fullscreen-chat-toggle';toggle.textContent='›';toggle.title='Collapse chat';toggle.setAttribute('aria-label','Collapse chat');toggle.setAttribute('aria-expanded','true');
  toggle.onclick=event=>{event.preventDefault();event.stopPropagation();const collapsed=panel.classList.toggle('collapsed');tile.classList.toggle('fullscreen-chat-collapsed',collapsed);toggle.textContent=collapsed?'‹':'›';toggle.title=collapsed?'Expand chat':'Collapse chat';toggle.setAttribute('aria-label',toggle.title);toggle.setAttribute('aria-expanded',String(!collapsed));};
  head.append(title,toggle);
  const log=document.createElement('div');log.className='video-fullscreen-chat-log';log.setAttribute('aria-live','polite');
  const form=document.createElement('form');form.className='video-fullscreen-chat-form';
  const input=document.createElement('textarea');input.rows=1;input.maxLength=4000;input.placeholder='Message this conversation…';input.setAttribute('aria-label','Send a chat message');
  const send=document.createElement('button');send.type='submit';send.textContent='➤';send.title='Send message';send.setAttribute('aria-label','Send message');
  form.append(input,send);
  const hint=document.createElement('div');hint.className='video-fullscreen-chat-hint';hint.textContent='Enter to send · Shift + Enter for a new line';
  form.addEventListener('submit',event=>{event.preventDefault();try{sendMessage(input.value);input.value='';input.focus();}catch(error){showToast(error.message||'Could not send message.');}});
  input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();form.requestSubmit();}});
  panel.append(head,log,form,hint);tile.appendChild(panel);
}
function ensureVideoTile(v,id,name,local){
  let tile=v.tiles.get(id);
  if(!tile){
    tile=document.createElement('div');tile.className='video-tile';
    const video=document.createElement('video');video.autoplay=true;video.playsInline=true;video.muted=true;video.setAttribute('aria-label',(local?'Your camera':'Video from '+(name||'participant')));
    const placeholder=document.createElement('div');placeholder.className='video-placeholder';placeholder.textContent=initials(name);
    const label=document.createElement('div');label.className='video-name';
    const fullscreen=document.createElement('button');fullscreen.type='button';fullscreen.className='video-fullscreen-btn';fullscreen.textContent='⛶';fullscreen.title='View video fullscreen';fullscreen.setAttribute('aria-label','View video fullscreen');fullscreen.onclick=event=>{event.stopPropagation();toggleVideoTileFullscreen(tile,video);};
    tile.append(video,placeholder,label,fullscreen);buildFullscreenChatPanel(tile);v.tiles.set(id,tile);
  }
  const label=tile.querySelector('.video-name');if(label)label.textContent=local?'You':(name||'Guest');
  const video=tile.querySelector('video');
  const localStream=local?(v.previewStream||v.stream):null;
  if(local&&video&&localStream&&video.srcObject!==localStream){video.srcObject=localStream;video.play().catch(()=>{});tile.classList.toggle('has-video',localStream.getVideoTracks().length>0);}
  const off=local?v.cameraOff:!!(v.participants[id]&&v.participants[id].cameraOff);
  tile.classList.toggle('camera-off',off);
  if(local){const stream=v.previewStream||v.stream;tile.classList.toggle('has-video',!!(stream&&stream.getVideoTracks().length));}
  return tile;
}
function renderVideoPanel(){
  const c=findConversation(activeId);let v=c&&c.serverId&&c.channelKind==='video'?getVideoState(c.id):null;
  if(c&&c.serverId&&c.channelKind==='video'&&!v){v=makeVideoState(c,'video-'+c.id);videoByConversation.set(c.id,v);}
  if(!c||!c.serverId||c.channelKind!=='video'||!v){$('videoPanel').classList.add('hidden');renderVideoDock();return;}
  const people=Object.values(v.participants||{});
  const streamers=people.filter(person=>person.id!==state.userId&&!person.watchOnly);
  const visible=v.joined||streamers.length>0||c.channelKind==='video';
  $('videoPanel').classList.toggle('hidden',!visible);
  $('videoScreenControls').classList.toggle('hidden',!v.joined||v.watchOnly);
  $('videoShareBtn').textContent=v.screenTrack?'Stop screen share':'Share screen';
  $('videoTitle').textContent=c.name+' · Video';
  $('videoStatus').textContent=v.joined?(v.watchOnly?'Watching live video · your camera and microphone are off':'You are live · '+streamers.length+' other '+(streamers.length===1?'person':'people')):streamers.length?(streamers.length+' '+(streamers.length===1?'person is':'people are')+' streaming · choose Watch stream'):'No one is streaming right now';
  const grid=$('videoGrid');grid.textContent='';
  if(v.joined&&!v.watchOnly)grid.appendChild(ensureVideoTile(v,state.userId,getName(),true));
  streamers.sort((a,b)=>a.name.localeCompare(b.name)).forEach(person=>grid.appendChild(ensureVideoTile(v,person.id,person.name,false)));
  refreshFullscreenChatPanels();renderVideoDock();
}
function setVideoStatus(message){$('videoStatus').textContent=message;}
function applyVideoMediaState(v){
  if(v.stream)v.stream.getAudioTracks().forEach(track=>{track.enabled=!v.muted;});
  const tile=v.tiles.get(state.userId);if(tile)tile.classList.toggle('camera-off',!!v.cameraOff);
}
function closeVideoPeer(v,remoteId){
  const rec=v&&v.peers.get(remoteId);if(!rec)return;
  try{rec.pc.close();}catch(e){}
  if(rec.video){rec.video.srcObject=null;}
  if(rec.tile)rec.tile.remove();
  v.tiles.delete(remoteId);v.peers.delete(remoteId);
}
function closeVideoState(v,stopTracks){
  if(!v)return;
  Array.from(v.peers.keys()).forEach(id=>closeVideoPeer(v,id));
  if(stopTracks&&v.stream)v.stream.getTracks().forEach(track=>{try{track.stop();}catch(e){}});
  if(stopTracks&&v.screenStream)v.screenStream.getTracks().forEach(track=>{try{track.stop();}catch(e){}});
  v.stream=null;v.screenStream=null;v.screenTrack=null;v.cameraTrack=null;v.previewStream=null;v.joined=false;
  const local=v.tiles.get(state.userId);if(local){const video=local.querySelector('video');if(video)video.srcObject=null;local.remove();v.tiles.delete(state.userId);}
}
function createVideoPeerRecord(c,v,remoteId,remoteName,answering){
  const pc=new RTCPeerConnection(getRtcConfig());
  const tile=ensureVideoTile(v,remoteId,remoteName,false),video=tile.querySelector('video');
  const rec={pc,tile,video,remoteName:remoteName||'Guest',videoSender:null,audioSender:null};v.peers.set(remoteId,rec);
  if(v.stream){v.stream.getAudioTracks().forEach(track=>{rec.audioSender=pc.addTrack(track,v.stream);});const videoTrack=v.screenTrack||(v.cameraOff?null:v.cameraTrack||v.stream.getVideoTracks()[0]);if(videoTrack)rec.videoSender=pc.addTrack(videoTrack,new MediaStream([videoTrack]));}
  if(v.watchOnly&&!answering){
    const audioTransceiver=pc.addTransceiver('audio',{direction:'recvonly'});
    const videoTransceiver=pc.addTransceiver('video',{direction:'recvonly'});
    rec.audioSender=audioTransceiver.sender;rec.videoSender=videoTransceiver.sender;
  }else if(!rec.videoSender&&!answering){
    const transceiver=pc.addTransceiver('video',{direction:'sendrecv'});rec.videoSender=transceiver.sender;
  }
  pc.ontrack=e=>{
    const stream=e.streams&&e.streams[0]?e.streams[0]:new MediaStream([e.track]);
    video.muted=true;video.srcObject=stream;tile.classList.add('has-video');
    const playIncoming=()=>video.play().catch(()=>{if(activeId===c.id)setVideoStatus('Video is connected. Tap the participant tile to enable sound if needed.');});
    if(video.readyState>=1)playIncoming();else video.onloadedmetadata=playIncoming;
  };
  tile.onclick=()=>{if(!video||!video.srcObject)return;if(!video.muted){video.muted=true;tile.classList.remove('sound-on');setVideoStatus('Incoming video muted. Tap the tile to hear this participant.');}else{video.muted=false;tile.classList.add('sound-on');video.play().then(()=>setVideoStatus('Incoming video and sound are playing.')).catch(()=>{video.muted=true;tile.classList.remove('sound-on');setVideoStatus('Your browser blocked incoming sound. Check tab audio permissions and tap again.');});}};
  pc.onconnectionstatechange=()=>{
    if(pc.connectionState==='failed'){closeVideoPeer(v,remoteId);if(activeId===c.id){setVideoStatus('Video connection to '+rec.remoteName+' failed.');renderVideoPanel();}}
  };
  return rec;
}
function syncVideoSenders(rec){
  if(!rec||!rec.pc)return;
  rec.pc.getTransceivers().forEach(transceiver=>{
    const kind=transceiver.receiver&&transceiver.receiver.track&&transceiver.receiver.track.kind;
    if(kind==='audio')rec.audioSender=transceiver.sender;
    if(kind==='video')rec.videoSender=transceiver.sender;
  });
}
function maybeStartVideoPeer(c,v,remote){
  if(!v||!v.joined||!remote||!remote.id||remote.id===state.userId||v.peers.has(remote.id))return;
  if(v.watchOnly&&remote.watchOnly)return;
  if(String(state.userId).localeCompare(String(remote.id))>0)return;
  createVideoOffer(c,v,remote).catch(error=>{console.warn('Could not start video connection',error);if(activeId===c.id)setVideoStatus('Could not connect to '+remote.name+'. Check the network and try again.');});
}
async function createVideoOffer(c,v,remote){
  if(!v.joined||v.roomId!==getVideoState(c.id)?.roomId||v.peers.has(remote.id))return;
  const rec=createVideoPeerRecord(c,v,remote.id,remote.name);
  const offer=await rec.pc.createOffer();await rec.pc.setLocalDescription(offer);await gatherCandidates(rec.pc);
  sendVideoTargeted(c,{kind:'video-signal',targetId:remote.id,fromId:state.userId,fromName:getName(),roomId:v.roomId,description:{type:rec.pc.localDescription.type,sdp:rec.pc.localDescription.sdp}});
}
async function receiveVideoSignal(c,packet){
  const v=getVideoState(c.id);if(!v||!v.joined||v.roomId!==packet.roomId||!packet.fromId||!packet.description)return;
  if(packet.description.type==='offer'){
    const existing=v.peers.get(packet.fromId);
    if(existing){if(existing.pc.remoteDescription)return;closeVideoPeer(v,packet.fromId);}
    const rec=createVideoPeerRecord(c,v,packet.fromId,packet.fromName||'Guest',true);
    await rec.pc.setRemoteDescription(packet.description);syncVideoSenders(rec);
    const answer=await rec.pc.createAnswer();await rec.pc.setLocalDescription(answer);await gatherCandidates(rec.pc);
    sendVideoTargeted(c,{kind:'video-signal',targetId:packet.fromId,fromId:state.userId,fromName:getName(),roomId:v.roomId,description:{type:rec.pc.localDescription.type,sdp:rec.pc.localDescription.sdp}});
  }else if(packet.description.type==='answer'){
    const rec=v.peers.get(packet.fromId);
    if(rec&&rec.pc.signalingState==='have-local-offer')await rec.pc.setRemoteDescription(packet.description);
  }
}
function handleVideoPacket(c,peer,packet){
  const kind=packet.kind;
  if(kind==='video-signal'||kind==='video-roster'){
    const key=c.id+'|'+String(packet.signalId||'');if(!packet.signalId||seenVideoSignals.has(key))return;seenVideoSignals.add(key);
    if(packet.targetId!==state.userId){broadcast(c.id,packet,peer);return;}
    if(kind==='video-signal'){receiveVideoSignal(c,packet).catch(error=>{console.warn('Video signaling failed',error);if(activeId===c.id)setVideoStatus('Could not establish video connection. '+(error.message||''));});return;}
    const v=getVideoState(c.id);if(!v||!v.joined||v.roomId!==packet.roomId)return;
    (Array.isArray(packet.participants)?packet.participants:[]).forEach(person=>{if(person&&person.id!==state.userId){videoParticipant(v,person.id,person.name,person.muted,person.cameraOff,person.watchOnly);maybeStartVideoPeer(c,v,v.participants[person.id]);}});
    if(activeId===c.id)renderVideoPanel();return;
  }
  if(kind==='video-room'){
    if(!markVideoRoute(c,packet))return;
    if(packet.active){
      let v=getVideoState(c.id);
      if(!v||(!v.joined&&v.roomId!==packet.roomId)){if(v)closeVideoState(v,true);v=makeVideoState(c,packet.roomId);videoByConversation.set(c.id,v);}
      if(v&&v.roomId===packet.roomId)(packet.participants||[]).forEach(person=>{if(person&&person.id!==state.userId)videoParticipant(v,person.id,person.name,person.muted,person.cameraOff,person.watchOnly);});
      if(activeId===c.id)renderVideoPanel();
    }
    broadcast(c.id,packet,peer);return;
  }
  if(kind==='video-presence'){
    if(!markVideoRoute(c,packet))return;
    let v=getVideoState(c.id);
    if(!v||v.roomId!==packet.roomId){
      if(packet.joined){v=makeVideoState(c,packet.roomId);videoByConversation.set(c.id,v);}
      else{broadcast(c.id,packet,peer);return;}
    }
    const id=String(packet.peerId||'');
    if(id&&id!==state.userId){
      if(packet.joined){
        videoParticipant(v,id,packet.name,packet.muted,packet.cameraOff,packet.watchOnly);
        if(c.members[id]){c.members[id].online=true;c.members[id].name=escName(packet.name,32)||c.members[id].name;}
        if(v.joined)maybeStartVideoPeer(c,v,v.participants[id]);
      }else{delete v.participants[id];closeVideoPeer(v,id);}
    }
    if(!Object.keys(v.participants).length&&!v.joined)videoByConversation.delete(c.id);
    if(activeId===c.id)renderVideoPanel();broadcast(c.id,packet,peer);return;
  }
  if(kind==='video-state'){
    if(!markVideoRoute(c,packet))return;
    const v=getVideoState(c.id),person=v&&v.roomId===packet.roomId?v.participants[String(packet.peerId||'')]:null;
    if(person){
      person.muted=!!packet.muted;person.cameraOff=!!packet.cameraOff;
      const tile=v.tiles.get(person.id);if(tile)tile.classList.toggle('camera-off',person.cameraOff);
      if(activeId===c.id)renderVideoPanel();
    }
    broadcast(c.id,packet,peer);return;
  }
  if(kind==='video-roster-request'){
    if(!markVideoRoute(c,packet))return;
    const v=getVideoState(c.id);
    if(v&&v.joined&&v.roomId===packet.roomId){
      const participants=Object.values(v.participants).map(person=>({...person}));
      sendVideoTargeted(c,{kind:'video-roster',targetId:String(packet.fromId||''),roomId:v.roomId,participants});
    }
    broadcast(c.id,packet,peer);return;
  }
}
async function watchVideo(c){
  if(!c||!c.serverId||c.channelKind!=='video')throw new Error('Video is only available in a server video channel.');
  const server=findServer(c.serverId);if(server&&isServerBanned(server,state.userId))throw new Error('You are temporarily or permanently banned from this server.');if(server&&isServerMuted(server,state.userId))throw new Error('You are muted and cannot watch video until your mute expires.');
  const current=getVideoState(c.id);
  if(current&&current.joined){
    if(current.watchOnly){if(activeId===c.id)renderVideoPanel();return;}
    showToast('You are already live in this conversation.');return;
  }
  Array.from(videoByConversation.entries()).forEach(([conversationId,other])=>{if(conversationId!==c.id&&other.joined)leaveVideo(findConversation(conversationId));});
  let v=getVideoState(c.id);
  if(!v){v=makeVideoState(c);videoByConversation.set(c.id,v);}
  v.joined=true;v.watchOnly=true;v.stream=null;v.muted=true;v.cameraOff=true;
  videoParticipant(v,state.userId,getName(),true,true,true);
  sendVideoBroadcast(c,{kind:'video-presence',roomId:v.roomId,peerId:state.userId,name:getName(),joined:true,muted:true,cameraOff:true,watchOnly:true});
  sendVideoBroadcast(c,{kind:'video-roster-request',roomId:v.roomId,fromId:state.userId});
  Object.values(v.participants).forEach(person=>maybeStartVideoPeer(c,v,person));
  if(activeId===c.id)renderVideoPanel();else renderVideoDock();
  showToast('Watching stream · your camera and microphone are off');
}
async function joinVideo(c){
  if(!c||!c.serverId||c.channelKind!=='video')throw new Error('Video is only available in a server video channel.');
  const server=findServer(c.serverId);if(server&&isServerBanned(server,state.userId))throw new Error('You are temporarily or permanently banned from this server.');if(server&&isServerMuted(server,state.userId))throw new Error('You are muted and cannot join video until your mute expires.');
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)throw new Error('Camera and microphone access is unavailable here. Try a recent browser and open Nacreline from a secure context or supported local file.');
  const old=getVideoState(c.id);if(old&&old.joined){if(activeId===c.id)renderVideoPanel();return;}
  Array.from(videoByConversation.entries()).forEach(([conversationId,other])=>{if(conversationId!==c.id&&other.joined)leaveVideo(findConversation(conversationId));});
  setVideoStatus('Requesting camera and microphone permission…');
  const stream=await navigator.mediaDevices.getUserMedia({
    audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},
    video:{facingMode:'user',width:{ideal:1280,max:1920},height:{ideal:720,max:1080},frameRate:{ideal:24,max:30}}
  });
  let v=getVideoState(c.id);
  if(!v||!Object.keys(v.participants).length){v=makeVideoState(c,'video-'+c.id);videoByConversation.set(c.id,v);}
  const startingRoom=!v.participants||!Object.keys(v.participants).length;
  v.stream=stream;v.cameraTrack=stream.getVideoTracks()[0]||null;v.previewStream=stream;v.joined=true;v.watchOnly=false;v.muted=false;v.cameraOff=false;
  videoParticipant(v,state.userId,getName(),false,false,false);applyVideoMediaState(v);
  if(startingRoom)sendVideoBroadcast(c,{kind:'video-room',active:true,roomId:v.roomId,participants:Object.values(v.participants).map(person=>({...person}))});
  sendVideoBroadcast(c,{kind:'video-presence',roomId:v.roomId,peerId:state.userId,name:getName(),joined:true,muted:false,cameraOff:false});
  sendVideoBroadcast(c,{kind:'video-roster-request',roomId:v.roomId,fromId:state.userId});
  Object.values(v.participants).forEach(person=>maybeStartVideoPeer(c,v,person));
  if(activeId===c.id)renderVideoPanel();else renderVideoDock();showToast('Joined video · camera and microphone are on');
}
async function shareScreen(c){
  if(!c)throw new Error('Open a video session first.');const v=getVideoState(c.id);if(!v||!v.joined||v.watchOnly)throw new Error('Join video before sharing your screen.');
  if(v.screenTrack){await stopScreenShare(v);return;}
  if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia)throw new Error('Screen sharing is unavailable in this browser. Use a recent browser over HTTPS or localhost, or continue with camera video.');
  const screen=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:{ideal:15,max:30}},audio:false});const track=screen.getVideoTracks()[0];if(!track)throw new Error('The browser did not provide a screen video track.');
  v.screenStream=screen;v.screenTrack=track;v.previewStream=screen;
  await Promise.allSettled(Array.from(v.peers.values()).filter(rec=>rec.videoSender).map(rec=>rec.videoSender.replaceTrack(track)));
  track.onended=()=>{if(v.screenTrack===track)stopScreenShare(v).catch(error=>console.warn('Could not stop screen share cleanly',error));};
  const local=v.tiles.get(state.userId),video=local&&local.querySelector('video');if(video){video.srcObject=screen;video.play().catch(()=>{});}
  setVideoStatus('Your screen is being shared. Your browser may show a sharing indicator.');renderVideoPanel();showToast('Screen sharing started');
}
async function stopScreenShare(v){if(!v||!v.screenTrack)return;const display=v.screenStream;v.screenTrack.onended=null;v.screenTrack=null;v.screenStream=null;v.previewStream=v.stream;const restore=v.cameraOff?null:(v.cameraTrack&&v.cameraTrack.readyState==='live'?v.cameraTrack:null);await Promise.allSettled(Array.from(v.peers.values()).filter(rec=>rec.videoSender).map(rec=>rec.videoSender.replaceTrack(restore)));if(display)display.getTracks().forEach(track=>{try{track.stop();}catch(e){}});const local=v.tiles.get(state.userId),video=local&&local.querySelector('video');if(video){video.srcObject=v.stream;video.play().catch(()=>{});}renderVideoPanel();setVideoStatus('Screen sharing stopped.');}
function leaveVideo(c){
  if(!c)return;const v=getVideoState(c.id);if(!v||!v.joined)return;
  sendVideoBroadcast(c,{kind:'video-presence',roomId:v.roomId,peerId:state.userId,name:getName(),joined:false});
  delete v.participants[state.userId];closeVideoState(v,true);
  if(!Object.keys(v.participants).length)videoByConversation.delete(c.id);
  if(activeId===c.id)renderVideoPanel();else renderVideoDock();showToast('Left video');
}
function toggleVideoMute(){
  const entry=findJoinedCall(videoByConversation);if(!entry)return;const {c,v}=entry;
  v.muted=!v.muted;applyVideoMediaState(v);videoParticipant(v,state.userId,getName(),v.muted,v.cameraOff);
  sendVideoBroadcast(c,{kind:'video-state',roomId:v.roomId,peerId:state.userId,muted:v.muted,cameraOff:v.cameraOff});renderVideoPanel();
}
async function toggleVideoCamera(){
  const entry=findJoinedCall(videoByConversation);if(!entry)return;const {c,v}=entry;
  if(v.screenTrack)await stopScreenShare(v);
  if(!v.cameraOff){
    v.cameraOff=true;const track=v.stream&&v.stream.getVideoTracks()[0];v.cameraTrack=null;
    if(track){v.peers.forEach(rec=>{if(rec.videoSender)rec.videoSender.replaceTrack(null).catch(error=>console.warn('Could not pause video sender',error));});try{track.stop();}catch(error){}try{v.stream.removeTrack(track);}catch(error){}}
  }else{
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)throw new Error('Camera access is unavailable. Check browser camera permission.');
    setVideoStatus('Starting camera…');const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1280,max:1920},height:{ideal:720,max:1080},frameRate:{ideal:24,max:30}},audio:false});
    const track=camera.getVideoTracks()[0];if(!track)throw new Error('No camera track was returned by the browser.');if(!v.stream)v.stream=new MediaStream();v.stream.addTrack(track);v.cameraTrack=track;v.cameraOff=false;v.previewStream=v.stream;
    const replacements=Array.from(v.peers.values()).filter(rec=>rec.videoSender).map(rec=>rec.videoSender.replaceTrack(track));const results=await Promise.allSettled(replacements);if(results.some(result=>result.status==='rejected'))console.warn('One or more video senders could not resume their camera track');
    const local=v.tiles.get(state.userId),preview=local&&local.querySelector('video');if(preview){preview.srcObject=null;preview.srcObject=v.stream;preview.play().catch(()=>{});}
  }
  applyVideoMediaState(v);videoParticipant(v,state.userId,getName(),v.muted,v.cameraOff);sendVideoBroadcast(c,{kind:'video-state',roomId:v.roomId,peerId:state.userId,muted:v.muted,cameraOff:v.cameraOff});setVideoStatus(v.cameraOff?'Your video is off. You are still connected to call audio.':'Your video is on.');renderVideoPanel();
}
function updateConversationActivity(c){c.updatedAt=Date.now();state.updatedAt=Date.now();if(activeId===c.id){renderMembers();updateConnectionStatus();}renderSidebar();}
function signalingTopic(c){return 'orbit-'+String(c.id||'').replace(/[^A-Za-z0-9_-]/g,'').slice(0,48)+'-r';}
async function publishSignal(c,packet,keepalive){
  if(!c||!c.id)return false;
  c=getTransportConversation(c)||c;
  const envelope={app:'orbit-p2p',conversationId:c.id,sentAt:Date.now(),fromId:state.userId,fromName:getName(),...packet};
  try{
    const response=await fetch(NTFY+signalingTopic(c)+'?cache=no&firebase=no',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(envelope),keepalive:!!keepalive});
    return response.ok;
  }catch(error){console.warn('Nacreline signaling publish failed:',error);return false;}
}
function startSignaling(c){
  if(!c||!window.EventSource)return;
  c=getTransportConversation(c)||c;
  const existing=signalSources.get(c.id);if(existing&&existing.readyState!==2)return;
  try{
    const source=new EventSource(NTFY+signalingTopic(c)+'/sse');signalSources.set(c.id,source);
    source.onopen=()=>{publishSignal(c,{kind:'presence',online:true,peerId:state.userId,name:getName()});};
    source.onmessage=event=>{
      let packet;try{const envelope=JSON.parse(event.data);packet=typeof envelope.message==='string'?JSON.parse(envelope.message):(envelope.message||envelope);}catch(error){return;}
      if(!packet||packet.conversationId!==c.id||packet.fromId===state.userId)return;
      if(packet.sentAt&&Date.now()-Number(packet.sentAt)>120000)return;
      handlePersistentSignal(c,packet).catch(error=>console.warn('Nacreline reconnect signal failed:',error));
    };
    source.onerror=()=>{};
  }catch(error){console.warn('Nacreline signaling could not start:',error);}
}
function markPresence(c,id,name,online){
  if(!id||id===state.userId)return;
  const key=c.id+'|'+id,wasOnline=!!(c.members[id]&&c.members[id].online);
  if(online){
    presenceSeenAt.set(key,Date.now());
    addMember(c,id,name||'Guest',true);if(c.serverId)addServerMember(c.serverId,id,name||'Guest',true);
  }else{
    presenceSeenAt.delete(key);
    if(c.serverId)addServerMember(c.serverId,id,name||'Guest',false);
    if(c.members[id])c.members[id].online=false;
    getPeers(c.id).filter(peer=>peer.remoteId===id&&!peer.closed).forEach(peer=>{try{peer.pc.close();}catch(error){}});
    const pending=pendingReconnects.get(key);if(pending){pendingReconnects.delete(key);try{pending.pc.close();}catch(error){}}
  }
  if(wasOnline!==!!online){saveState();if(activeId===c.id)renderMembers();}
}
async function handlePersistentSignal(c,packet){
  const fromId=String(packet.fromId||'');if(!fromId||fromId===state.userId)return;
  if(packet.kind==='presence'){
    markPresence(c,fromId,packet.fromName||packet.name||'Guest',packet.online===true);
    if(packet.online===true){const key=c.id+'|'+fromId,now=Date.now();if(packet.reply!==true&&now-(presenceReplies.get(key)||0)>60000){presenceReplies.set(key,now);publishSignal(c,{kind:'presence',online:true,peerId:state.userId,name:getName(),reply:true});}if(activeId===c.id)updateConnectionStatus();await maybeStartReconnectOffer(c,{id:fromId,name:packet.fromName||packet.name||'Guest'});}
    return;
  }
  if(packet.targetId&&packet.targetId!==state.userId)return;
  if(packet.kind==='reconnect-offer'){
    if(String(fromId).localeCompare(String(state.userId))>=0)return;
    if(getOpenPeers(c.id).some(peer=>peer.remoteId===fromId))return;
    const key=c.id+'|'+fromId,own=pendingReconnects.get(key);
    if(own&&String(own.offerId)!==String(packet.offerId)){pendingReconnects.delete(key);try{own.pc.close();}catch(error){}}
    if(!packet.offerId||!packet.description||seenReconnectOffers.has(packet.offerId))return;
    seenReconnectOffers.add(packet.offerId);if(seenReconnectOffers.size>300)seenReconnectOffers.delete(seenReconnectOffers.values().next().value);
    await acceptReconnectOffer(c,packet);return;
  }
  if(packet.kind==='reconnect-answer'){
    const key=c.id+'|'+fromId,pending=pendingReconnects.get(key);
    if(!pending||pending.offerId!==packet.offerId||!packet.description)return;
    if(pending.pc.signalingState==='have-local-offer')await pending.pc.setRemoteDescription(packet.description);
  }
}
async function maybeStartReconnectOffer(c,remote){
  if(!c||!remote||!remote.id||remote.id===state.userId)return;
  if(String(state.userId).localeCompare(String(remote.id))>0)return;
  if(getOpenPeers(c.id).some(peer=>peer.remoteId===remote.id))return;
  const key=c.id+'|'+remote.id,now=Date.now();
  if((manualHandshakeUntil.get(c.id)||0)>now)return;
  if(Array.from(pendingOffers.values()).some(item=>item.convId===c.id&&now-Number(item.createdAt||now)<120000))return;
  const current=pendingReconnects.get(key);
  if(current){
    if(current.dc&&current.dc.readyState==='open')return;
    if(now-Number(current.createdAt||now)<45000)return;
    pendingReconnects.delete(key);try{current.pc.close();}catch(error){}
  }
  if(now-(reconnectAttempts.get(key)||0)<180000)return;
  reconnectAttempts.set(key,now);
  const pc=new RTCPeerConnection(getRtcConfig()),dc=pc.createDataChannel('orbit-chat');
  const peer=wire(pc,dc,c.id,remote.name||'Guest');if(!peer){pc.close();return;}
  peer.remoteId=remote.id;peer.reconnectKey=key;
  const offerId=makeId(),record={pc,dc,peer,offerId,createdAt:now};
  pendingReconnects.set(key,record);
  try{
    await pc.setLocalDescription(await pc.createOffer());await gatherCandidates(pc);
    const sent=await publishSignal(c,{kind:'reconnect-offer',targetId:remote.id,offerId,description:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}});
    if(!sent)throw new Error('The signaling service did not accept the reconnect offer.');
  }catch(error){
    pendingReconnects.delete(key);try{pc.close();}catch(closeError){}
    console.warn('Nacreline reconnect offer failed:',error);
  }
}
async function acceptReconnectOffer(c,packet){
  const fromId=String(packet.fromId),key=c.id+'|'+fromId;
  if(getOpenPeers(c.id).some(peer=>peer.remoteId===fromId))return;
  getPeers(c.id).filter(peer=>peer.remoteId===fromId&&!peer.closed).forEach(peer=>{try{peer.pc.close();}catch(error){}});
  const pc=new RTCPeerConnection(getRtcConfig());
  pc.ondatachannel=event=>{const peer=wire(pc,event.channel,c.id,packet.fromName||'Guest');if(peer){peer.remoteId=fromId;peer.reconnectKey=key;}};
  await pc.setRemoteDescription(packet.description);
  await pc.setLocalDescription(await pc.createAnswer());await gatherCandidates(pc);
  const sent=await publishSignal(c,{kind:'reconnect-answer',targetId:fromId,offerId:packet.offerId,description:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}});
  if(!sent)throw new Error('The signaling service did not accept the reconnect answer.');
}
function scanReconnectCandidates(){
  const selected=findConversation(activeId);if(!selected)return;const c=getTransportConversation(selected)||selected;
  const now=Date.now();
  presenceSeenAt.forEach((seenAt,key)=>{
    if(!key.startsWith(c.id+'|')||now-seenAt<75*60*1000)return;
    const id=key.slice(c.id.length+1);
    if(c.members[id]&&c.members[id].online&&!getOpenPeers(c.id).some(peer=>peer.remoteId===id)){if(c.serverId)addServerMember(c.serverId,id,c.members[id].name,false);c.members[id].online=false;presenceSeenAt.delete(key);saveState();if(activeId===c.id)renderMembers();}
  });
  Object.values(c.members).filter(member=>member.id!==state.userId&&member.online).forEach(member=>maybeStartReconnectOffer(c,member));
}
function handleAttachmentPacket(c,peer,packet){
  const fileId=String(packet.attachmentId||(packet.attachment&&packet.attachment.id)||'');
  if(!fileId)return true;
  const key=c.id+'|'+fileId;
  if(packet.kind==='attachment-start'){
    const meta=packet.attachment||{};const chunkCount=Number(meta.chunks)||0,size=Number(meta.size)||0;
    if(size<0||size>MAX_ATTACHMENT_BYTES||chunkCount!==Math.ceil(size/ATTACHMENT_CHUNK_BYTES)||chunkCount>Math.ceil(MAX_ATTACHMENT_BYTES/ATTACHMENT_CHUNK_BYTES)+1)return true;
    const message=c.messages.find(item=>item.id===String(packet.messageId||''));if((c.deletedAttachments||[]).includes(fileId)||!message||!(message.attachments||[]).some(file=>file.id===fileId))return true;
    incomingAttachments.set(key,{messageId:String(packet.messageId||''),meta:{id:fileId,name:escName(meta.name,120)||'attachment',type:String(meta.type||'application/octet-stream'),size},chunks:new Array(chunkCount),received:new Set()});return true;
  }
  const transfer=incomingAttachments.get(key);if(!transfer)return true;
  if(packet.kind==='attachment-chunk'){
    const index=Number(packet.index);if(!Number.isInteger(index)||index<0||index>=transfer.chunks.length||typeof packet.data!=='string'||packet.data.length>20000)return true;
    try{const binary=atob(packet.data),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);if(!transfer.received.has(index)){transfer.received.add(index);transfer.chunks[index]=bytes;}}catch(e){console.warn('Invalid attachment chunk',e);}return true;
  }
  if(packet.kind==='attachment-end'){
    incomingAttachments.delete(key);if((c.deletedAttachments||[]).includes(fileId))return true;
    const message=c.messages.find(item=>item.id===transfer.messageId);if(!message||!(message.attachments||[]).some(file=>file.id===fileId))return true;
    if(transfer.received.size!==transfer.chunks.length){showToast('An attachment transfer was incomplete. Ask the sender to retry.');return true;}
    const blob=new Blob(transfer.chunks,{type:transfer.meta.type});if(blob.size!==transfer.meta.size){showToast('Attachment size did not match; please ask the sender to retry.');return true;}storeAttachmentBlob(fileId,blob).then(()=>{if(activeId===c.id)renderMessages();showToast('Received attachment: '+transfer.meta.name);}).catch(error=>showToast(error.message||'Could not save received attachment'));return true;
  }
  return true;
}
function handlePacket(c,peer,packet){
  if(!packet||typeof packet!=='object')return;
  if(packet.channelId&&packet.channelId!==c.id){
    const target=findConversation(String(packet.channelId));
    if(target&&c.serverId&&target.serverId===c.serverId){handlePacket(target,peer,packet);return;}
  }
  if(packet.kind==='attachment-start'||packet.kind==='attachment-chunk'||packet.kind==='attachment-end'){handleAttachmentPacket(c,peer,packet);return;}
  if(packet.kind==='server-master-request'){
    const server=findServer(String(packet.serverId||'')),route=String(packet.routeId||'');
    if(!server||!route)return;
    const routeKey=server.id+'|'+route;if(seenServerMasterRequests.has(routeKey))return;seenServerMasterRequests.add(routeKey);
    if(server.ownerId===state.userId){const response={kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:route};sendPacket(peer,response);broadcast(server.transportId,response,peer);}
    else{if(String(packet.requesterId||'')===server.ownerId&&canManageServer(server,state.userId))sendPacket(peer,{kind:'server-manifest',server:getServerManifest(server),issuerId:state.userId,routeId:makeId()});broadcast(server.transportId,{...packet},peer);}
    return;
  }
  if(packet.kind==='server-role'){
    const server=findServer(String(packet.serverId||'')),issuer=String(packet.issuerId||''),route=String(packet.routeId||''),routeKey=String(packet.serverId||'')+'|role|'+route;
    if(!server||!route||seenServerControlRoutes.has(routeKey))return;seenServerControlRoutes.add(routeKey);
    if(issuer===server.ownerId&&String(packet.memberId)!==server.ownerId&&['admin','moderator','member'].includes(packet.role)){
      server.roles=server.roles||{};server.roles[String(packet.memberId)]=packet.role;server.masterUpdatedAt=Date.now();saveState();if(activeId&&findConversation(activeId)?.serverId===server.id)renderMembers();broadcast(server.transportId,packet,peer);
    }return;
  }
  if(packet.kind==='server-unban'){
    const server=findServer(String(packet.serverId||'')),issuer=String(packet.issuerId||''),target=String(packet.targetId||''),route=String(packet.routeId||''),routeKey=String(packet.serverId||'')+'|server-unban|'+route;
    if(!server||!target||!route||seenServerControlRoutes.has(routeKey))return;seenServerControlRoutes.add(routeKey);
    const banType=packet.banType==='permanent'?'permanent':packet.banType==='temporary'?'temporary':'';
    const updatedAt=Number(packet.updatedAt)||0;
    const permitted=!!banType&&updatedAt>0&&packet.issuerRole===roleOf(server,issuer)&&canModerateServer(server,issuer)&&target!==server.ownerId&&target!==issuer;
    if(!permitted)return;
    if(banType==='permanent'){
      if(!(server.banned||[]).includes(target))return;
      server.banned=(server.banned||[]).filter(id=>id!==target);
    }else{
      const previous=server.tempBans&&server.tempBans[target];
      if(!previous||!previous.active||Number(previous.updatedAt)>updatedAt)return;
      server.tempBans[target]={until:0,updatedAt,issuerId:issuer,active:false};
    }
    server.masterUpdatedAt=updatedAt;saveState();
    if(activeId&&findConversation(activeId)?.serverId===server.id)renderMembers();
    broadcast(server.transportId,packet,peer);
    if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});
    return;
  }
  if(packet.kind==='server-mute'||packet.kind==='server-unmute'||packet.kind==='server-temp-ban'){
    const server=findServer(String(packet.serverId||'')),issuer=String(packet.issuerId||''),target=String(packet.targetId||''),route=String(packet.routeId||''),routeKey=String(packet.serverId||'')+'|'+packet.kind+'|'+route;
    if(!server||!target||!route||seenServerControlRoutes.has(routeKey))return;seenServerControlRoutes.add(routeKey);
    const permitted=packet.issuerRole===roleOf(server,issuer)&&canModerateServer(server,issuer)&&target!==server.ownerId&&target!==issuer;
    const until=Number(packet.until)||0,updatedAt=Number(packet.updatedAt)||Date.now(),validDuration=until>Date.now()&&until<=Date.now()+7*24*60*60*1000+60000;
    if(!permitted||(packet.kind!=='server-unmute'&&!validDuration))return;
    const moderationMap=packet.kind==='server-temp-ban'?'tempBans':'mutedMembers';
    server[moderationMap]=server[moderationMap]||{};
    const previous=server[moderationMap][target];if(previous&&Number(previous.updatedAt)>updatedAt)return;
    if(packet.kind==='server-temp-ban')server.tempBans[target]={until,updatedAt,issuerId:issuer,active:true};
    else server.mutedMembers[target]={until:packet.kind==='server-mute'?until:0,updatedAt,issuerId:issuer,active:packet.kind==='server-mute'};
    server.masterUpdatedAt=updatedAt;
    if(packet.kind==='server-temp-ban')server.channels.forEach(ch=>{const memberConversation=findConversation(ch.id);if(memberConversation&&memberConversation.members[target])memberConversation.members[target].online=false;});
    disconnectServerMemberMedia(server,target);saveState();if(activeId&&findConversation(activeId)?.serverId===server.id)renderMembers();broadcast(server.transportId,packet,peer);
    if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()});
    if(target===state.userId)showToast(packet.kind==='server-temp-ban'?'You were temporarily banned from this server':'You were muted by a server moderator');
    if(target===state.userId&&activeId&&findConversation(activeId)?.serverId===server.id)updateComposerPermissions(findConversation(activeId));
    return;
  }
  if(packet.kind==='server-kick'||packet.kind==='server-ban'){
    const server=findServer(String(packet.serverId||'')),issuer=String(packet.issuerId||''),target=String(packet.targetId||''),route=String(packet.routeId||''),routeKey=String(packet.serverId||'')+'|'+packet.kind+'|'+route;
    if(!server||!route||seenServerControlRoutes.has(routeKey))return;seenServerControlRoutes.add(routeKey);
    const permitted=packet.issuerRole===roleOf(server,issuer)&&canModerateServer(server,issuer)&&(packet.kind!=='server-ban'||issuer===server.ownerId);
    if(permitted){
      if(packet.kind==='server-ban')server.banned=Array.from(new Set([...(server.banned||[]),target]));
      server.channels.forEach(ch=>{const memberConversation=findConversation(ch.id);if(memberConversation&&memberConversation.members[target])memberConversation.members[target].online=false;});
      disconnectServerMemberMedia(server,target);saveState();if(activeId&&findConversation(activeId)?.serverId===server.id)renderMembers();broadcast(server.transportId,packet,peer);
      if(target===state.userId){removeServerLocally(server.id,packet.kind==='server-ban'?'You were banned from this server':'You were removed from this server');return;}
    }return;
  }
  if(packet.kind==='server-manifest'&&packet.server){
    const existing=findServer(String(packet.server.id||'')),issuer=String(packet.issuerId||'');if(existing&&issuer!==existing.ownerId&&!canManageServer(existing,issuer))return;
    const route=String(packet.server.id||'')+'|'+String(packet.routeId||'');
    if(!packet.routeId||!seenServerRoutes.has(route)){
      if(packet.routeId)seenServerRoutes.add(route);
      const server=upsertServerManifest(packet.server);
      if(server){
        if((server.banned||[]).includes(state.userId)){removeServerLocally(server.id,'This server has blocked your account');return;}
        if(isServerTempBanned(server,state.userId)||isServerMuted(server,state.userId))disconnectServerMemberMedia(server,state.userId);
        server.masterUpdatedAt=Date.now();saveState();renderSidebar();if(activeId&&findConversation(activeId)?.serverId===server.id)updateComposerPermissions(findConversation(activeId));
        broadcast(server.transportId,{...packet,routeId:packet.routeId||makeId()},peer);
        if(server.ownerId===state.userId)broadcast(server.transportId,{kind:'server-sync',server:getServerManifest(server),ownerId:state.userId,routeId:makeId()},peer);
      }
    }
    return;
  }
  if(packet.kind==='server-sync'&&packet.server){
    const existing=findServer(String(packet.server.id||'')),ownerId=String(packet.ownerId||'');
    if(!existing||!ownerId||ownerId!==existing.ownerId||String(packet.server.ownerId||'')!==ownerId)return;
    const route=String(packet.routeId||makeId()),routeKey=existing.id+'|'+route;if(seenServerMasterSyncs.has(routeKey))return;seenServerMasterSyncs.add(routeKey);
    const server=upsertServerManifest(packet.server);
    if(server)server.banned=Array.isArray(packet.server.banned)?Array.from(new Set(packet.server.banned.map(String))).slice(0,500):server.banned;
    if(server&&(server.banned||[]).includes(state.userId)){removeServerLocally(server.id,'This server has blocked your account');return;}
    if(server&&isServerTempBanned(server,state.userId)){disconnectServerMemberMedia(server,state.userId);showToast('You are temporarily banned until '+moderationUntilLabel(server.tempBans[state.userId].until));}
    if(server&&isServerMuted(server,state.userId)){disconnectServerMemberMedia(server,state.userId);showToast('You are muted until '+moderationUntilLabel(server.mutedMembers[state.userId].until));}
    if(server){saveState();renderSidebar();if(activeId&&findConversation(activeId)?.serverId===server.id)updateComposerPermissions(findConversation(activeId));broadcast(server.transportId,{...packet,routeId:route},peer);}
    return;
  }
  if(packet.kind==='server-channel-sync'&&packet.channel){
    const target=findConversation(String(packet.channel.id||''));if(!target||!target.serverId)return;const targetServer=findServer(target.serverId);if(targetServer&&isServerBanned(targetServer,state.userId))return;
    mergeConversationTombstones(target,packet.channel.deletedMessages,packet.channel.deletedAttachments);
    const known=new Set(target.messages.map(message=>message.id));
    (Array.isArray(packet.channel.messages)?packet.channel.messages.slice(-8):[]).forEach(message=>{
      if(!message||!message.id||known.has(String(message.id))||(target.deletedMessages||[]).includes(String(message.id))||typeof message.text!=='string')return;
      known.add(String(message.id));target.messages.push({id:String(message.id),senderId:String(message.senderId||''),name:escName(message.name,32)||'Guest',text:String(message.text||'').slice(0,4000),ts:Number(message.ts)||Date.now(),system:!!message.system,attachments:Array.isArray(message.attachments)?message.attachments.slice(0,4).filter(file=>!(target.deletedAttachments||[]).includes(String(file.id))):[]});
    });
    target.messages=target.messages.slice(-1500);saveState();renderSidebar();
    if(activeId===target.id)renderMessages();
    return;
  }
  if(typeof packet.kind==='string'&&packet.kind.startsWith('video-')){
    const server=c.serverId?findServer(c.serverId):null,senderId=String(packet.peerId||packet.fromId||'');
    if(!c.serverId||c.channelKind!=='video')return;
    if(server&&senderId&&(isServerBanned(server,senderId)||isServerMuted(server,senderId)))return;
    if(server&&Array.isArray(packet.participants))packet={...packet,participants:packet.participants.filter(person=>person&& !isServerBanned(server,String(person.id||''))&&!isServerMuted(server,String(person.id||'')))};
    handleVideoPacket(c,peer,packet);return;
  }
  if(typeof packet.kind==='string'&&packet.kind.startsWith('voice-')){
    const server=c.serverId?findServer(c.serverId):null,senderId=String(packet.peerId||packet.fromId||'');
    if(!c.serverId||c.channelKind!=='voice')return;
    if(server&&senderId&&(isServerBanned(server,senderId)||isServerMuted(server,senderId)))return;
    if(server&&Array.isArray(packet.participants))packet={...packet,participants:packet.participants.filter(person=>person&& !isServerBanned(server,String(person.id||''))&&!isServerMuted(server,String(person.id||'')))};
    handleVoicePacket(c,peer,packet);return;
  }
  if(packet.kind==='member-profile'){
    const id=String(packet.peerId||'');if(!id||id===state.userId||peer.remoteId!==id)return;
    const member=c.members[id];if(!member)return;
    member.name=escName(packet.name,32)||member.name||'Guest';
    const code=normalizeDeviceProfileCode(packet.deviceCode);if(code)member.deviceCode=code;
    saveState();if(activeId===c.id)renderMembers();return;
  }
  if(packet.kind==='hello'){
    const id=String(packet.peerId||'');if(!id||id===state.userId)return;
    const ownServer=c.serverId?findServer(c.serverId):null;
    if(ownServer&&ownServer.ownerId===state.userId&&((ownServer.banned||[]).includes(id)||isServerTempBanned(ownServer,id))){
      const temp=ownServer.tempBans&&ownServer.tempBans[id],blocked=!!(temp&&temp.active&&temp.until>Date.now());
      sendPacket(peer,blocked?{kind:'server-temp-ban',serverId:ownServer.id,targetId:id,until:temp.until,updatedAt:temp.updatedAt,issuerId:state.userId,issuerRole:'owner',routeId:makeId()}:{kind:'server-ban',serverId:ownServer.id,targetId:id,issuerId:state.userId,issuerRole:'owner',routeId:makeId()});
      try{peer.dc.close();peer.pc.close();}catch(e){}return;
    }
    const peerServer=c.serverId?findServer(c.serverId):null;
    if(peerServer&&isServerTempBanned(peerServer,id))return;
    const isDirect=packet.direct===true;
    const isNew=addMember(c,id,packet.name||'Guest',true,packet.deviceCode);if(c.serverId)addServerMember(c.serverId,id,packet.name||'Guest',true,packet.deviceCode);presenceSeenAt.set(c.id+'|'+id,Date.now());
    if(isDirect){peer.remoteId=id;peer.remoteName=escName(packet.name,32)||'Guest';}
    if(isNew)addSystemMessage(c,(escName(packet.name,32)||'Someone')+' joined the conversation.');else{saveState();if(activeId===c.id)renderMembers();}
    const routeId=String(packet.routeId||makeId());
    if(!seenRoutes.has(c.id+'|'+routeId)){seenRoutes.add(c.id+'|'+routeId);broadcast(c.id,{kind:'hello',peerId:id,name:escName(packet.name,32)||'Guest',deviceCode:normalizeDeviceProfileCode(packet.deviceCode),direct:false,routeId},peer);}
    updateConversationActivity(c);return;
  }
  if(packet.kind==='member-left'){
    const id=String(packet.peerId||'');if(!id||id===state.userId)return;
    const routeId=String(packet.routeId||makeId());
    if(!seenRoutes.has(c.id+'|'+routeId)){seenRoutes.add(c.id+'|'+routeId);presenceSeenAt.delete(c.id+'|'+id);if(c.serverId)addServerMember(c.serverId,id,c.members[id]?.name||'Guest',false);if(c.members[id]&&!getOpenPeers(c.id).some(p=>p!==peer&&p.remoteId===id))c.members[id].online=false;saveState();if(activeId===c.id)renderMembers();broadcast(c.id,{kind:'member-left',peerId:id,routeId},peer);}
    return;
  }
  if(packet.kind==='metadata'&&packet.conversation){
    const routeId=String(packet.routeId||makeId());if(seenRoutes.has(c.id+'|'+routeId))return;seenRoutes.add(c.id+'|'+routeId);
    if(packet.conversation.type==='group')c.type='group';if(packet.conversation.name)c.name=escName(packet.conversation.name,48);saveState();if(activeId===c.id)openConversation(c.id);broadcast(c.id,{...packet,routeId},peer);return;
  }
  if(packet.kind==='message-delete'){
    const issuer=String(packet.issuerId||''),route=String(packet.routeId||''),routeKey=c.id+'|delete|'+route;if(!route||seenServerControlRoutes.has(routeKey))return;seenServerControlRoutes.add(routeKey);
    if(deleteMessage(c,String(packet.messageId||''),issuer))broadcast(c.id,packet,peer);return;
  }
  if(packet.kind==='attachment-delete'){
    const issuer=String(packet.issuerId||''),route=String(packet.routeId||''),routeKey=c.id+'|attachment-delete|'+route;if(!route||seenServerControlRoutes.has(routeKey))return;seenServerControlRoutes.add(routeKey);
    if(deleteAttachmentFromMessage(c,String(packet.messageId||''),String(packet.attachmentId||''),issuer))broadcast(c.id,packet,peer);return;
  }
  if(packet.kind==='sync'&&Array.isArray(packet.messages)){
    const tombstonesChanged=mergeConversationTombstones(c,packet.deletedMessages,packet.deletedAttachments);
    let changed=tombstonesChanged;const known=new Set(c.messages.map(m=>m.id));
    packet.messages.slice(-300).forEach(m=>{if(!m||!m.id||known.has(String(m.id))||(c.deletedMessages||[]).includes(String(m.id))||typeof m.text!=='string')return;known.add(String(m.id));c.messages.push({id:String(m.id),senderId:String(m.senderId||''),name:escName(m.name,32)||'Guest',text:String(m.text||'').slice(0,4000),ts:Number(m.ts)||Date.now(),system:!!m.system,attachments:Array.isArray(m.attachments)?m.attachments.slice(0,4).filter(file=>!(c.deletedAttachments||[]).includes(String(file.id))):[]});changed=true;});
    if(changed){c.messages=c.messages.slice(-1500);c.updatedAt=Date.now();saveState();if(activeId===c.id)renderMessages();renderSidebar();}
    return;
  }
  // Accept packets from the previous single-room version as well.
  if(!packet.kind&&typeof packet.text==='string')packet={kind:'message',id:packet.id||makeId(),senderId:packet.senderId||'',name:packet.name||'Guest',text:packet.text,ts:packet.ts};
  if(packet.kind==='message'&&typeof packet.text==='string'){
    const id=String(packet.id||makeId());if(c.messages.some(m=>m.id===id)||(c.deletedMessages||[]).includes(id))return;
    const m={id,senderId:String(packet.senderId||''),name:escName(packet.name,32)||'Guest',text:String(packet.text).slice(0,4000),ts:Number(packet.ts)||Date.now(),system:false,attachments:Array.isArray(packet.attachments)?packet.attachments.slice(0,4):[]};
    if(m.senderId===state.userId)return;
    const server=c.serverId?findServer(c.serverId):null;if(server&&(isServerBanned(server,state.userId)||isServerBanned(server,m.senderId)||isServerMuted(server,m.senderId)))return;
    c.messages.push(m);if(c.messages.length>1500)c.messages=c.messages.slice(-1500);c.updatedAt=Date.now();saveState();if(activeId===c.id)renderMessages();renderSidebar();notifyIncomingMessage(c,m);broadcast(c.id,{kind:'message',channelId:c.id,...m},peer);
  }
}
function wire(pc,dc,convId,remoteName){
  const c=findConversation(convId);if(!c)return null;
  const peer={pc,dc,convId,remoteId:null,remoteName:remoteName||'Guest',closed:false};getPeers(convId).push(peer);
  dc.onopen=()=>{
    const current=findConversation(convId);if(!current)return;
    sendPacket(peer,{kind:'hello',peerId:state.userId,name:getName(),deviceCode:getDeviceProfileCode(),direct:true,routeId:makeId()});
    if(peer.reconnectKey)pendingReconnects.delete(peer.reconnectKey);
    publishSignal(current,{kind:'presence',online:true,peerId:state.userId,name:getName()});
    const myMember=current.members[state.userId];if(myMember){myMember.name=getName();myMember.online=true;}
    if(current.serverId){
      const server=findServer(current.serverId);
      if(server){
        sendPacket(peer,{kind:'server-master-request',serverId:server.id,requesterId:state.userId,routeId:makeId()});
        state.conversations.filter(channel=>channel.serverId===server.id&&(channel.messages.length||(channel.deletedMessages||[]).length||(channel.deletedAttachments||[]).length)).forEach(channel=>{
          sendPacket(peer,{kind:'server-channel-sync',channel:{id:channel.id,messages:channel.messages.slice(-8),deletedMessages:channel.deletedMessages||[],deletedAttachments:channel.deletedAttachments||[]}});
        });
        state.conversations.filter(channel=>channel.serverId===server.id).forEach(channel=>syncAttachments(peer,channel,8).catch(error=>console.warn('Attachment sync failed',error)));
      }
    }else{if(current.messages.length||((current.deletedMessages||[]).length)||((current.deletedAttachments||[]).length))sendPacket(peer,{kind:'sync',messages:current.messages.slice(-300),deletedMessages:current.deletedMessages||[],deletedAttachments:current.deletedAttachments||[]});syncAttachments(peer,current).catch(error=>console.warn('Attachment sync failed',error));}
    updateConversationActivity(current);if(activeId===convId)updateConnectionStatus();
  };
  dc.onmessage=e=>{let packet;try{packet=JSON.parse(e.data);}catch(err){return;}const current=findConversation(convId);if(current)handlePacket(current,peer,packet);};
  function gone(){if(peer.closed)return;peer.closed=true;const arr=getPeers(convId),i=arr.indexOf(peer);if(i>=0)arr.splice(i,1);if(peer.reconnectKey)pendingReconnects.delete(peer.reconnectKey);const current=findConversation(convId);if(current&&peer.remoteId&&!arr.some(p=>p.remoteId===peer.remoteId&&!p.closed)){const seen=presenceSeenAt.get(current.id+'|'+peer.remoteId)||0;if(Date.now()-seen>24*60*1000&&current.members[peer.remoteId])current.members[peer.remoteId].online=false;saveState();if(activeId===convId)renderMembers();}if(current)updateConversationActivity(current);if(activeId===convId)updateConnectionStatus();}
  dc.onclose=gone;dc.onerror=()=>{};pc.onconnectionstatechange=()=>{if(['failed','closed'].includes(pc.connectionState))gone();};
  return peer;
}
function inviteMetadata(c,inviteId){const server=c.serverId?findServer(c.serverId):null;return {app:'orbit-p2p',version:4,kind:'offer',inviteId,conversation:{id:c.id,type:c.type,name:c.type==='dm'?getName():c.name,createdAt:c.createdAt},server:getServerManifest(server),inviter:{id:state.userId,name:getName()}};}
async function makeInvite(c){
  if(!c)throw new Error('Choose a conversation first.');
  c=getTransportConversation(c)||c;
  manualHandshakeUntil.set(c.id,Date.now()+120000);
  promoteToGroup(c);
  const inviteId=makeId(),pc=new RTCPeerConnection(getRtcConfig()),dc=pc.createDataChannel('orbit-chat');wire(pc,dc,c.id,'Guest');
  await pc.setLocalDescription(await pc.createOffer());await gatherCandidates(pc);
  const payload=inviteMetadata(c,inviteId);payload.offer={type:pc.localDescription.type,sdp:pc.localDescription.sdp};
  pendingOffers.set(inviteId,{pc,convId:c.id,createdAt:Date.now()});activeInviteId=inviteId;
  return encodeSignal(payload);
}
function ensureConversationFromInvite(signal){
  const meta=signal.conversation||{},inviter=signal.inviter||{};if(signal.server)upsertServerManifest(signal.server);const id=String(meta.id||makeId());let c=findConversation(id);
  if(!c){const type=meta.type==='group'?'group':'dm';const name=type==='group'?(meta.name||'Group chat'):(inviter.name||'New DM');c={id,type,name:escName(name,48),createdAt:Number(meta.createdAt)||Date.now(),updatedAt:Date.now(),serverId:signal.server?String(signal.server.id||''):'',channelKind:'text',members:{},messages:[]};c.members[state.userId]={id:state.userId,name:getName(),deviceCode:getDeviceProfileCode(),online:true,joinedAt:Date.now()};state.conversations.push(c);}
  else if(meta.type==='group'){c.type='group';if(meta.name)c.name=escName(meta.name,48);}
  if(inviter.id){addMember(c,String(inviter.id),inviter.name||'Guest',true);if(c.serverId)addServerMember(c.serverId,String(inviter.id),inviter.name||'Guest',true);}
  c.updatedAt=Date.now();if(c.serverId)activeServerId=c.serverId;saveState();return c;
}
async function createReply(inviteText){
  const signal=decodeSignal(inviteText);const offer=descriptionFromSignal(signal);if(!offer||offer.type!=='offer')throw new Error('That code is not an invite. Ask for a fresh invite code.');
  const c=ensureConversationFromInvite(signal);manualHandshakeUntil.set(c.id,Date.now()+120000);const pc=new RTCPeerConnection(getRtcConfig());
  pc.ondatachannel=e=>wire(pc,e.channel,c.id,signal.inviter&&signal.inviter.name||'Guest');
  await pc.setRemoteDescription(offer);await pc.setLocalDescription(await pc.createAnswer());await gatherCandidates(pc);
  const answer={app:'orbit-p2p',version:3,kind:'answer',inviteId:String(signal.inviteId||''),conversationId:c.id,answer:{type:pc.localDescription.type,sdp:pc.localDescription.sdp},peer:{id:state.userId,name:getName()}};
  openConversation(c.id);renderSidebar();return encodeSignal(answer);
}
async function connectAnswer(answerText){
  const signal=decodeSignal(answerText),answer=descriptionFromSignal(signal);if(!answer||answer.type!=='answer')throw new Error('That code is not a reply. Ask the other person to create a reply code.');
  let inviteId=String(signal.inviteId||'');let pending=pendingOffers.get(inviteId);
  if(!pending&&signal.conversationId){for(const [key,value] of pendingOffers.entries()){if(value.convId===signal.conversationId){inviteId=key;pending=value;break;}}}
  if(!pending)throw new Error('No matching invite is waiting on this device. Generate a new invite and try again.');
  await pending.pc.setRemoteDescription(answer);pendingOffers.delete(inviteId);if(activeInviteId===inviteId)activeInviteId=null;manualHandshakeUntil.set(pending.convId,Date.now()+120000);
  const c=findConversation(pending.convId);if(c){if(signal.peer&&signal.peer.id){addMember(c,String(signal.peer.id),signal.peer.name||'Guest',true);if(c.serverId)addServerMember(c.serverId,String(signal.peer.id),signal.peer.name||'Guest',true);}addSystemMessage(c,c.serverId?'Server joined. Connecting…':'Invite accepted. Connecting…');openConversation(c.id);}
  return true;
}
function newCode(length){const size=Math.max(6,Math.min(12,Number(length)||6));const a=new Uint32Array(size);if(window.crypto&&crypto.getRandomValues)crypto.getRandomValues(a);else for(let i=0;i<size;i++)a[i]=Math.random()*0xffffffff;let s='';for(let i=0;i<size;i++)s+=ALPHA[a[i]%ALPHA.length];return s;}
function topic(code,suffix){return 'orbitchat-'+code.toUpperCase()+'-'+suffix;}
async function createShortCode(){
  const c=findConversation(activeId);if(!c)throw new Error('Open a conversation first.');
  const invite=await makeInvite(c),code=newCode();const r=await fetch(NTFY+topic(code,'o'),{method:'POST',body:invite});if(!r.ok)throw new Error('The short-code relay could not be reached. Use the long invite code instead.');
  if(shortEventSource)shortEventSource.close();shortEventSource=new EventSource(NTFY+topic(code,'a')+'/sse');
  shortEventSource.onmessage=async e=>{try{const event=JSON.parse(e.data);if(!event.message)return;shortEventSource.close();shortEventSource=null;await connectAnswer(event.message);$('inviteStatus').textContent='Short-code connection accepted.';showToast('Connected to the conversation');}catch(err){$('inviteStatus').textContent=err.message||'Short-code reply failed.';}};
  return code;
}
async function joinShortCode(code){
  code=String(code||'').trim().toUpperCase();if(code.length!==6)throw new Error('Short codes are 6 characters.');
  const r=await fetch(NTFY+topic(code,'o')+'/json?poll=1&since=all');if(!r.ok)throw new Error('Could not reach the short-code relay.');
  const lines=(await r.text()).split('\n').filter(Boolean);let offer=null;lines.forEach(line=>{try{const j=JSON.parse(line);if(j.event==='message'&&j.message)offer=j.message;}catch(e){}});
  if(!offer)throw new Error('No invite found for that code. Check it or ask for a new one.');
  const reply=await createReply(offer);const post=await fetch(NTFY+topic(code,'a'),{method:'POST',body:reply});if(!post.ok)throw new Error('Could not send the reply through the short-code relay.');return true;
}

async function startServerJoinListener(server){
  if(!server||server.ownerId!==state.userId||!server.joinCode||!window.EventSource)return false;
  const existing=serverJoinSources.get(server.id);if(existing&&existing.readyState!==2)return true;
  try{
    const source=new EventSource(NTFY+topic(server.joinCode,'req')+'/sse');serverJoinSources.set(server.id,source);
    source.onmessage=async event=>{
      let request;try{const envelope=JSON.parse(event.data);request=JSON.parse(envelope.message||'{}');}catch(e){return;}
      if(isServerBanned(server,String(request.fromId||'')))return;
      const requestId=String(request.requestId||'').toUpperCase();if(!/^[A-Z2-9]{8}$/.test(requestId)||serverJoinRequestsSeen.has(server.id+'|'+requestId))return;
      const lastIssued=serverJoinLastIssued.get(server.id)||0;if(Date.now()-lastIssued<1800||serverAnswerSources.size>=6)return;serverJoinLastIssued.set(server.id,Date.now());
      serverJoinRequestsSeen.add(server.id+'|'+requestId);if(serverJoinRequestsSeen.size>1000)serverJoinRequestsSeen.clear();
      const current=findServer(server.id),transport=current&&findConversation(current.transportId);if(!current||current.ownerId!==state.userId||!transport)return;
      try{
        const offer=await makeInvite(transport);
        const answerSource=new EventSource(NTFY+topic(current.joinCode,'answer-'+requestId)+'/sse');serverAnswerSources.set(requestId,answerSource);
        answerSource.onmessage=async answerEvent=>{
          let value='';try{const envelope=JSON.parse(answerEvent.data);value=String(envelope.message||'');}catch(e){return;}
          if(!value)return;answerSource.close();serverAnswerSources.delete(requestId);
          try{await connectAnswer(value);showToast('A member joined '+current.name);}catch(error){console.warn('Static server-code answer failed',error);}
        };
        const posted=await fetch(NTFY+topic(current.joinCode,'offer-'+requestId),{method:'POST',headers:{'Content-Type':'text/plain'},body:offer});
        if(!posted.ok){answerSource.close();serverAnswerSources.delete(requestId);throw new Error('Could not publish a fresh server invite.');}
        setTimeout(()=>{if(serverAnswerSources.get(requestId)===answerSource){answerSource.close();serverAnswerSources.delete(requestId);}},60000);
      }catch(error){console.warn('Could not service static server join request',error);}
    };
    source.onerror=()=>{};
    return true;
  }catch(error){console.warn('Could not start server join-code listener',error);return false;}
}
async function joinStaticServerCode(rawCode){
  const code=String(rawCode||'').trim().toUpperCase();if(!/^[A-Z2-9]{10}$/.test(code))throw new Error('Enter the 10-character server join code.');
  if(!window.EventSource)throw new Error('This browser does not support the live join-code listener. Use a regular invite instead.');
  const requestId=newCode(8);
  return new Promise(async(resolve,reject)=>{
    let done=false,source=null,timer=null;
    const finish=(error)=>{if(done)return;done=true;if(timer)clearTimeout(timer);if(source)source.close();if(error)reject(error);else resolve(true);};
    timer=setTimeout(()=>finish(new Error('No server owner responded. Ask them to open Nacreline and try again, or use a regular invite.')),45000);
    try{
      source=new EventSource(NTFY+topic(code,'offer-'+requestId)+'/sse');
      source.onmessage=async event=>{
        let offer='';try{const envelope=JSON.parse(event.data);offer=String(envelope.message||'');}catch(e){return;}
        if(!offer)return;source.close();source=null;
        try{
          const reply=await createReply(offer);
          const response=await fetch(NTFY+topic(code,'answer-'+requestId),{method:'POST',headers:{'Content-Type':'text/plain'},body:reply});
          if(!response.ok)throw new Error('Could not send the join response. Use a regular invite instead.');
          finish();showToast('Join request sent · waiting for the server owner');
        }catch(error){finish(error);}
      };
      const posted=await fetch(NTFY+topic(code,'req'),{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({requestId,fromId:state.userId,fromName:getName(),sentAt:Date.now()})});
      if(!posted.ok)throw new Error('The join-code relay could not be reached.');
    }catch(error){finish(error);}
  });
}
function sendMessage(text,attachments){
  const c=findConversation(activeId);if(!c)return;const value=String(text||'').trim(),files=Array.isArray(attachments)?attachments:[];if(!value&&!files.length)return;
  const server=c.serverId?findServer(c.serverId):null;if(server&&isServerBanned(server,state.userId))throw new Error('You are temporarily or permanently banned from this server.');if(server&&isServerMuted(server,state.userId))throw new Error('You are muted and cannot send messages until your mute expires.');
  const msg={id:makeId(),senderId:state.userId,name:getName(),text:value.slice(0,4000),ts:Date.now(),system:false,attachments:files.slice(0,4)};
  c.messages.push(msg);if(c.messages.length>1500)c.messages=c.messages.slice(-1500);c.updatedAt=Date.now();saveState();renderMessages();renderSidebar();
  broadcast(c.id,{kind:'message',channelId:c.id,...msg});
  files.forEach(file=>getOpenPeers(c.id).forEach(peer=>sendAttachmentToPeer(peer,c,msg,file).catch(error=>console.warn('Attachment transfer failed',error))));
  $('messageInput').value='';resizeComposer();
  if(!getOpenPeers(c.id).length)setStatus('Saved locally · waiting for peers');else updateConnectionStatus();
}
async function sendFiles(files){const c=findConversation(activeId);if(!c)return;const picked=Array.from(files||[]).slice(0,4);if(!picked.length)return;let total=0;const metadata=[];for(const file of picked){if(file.size>MAX_ATTACHMENT_BYTES)throw new Error(file.name+' is larger than the 5 MB per-file limit.');total+=file.size;if(total>10*1024*1024)throw new Error('Choose files totaling 10 MB or less per message.');const id=makeId();await storeAttachmentBlob(id,file);metadata.push({id,name:escName(file.name,120)||'attachment',type:file.type||'application/octet-stream',size:file.size});}sendMessage($('messageInput').value,metadata);$('attachmentInput').value='';showToast('Attachment message sent');}
function wait(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function sendAttachmentToPeer(peer,c,message,meta){const blob=await getAttachmentBlob(meta.id);if(!blob)throw new Error('Local attachment data is missing.');const buffer=await blob.arrayBuffer(),bytes=new Uint8Array(buffer),chunks=Math.ceil(bytes.length/ATTACHMENT_CHUNK_BYTES);if(!sendPacket(peer,{kind:'attachment-start',channelId:c.id,senderId:state.userId,messageId:message.id,attachment:{...meta,chunks}}))return false;for(let index=0;index<chunks;index++){while(peer.dc&&peer.dc.readyState==='open'&&peer.dc.bufferedAmount>384*1024)await wait(40);if(!peer.dc||peer.dc.readyState!=='open')return false;const part=bytes.subarray(index*ATTACHMENT_CHUNK_BYTES,Math.min(bytes.length,(index+1)*ATTACHMENT_CHUNK_BYTES));let binary='';for(let i=0;i<part.length;i+=8192)binary+=String.fromCharCode(...part.subarray(i,Math.min(i+8192,part.length)));if(!sendPacket(peer,{kind:'attachment-chunk',channelId:c.id,senderId:state.userId,attachmentId:meta.id,index,data:btoa(binary)}))return false;}sendPacket(peer,{kind:'attachment-end',channelId:c.id,senderId:state.userId,attachmentId:meta.id});return true;}
async function syncAttachments(peer,c,limit){for(const message of (c.messages||[]).slice(-(Number(limit)||30))){for(const file of message.attachments||[]){try{await sendAttachmentToPeer(peer,c,message,file);}catch(error){console.warn('Could not sync attachment',file.name,error);}}}}
function resizeComposer(){const t=$('messageInput');t.style.height='auto';t.style.height=Math.min(t.scrollHeight,140)+'px';}
async function copyText(text){try{await navigator.clipboard.writeText(text);showToast('Copied to clipboard');}catch(e){const ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');showToast('Copied to clipboard');}catch(x){showToast('Copy failed — select the code manually');}ta.remove();}}
async function exportBackup(){
  const backup=makeSnapshot();backup.attachmentFiles=[];const seen=new Set();let total=0,skipped=0;
  for(const conversation of state.conversations){for(const message of conversation.messages||[]){for(const file of message.attachments||[]){if(seen.has(file.id))continue;seen.add(file.id);try{const blob=await getAttachmentBlob(file.id);if(!blob){skipped++;continue;}if(total+blob.size>18*1024*1024){skipped++;continue;}backup.attachmentFiles.push({id:file.id,dataUrl:await blobToDataUrl(blob)});total+=blob.size;}catch(error){skipped++;}}}}
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='nacreline-chat-backup-'+new Date().toISOString().slice(0,10)+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);showToast(skipped?'Backup exported · '+skipped+' attachment(s) omitted':'Backup exported with local attachments');
}
function importBackup(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=async()=>{try{const data=JSON.parse(r.result);if(!data||!Array.isArray(data.conversations))throw new Error('That file is not an Nacreline chat backup.');if(Array.isArray(data.servers))data.servers.map(normalizeServerRecord).filter(Boolean).forEach(server=>upsertServerManifest(server));const incoming=data.conversations.map(normalizeConversation).filter(Boolean);const byId=new Map(state.conversations.map(c=>[c.id,c]));incoming.forEach(c=>{const old=byId.get(c.id);if(!old)byId.set(c.id,c);else{const known=new Set(old.messages.map(m=>m.id));c.messages.forEach(m=>{if(!known.has(m.id))old.messages.push(m);});old.messages=old.messages.slice(-1500);Object.assign(old.members,c.members);old.updatedAt=Math.max(old.updatedAt,c.updatedAt);}});state.conversations=Array.from(byId.values());state.settings=normalizeSettings(data.settings||state.settings);let restored=0,failed=0;for(const fileEntry of Array.isArray(data.attachmentFiles)?data.attachmentFiles:[]){try{if(fileEntry&&fileEntry.id&&fileEntry.dataUrl){await storeAttachmentBlob(String(fileEntry.id),dataUrlToBlob(fileEntry.dataUrl));restored++;}}catch(error){failed++;}}saveState();applySettings();renderAll();resolve({restored,failed});}catch(e){reject(e);}};r.onerror=()=>reject(new Error('Could not read that file.'));r.readAsText(file);});}
function showCreate(type){selectedType=type||'dm';document.querySelectorAll('.type-option').forEach(b=>b.classList.toggle('active',b.dataset.type===selectedType));updateCreateLabel();$('createName').value='';showModal('createModal');}
function showServerModal(){$('serverNameInput').value='';showModal('serverModal');}
function showChannelModal(){
  if(!findServer(activeServerId)){showToast('Select a server first');return;}
  $('channelNameInput').value='';$('channelKindInput').value='text';showModal('channelModal');
}
function updateCreateLabel(){$('createNameLabel').textContent=selectedType==='group'?'What should the group be called?':'What should this DM be called?';$('createName').placeholder=selectedType==='group'?'e.g. Weekend plans':'Their name (e.g. Alex)';}
function createAndInvite(){const name=escName($('createName').value,48);const c=createConversation(selectedType,name);closeModal('createModal');openInvite(c);}
function openInvite(c){const conv=c||findConversation(activeId);if(!conv)return;activeId=conv.id;$('inviteOut').textContent='Your invite code will appear here.';$('answerInput').value='';$('copyInviteBtn').disabled=true;$('inviteStatus').textContent='';$('connectStatus').textContent='';const server=conv.serverId?findServer(conv.serverId):null;$('serverStaticCodeWrap').classList.toggle('hidden',!server);if(server){$('serverStaticCodeValue').textContent=server.joinCode||'Not available';startServerJoinListener(server);}showModal('inviteModal');}
function loadTurnFields(){try{const t=JSON.parse(localStorage.getItem(TURN_KEY)||'null');if(t){$('turnUrl').value=t.urls||'';$('turnUser').value=t.username||'';$('turnPass').value=t.credential||'';}}catch(e){}}
function loadSettingsFields(){const settings=normalizeSettings(state.settings);$('themeSelect').value=settings.theme;$('accentColor').value=settings.accent;$('densitySelect').value=settings.density;$('fontScaleSelect').value=settings.fontScale;$('desktopNotifications').checked=settings.notifications;$('mentionsOnly').checked=settings.mentionsOnly;$('notificationSound').checked=settings.notificationSound;$('notificationPermissionStatus').textContent=('Notification'in window)?'Browser permission: '+Notification.permission:'Desktop notifications are not supported in this browser.';}
function saveSettingsFields(){state.settings=normalizeSettings({theme:$('themeSelect').value,accent:$('accentColor').value,density:$('densitySelect').value,fontScale:$('fontScaleSelect').value,notifications:$('desktopNotifications').checked,mentionsOnly:$('mentionsOnly').checked,notificationSound:$('notificationSound').checked});applySettings();saveState();showToast('Appearance and notification settings saved');}

// GitHub-backed updater. ZIP downloads keep index.html, nacreline.css, and nacreline.js in sync.
function compareVersions(a,b){
  const clean=v=>String(v||'0').replace(/^v/i,'').split(/[+-]/)[0].split('.').map(x=>{const n=parseInt(x,10);return Number.isFinite(n)?n:0;});
  const av=clean(a),bv=clean(b);for(let i=0;i<Math.max(av.length,bv.length,3);i++){const x=av[i]||0,y=bv[i]||0;if(x!==y)return x>y?1:-1;}return 0;
}
function updateManifestUrl(){return `https://raw.githubusercontent.com/${UPDATE_OWNER}/${UPDATE_REPO}/${UPDATE_BRANCH}/version.json`;}
function updateZipUrl(){return `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/archive/refs/heads/${encodeURIComponent(UPDATE_BRANCH)}.zip`;}
function openUpdateDialog(){$('installedVersion').textContent=APP_VERSION;showModal('updateModal');}
async function checkForUpdates(manual){
  if(manual)openUpdateDialog();
  const status=$('updateStatus'),download=$('downloadUpdateBtn');
  if(manual){status.textContent='Checking GitHub for updates…';download.disabled=true;}
  if(!navigator.onLine){if(manual)status.textContent='You appear to be offline. Connect to the internet and try again.';return;}
  try{
    const response=await fetch(updateManifestUrl()+'?t='+Date.now(),{cache:'no-store',headers:{'Accept':'application/json'}});
    if(!response.ok)throw new Error(`GitHub returned HTTP ${response.status}.`);
    const manifest=await response.json();
    if(!manifest||typeof manifest.version!=='string'||!/^[0-9]+\.[0-9]+\.[0-9]+/.test(manifest.version))throw new Error('The GitHub version.json file is missing a valid version number.');
    try{localStorage.setItem(UPDATE_CHECK_KEY,String(Date.now()));}catch(storageError){}
    if(compareVersions(manifest.version,APP_VERSION)>0){
      const packageUrl=String(manifest.packageUrl||updateZipUrl());
      availableUpdate={version:manifest.version,packageUrl,notes:String(manifest.releaseNotes||'A newer version is available.')};
      status.textContent=`Version ${availableUpdate.version} is available (you have ${APP_VERSION}).`;
      $('updateNotes').textContent=availableUpdate.notes;$('updateNotesWrap').classList.remove('hidden');
      download.disabled=false;download.textContent='Download ZIP update';
      $('checkUpdateBtn').textContent='Update available';$('checkUpdateBtn').classList.add('update-ready');
      if(!manual)showToast(`Nacreline ${availableUpdate.version} is available · tap Updates`);
    }else{
      availableUpdate=null;status.textContent=`You're up to date. Installed version: ${APP_VERSION}.`;
      $('updateNotesWrap').classList.add('hidden');download.disabled=true;download.textContent='Download ZIP update';
      $('checkUpdateBtn').textContent='↻ Updates';$('checkUpdateBtn').classList.remove('update-ready');
      if(manual)showToast('Nacreline is up to date');
    }
  }catch(error){
    if(manual)status.textContent=`Could not check for updates. ${error.message} Make sure the public repository and version.json have been published.`;
    console.warn('Nacreline update check failed:',error);
  }
}
async function downloadAvailableUpdate(){
  if(!availableUpdate)return;
  const btn=$('downloadUpdateBtn');btn.disabled=true;btn.textContent='Opening ZIP…';
  try{
    const target=new URL(availableUpdate.packageUrl||updateZipUrl());
    if(target.protocol!=='https:'||target.hostname!=='github.com')throw new Error('The update package URL must be an HTTPS GitHub download.');
    const a=document.createElement('a');a.href=target.href;a.target='_blank';a.rel='noopener noreferrer';a.style.display='none';
    document.body.appendChild(a);a.click();a.remove();
    $('updateStatus').textContent=`Nacreline ${availableUpdate.version} ZIP opened. Download and extract it to a new folder, keep index.html, nacreline.css, and nacreline.js together, then open index.html.`;
    showToast('Nacreline ZIP update opened');
  }catch(error){$('updateStatus').textContent=`Download failed. ${error.message}`;}
  finally{btn.disabled=false;btn.textContent='Download ZIP update';}
}

// Main interactions
$('newBtn').onclick=()=>showCreate('dm');$('newDmBtn').onclick=()=>showCreate('dm');$('newGroupBtn').onclick=()=>showCreate('group');$('railNew').onclick=()=>showCreate('dm');$('welcomeDm').onclick=()=>showCreate('dm');$('welcomeGroup').onclick=()=>showCreate('group');
$('createServerBtn').onclick=showServerModal;$('serverCreateConfirm').onclick=()=>{try{createServerFromModal();}catch(error){showToast(error.message||'Could not create the server.');}};
$('addChannelBtn').onclick=showChannelModal;$('channelCreateConfirm').onclick=()=>{try{createChannelFromModal();}catch(error){showToast(error.message||'Could not create the channel.');}};
$('welcomeJoin').onclick=()=>showModal('joinModal');$('joinBtn').onclick=()=>showModal('joinModal');$('inviteBtn').onclick=()=>openInvite();
document.querySelectorAll('[data-type]').forEach(b=>b.addEventListener('click',()=>{selectedType=b.dataset.type;document.querySelectorAll('.type-option').forEach(x=>x.classList.toggle('active',x===b));updateCreateLabel();}));
$('createConfirm').onclick=createAndInvite;$('search').addEventListener('input',renderSidebar);
$('messageForm').addEventListener('submit',e=>{e.preventDefault();sendMessage($('messageInput').value);});
$('attachBtn').onclick=()=>$('attachmentInput').click();
$('attachmentInput').onchange=async()=>{try{await sendFiles($('attachmentInput').files);}catch(error){showToast(error.message||'Could not attach these files.');$('attachmentInput').value='';}};
$('messageInput').addEventListener('input',resizeComposer);
$('messageInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendMessage($('messageInput').value);}});
$('makeInviteBtn').onclick=async()=>{try{$('inviteStatus').textContent='Creating invite…';const c=findConversation(activeId);const code=await makeInvite(c);$('inviteOut').textContent=code;$('copyInviteBtn').disabled=false;$('inviteStatus').textContent='Invite ready. Send it to the person you want to add.';}catch(e){$('inviteStatus').textContent=e.message||'Could not create invite.';}};
$('copyInviteBtn').onclick=()=>copyText($('inviteOut').textContent);
$('connectAnswerBtn').onclick=async()=>{try{$('connectStatus').textContent='Connecting…';await connectAnswer($('answerInput').value);$('connectStatus').textContent='Reply accepted. Waiting for the connection to open.';$('answerInput').value='';showToast('Reply accepted');}catch(e){$('connectStatus').textContent=e.message||'Could not connect.';}};
$('shortCodeBtn').onclick=async()=>{try{$('inviteStatus').textContent='Creating short code…';const code=await createShortCode();$('inviteStatus').textContent='Short code: '+code+' · Share it with the other person.';showToast('Short code created: '+code);}catch(e){$('inviteStatus').textContent=e.message||'Could not create short code.';}};
$('makeReplyBtn').onclick=async()=>{try{$('joinStatus').textContent='Preparing reply…';const reply=await createReply($('joinInviteInput').value);$('replyOut').textContent=reply;$('copyReplyBtn').disabled=false;$('joinStatus').textContent='Reply ready. Copy it and send it back to the inviter.';}catch(e){$('joinStatus').textContent=e.message||'Could not create a reply.';}};
$('copyReplyBtn').onclick=()=>copyText($('replyOut').textContent);
$('joinShortBtn').onclick=async()=>{try{$('joinStatus').textContent='Looking up short code…';await joinShortCode($('shortJoinInput').value);$('joinStatus').textContent='Reply sent. The conversation is ready when the inviter connects.';showToast('Joined — connecting…');closeModal('joinModal');}catch(e){$('joinStatus').textContent=e.message||'Could not join with that code.';}};
$('joinStaticServerBtn').onclick=async()=>{try{$('joinStatus').textContent='Requesting a fresh connection from the server owner…';await joinStaticServerCode($('staticServerCodeInput').value);$('joinStatus').textContent='Join response sent. The owner must be online to finish the connection.';closeModal('joinModal');}catch(e){$('joinStatus').textContent=e.message||'Could not join with that code.';}};
$('copyStaticServerCodeBtn').onclick=()=>copyText($('serverStaticCodeValue').textContent);
$('saveTurnBtn').onclick=()=>{try{localStorage.setItem(TURN_KEY,JSON.stringify({urls:$('turnUrl').value,username:$('turnUser').value,credential:$('turnPass').value}));showToast('TURN settings saved');}catch(e){showToast('Could not save TURN settings');}};
$('settingsBtn').onclick=()=>{updateIdentity();loadDeviceIdentityFields();loadTurnFields();loadSettingsFields();$('settingsVersion').textContent=`Nacreline version ${APP_VERSION} · update checks are automatic when online.`;showModal('settingsModal');};
$('applySettingsBtn').onclick=saveSettingsFields;$('enableNotificationsBtn').onclick=()=>requestNotificationPermission().then(loadSettingsFields);
$('voiceBtn').onclick=()=>{const joined=findJoinedCall(voiceByConversation);if(joined){if(activeId!==joined.c.id)openConversation(joined.c.id);$('voicePanel').scrollIntoView({behavior:'smooth',block:'nearest'});return;}const c=findConversation(activeId);if(!c)return;joinVoice(c).catch(error=>{setVoiceStatus(error.message||'Could not join voice.');showToast(error.message||'Could not join voice.');});};
$('videoBtn').onclick=()=>{const joined=findJoinedCall(videoByConversation);if(joined){if(joined.v.watchOnly){const c=joined.c;leaveVideo(c);if(activeId!==c.id)openConversation(c.id);joinVideo(c).catch(error=>{setVideoStatus(error.message||'Could not go live.');showToast(error.message||'Could not go live.');});}else{if(activeId!==joined.c.id)openConversation(joined.c.id);$('videoPanel').scrollIntoView({behavior:'smooth',block:'nearest'});}return;}const c=findConversation(activeId);if(!c)return;joinVideo(c).catch(error=>{setVideoStatus(error.message||'Could not start video.');showToast(error.message||'Could not start video.');});};
$('videoJoinBtn').onclick=()=>{const c=findConversation(activeId);watchVideo(c).catch(error=>{setVideoStatus(error.message||'Could not watch this stream.');showToast(error.message||'Could not watch this stream.');});};
$('videoShareBtn').onclick=()=>{const entry=findJoinedCall(videoByConversation);if(!entry)return;shareScreen(entry.c).catch(error=>{setVideoStatus(error.message||'Could not share screen.');showToast(error.message||'Could not share screen.');});};
$('videoMuteBtn').onclick=toggleVideoMute;$('videoCameraBtn').onclick=()=>toggleVideoCamera().catch(error=>{setVideoStatus(error.message||'Could not change camera.');showToast(error.message||'Could not change camera.');});$('videoLeaveBtn').onclick=()=>{const joined=findJoinedCall(videoByConversation);if(joined)leaveVideo(joined.c);};
$('voiceJoinBtn').onclick=()=>{const c=findConversation(activeId);joinVoice(c).catch(error=>{setVoiceStatus(error.message||'Could not join voice.');showToast(error.message||'Could not join voice.');});};
$('voiceMuteBtn').onclick=toggleVoiceMute;$('voiceDeafenBtn').onclick=toggleVoiceDeafen;$('voiceLeaveBtn').onclick=()=>{const joined=findJoinedCall(voiceByConversation);if(joined)leaveVoice(joined.c);};
$('checkUpdateBtn').onclick=()=>checkForUpdates(true);$('settingsCheckUpdateBtn').onclick=()=>checkForUpdates(true);$('checkAgainBtn').onclick=()=>checkForUpdates(true);$('downloadUpdateBtn').onclick=downloadAvailableUpdate;
$('renameBtn').onclick=()=>{updateIdentity();loadDeviceIdentityFields();loadSettingsFields();showModal('settingsModal');$('profileName').focus();};
$('saveProfileBtn').onclick=()=>{state.name=escName($('profileName').value,20)||'Guest';Object.values(state.conversations).forEach(()=>{});state.conversations.forEach(c=>{if(c.members[state.userId])c.members[state.userId].name=state.name;});try{localStorage.setItem(NAME_KEY,state.name);}catch(e){}updateLocalDeviceCodes();saveState();updateIdentity();renderMembers();closeModal('settingsModal');showToast('Display name saved');};
$('copyDeviceCodeBtn').onclick=()=>copyText(getDeviceProfileCode());$('deviceManagedSelect').onchange=()=>setDeviceManagedStatus($('deviceManagedSelect').value);
$('backupBtn').onclick=exportBackup;$('settingsExportBtn').onclick=exportBackup;$('settingsImportBtn').onclick=()=>$('backupFile').click();
$('backupFile').onchange=async()=>{const file=$('backupFile').files[0];if(!file)return;try{const result=await importBackup(file);closeModal('settingsModal');showToast('Backup imported'+(result&&result.restored?' · '+result.restored+' attachment(s) restored':'')+(result&&result.failed?' · '+result.failed+' file(s) could not be restored':''));}catch(e){showToast(e.message||'Import failed');}finally{$('backupFile').value='';}};
$('clearHistoryBtn').onclick=()=>{if(!confirm('Delete all conversations saved in this browser? This cannot be undone. Export a backup first if you need one.'))return;state.conversations=[];activeId=null;voiceByConversation.forEach(v=>closeVoiceState(v,true));voiceByConversation.clear();videoByConversation.forEach(v=>closeVideoState(v,true));videoByConversation.clear();peersByConversation.forEach(arr=>arr.forEach(p=>{try{p.pc.close();}catch(e){}}));peersByConversation.clear();pendingOffers.forEach(p=>{try{p.pc.close();}catch(e){}});pendingOffers.clear();saveState();renderAll();closeModal('settingsModal');showToast('Local chat history cleared');};
$('mobileNav').onclick=()=>$('sidebar').classList.toggle('mobile-open');
$('toggleSidebarBtn').onclick=()=>toggleSidebarPanel('left');$('toggleMembersBtn').onclick=()=>toggleSidebarPanel('right');
document.addEventListener('fullscreenchange',updateVideoFullscreenButtons);
document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>closeModal(b.dataset.close)));
document.querySelectorAll('.modal-backdrop').forEach(m=>m.addEventListener('click',e=>{if(e.target===m)closeModal(m.id);}));
document.addEventListener('keydown',e=>{if(e.key==='Escape'){document.querySelectorAll('.modal-backdrop.show').forEach(m=>closeModal(m.id));exitFallbackVideoFullscreen();}});

// Startup and persistence recovery
loadLocal();updateLocalDeviceCodes(false);updateIdentity();loadDeviceIdentityFields();loadTurnFields();applySettings();restoreSidebarPanels();renderAll();state.servers.forEach(server=>startServerJoinListener(server));
$('installedVersion').textContent=APP_VERSION;
// Check once on startup, then periodically while online. Users always choose whether to download.
setTimeout(()=>checkForUpdates(false),1800);
setInterval(()=>{if(navigator.onLine)checkForUpdates(false);},6*60*60*1000);
setInterval(()=>{if(document.visibilityState==='visible')signalSources.forEach((source,convId)=>{if(source&&source.readyState!==2){const c=findConversation(convId);if(c)publishSignal(c,{kind:'presence',online:true,peerId:state.userId,name:getName()});}});scanReconnectCandidates();},30*60*1000);
setInterval(scanReconnectCandidates,30000);
setInterval(()=>{let changed=false;(state.servers||[]).forEach(server=>{if(refreshServerModeration(server))changed=true;});if(activeId){const current=findConversation(activeId);updateComposerPermissions(current);if(changed&&current&&current.serverId)renderMembers();}},30000);
hydrateFromDatabase();
if(!window.RTCPeerConnection){$('welcome').querySelector('p').textContent='This browser does not support WebRTC. Try a recent version of Chrome, Firefox, Safari, or Edge.';}
// Keep local presence accurate when the app returns to the foreground.
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){state.conversations.forEach(c=>{if(c.members[state.userId]){c.members[state.userId].online=true;c.members[state.userId].name=getName();c.members[state.userId].deviceCode=getDeviceProfileCode();}});const current=findConversation(activeId);if(current){startSignaling(current);publishSignal(current,{kind:'presence',online:true,peerId:state.userId,name:getName()});}if(activeId)updateConnectionStatus();}});
})();
