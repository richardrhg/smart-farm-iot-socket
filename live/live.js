'use strict';
const BASE='/api/v1/demo';
const $=s=>document.querySelector(s);
const names={rain:'下大雨',drought:'大乾旱'};
const format=n=>Number(n).toLocaleString('en-US');
const store={
 get(k,scope='localStorage'){try{return window[scope].getItem('farm21.'+k)}catch{return null}},
 set(k,v,scope='localStorage'){try{window[scope].setItem('farm21.'+k,v)}catch{}}
};
async function request(path,body,token){
 const control=new AbortController(),timer=setTimeout(()=>control.abort(),4500);
 try{
  const headers={'Content-Type':'application/json'};
  if(token)headers['X-Demo-Token']=token;
  const response=await fetch(BASE+path,{cache:'no-store',signal:control.signal,...(body===undefined?{}:{method:'POST',headers,body:JSON.stringify(body)})});
  const payload=await response.json();
  if(!response.ok||!payload.success)throw Object.assign(new Error(payload.error?.message||'平台暫時無法處理'),{code:payload.error?.code,status:response.status});
  return payload.data
 }finally{clearTimeout(timer)}
}
let state=null,deadline=0,stream=null,revision=0,loading=false,poll=0,lastSync=0;
const timeLeft=()=>Math.max(0,deadline-performance.now());
function status(text,online=false){
 const el=$('#status');el.textContent=text;el.classList.toggle('online',online)
}
function applyState(data){
 const prev=state;
 state=data;
 deadline=performance.now()+(data.phase==='open'?Math.max(0,Date.parse(data.ends_at)-Date.parse(data.server_time)):0);
 lastSync=performance.now();render(prev);score();tick()
}
async function refresh(){
 if(loading)return;
 const seq=revision;loading=true;
 try{const data=await request('/state');if(seq===revision)applyState(data)}
 catch{if(poll)status('重新連線中')}finally{loading=false}
}
function fallback(){
 status('重新連線中');
 if(!poll){refresh();poll=setInterval(refresh,1000)}
}
function connect(events){
 if(location.protocol==='file:'){status('需從伺服器開啟');return}
 if(!window.EventSource){fallback();return}
 stream=new EventSource(BASE+'/events');stream.onerror=fallback;
 stream.addEventListener('state',e=>{
  revision++;clearInterval(poll);poll=0;status('已連線',true);applyState(JSON.parse(e.data))
 });
 for(const type of ['join','tap',...Object.keys(events).filter(k=>!['join','tap'].includes(k))]){
  stream.addEventListener(type,e=>{
   if(!state)return;
   const data=JSON.parse(e.data);
   if(type==='join'||type==='tap'){
    revision++;if(data.players)state.players=data.players;if(data.totals)state.totals=data.totals;score()
   }
   events[type]?.(data)
  })
 }
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
 addEventListener('pageshow',e=>{if(e.persisted)refresh()});
 addEventListener('online',refresh);
 setInterval(()=>{if(state?.phase==='open'){tick();if(!timeLeft()&&performance.now()-lastSync>1000)refresh()}},100);
}
function mergeTotals(totals){
 if(!totals)return;
 for(const side of Object.keys(names))state.totals[side]=Math.max(totals[side],state.totals[side]);
 score()
}
function counter(){
 const left=Math.ceil(timeLeft()/1000);
 $('#seconds').textContent=String(left).padStart(2,'0');
 $('#seconds').classList.toggle('urgent',left<=5);
 return left
}
function voters(){const p=state.players||{};return {rain:p.rain||0,drought:p.drought||0,all:(p.rain||0)+(p.drought||0)}}
function tug(){
 const {rain,drought}=state.totals,taps=rain+drought,p=voters(),done=!['idle','open'].includes(state.phase);
 // No taps yet: show the side names only, not "0 vs 0".
 $('#rainTotal').textContent=taps?format(rain):'';$('#droughtTotal').textContent=taps?format(drought):'';
 $('#voters').textContent=p.all?(done?'共 ':'已有 ')+format(p.all)+' 人'+(done?'投票':'參與')+' · 下大雨 '+format(p.rain)+' 人 · 大乾旱 '+format(p.drought)+' 人'
  :(done?'這輪沒有人投票':'還沒有人加入，搶第一個！');
 $('#rope').style.setProperty('--split',(rain+drought?100*rain/(rain+drought):50)+'%')
}
function fly(layer,text,kind,from,to,duration,limit){
 if(layer.childElementCount>=limit)return;
 const tag=document.createElement('b');tag.className='packet '+kind;tag.textContent=text;layer.append(tag);
 const move=([x,y])=>'translate('+x+'px,'+y+'px) translate(-50%,-50%)';
 const anim=tag.animate([{transform:move(from)+' scale(.6)',opacity:0},{opacity:1,offset:.14},{opacity:1,offset:.82},{transform:move(to),opacity:0}],{duration,easing:'steps(8,end)'});
 anim.onfinish=()=>tag.remove()
}
