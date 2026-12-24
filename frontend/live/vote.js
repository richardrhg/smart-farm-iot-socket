'use strict';
let client_id=store.get('client');
if(!/^[A-Za-z0-9_-]{8,64}$/.test(client_id||'')){
 client_id=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');store.set('client',client_id)
}
let side='',pre='',pending=0,count=0,joining=false,sending=false,epoch=0;
const msg=text=>$('#message').textContent=text;
const key=()=>state.round_id+'@'+state.ends_at;
function remember(){store.set('joined',JSON.stringify({id:key(),side,count}))}
function chooseButtons(){
 for(const b of document.querySelectorAll('[data-side]')){
  b.disabled=joining;b.setAttribute('aria-pressed',String(b.dataset.side===pre))
 }
}
function render(prev){
 const idle=state.phase==='idle',open=state.phase==='open';
 if(!prev||prev.round_id!==state.round_id||prev.ends_at!==state.ends_at||prev.phase!==state.phase){
  epoch++;pending=0;joining=sending=false;side='';count=0;msg('');
  let saved;try{saved=JSON.parse(store.get('joined'))}catch{}
  if(open&&saved?.id===key()&&names[saved.side]){side=saved.side;count=saved.count||0}
  const pick=pre;pre='';
  if(open&&!side&&pick)join(pick)
 }
 const active=open&&side,won=names[state.winner];
 $('#choose').hidden=!(idle||open&&!side);$('#play').hidden=!active;$('#clock').hidden=!open;
 $('#totals').hidden=idle;$('#winner').hidden=idle||open||!won;
 let title,hint;
 if(idle){title='等主持人開始';hint=pre?'已預選「'+names[pre]+'」，開局自動加入':'先選一邊，開局後就能連點！'}
 else if(active){title=names[side];hint=side==='rain'?'連點讓雨下得更大！':'連點讓農田更乾！';
  $('#tap').className=side;$('#mine').textContent=format(count);
  if($('#face').dataset.sideName!==side){$('#face').innerHTML=Art[side];$('#face').dataset.sideName=side}
 }else if(open){title='天氣由你決定';hint='選一邊開始連點，加入後不能換邊'}
 else{title=state.phase==='error'?'平台處理中':(won?won+'獲勝！':'正在結算');hint=(state.tie_break?'平手抽籤 · ':'')+(voters().all?'共 '+format(voters().all)+' 人投票，':'')+'請看大螢幕';$('#winner').innerHTML=Art[state.winner]||''}
 $('#title').textContent=title;$('#hint').textContent=hint;chooseButtons();
}
function tick(){
 const over=state.phase==='open'&&!counter();
 $('#tap').disabled=over;
 if(over){$('#hint').textContent='時間到，正在結算…';for(const b of document.querySelectorAll('[data-side]'))b.disabled=true}
}
function score(){tug()}
async function join(pick){
 if(joining||!timeLeft()||side)return;
 const id=epoch;joining=true;chooseButtons();msg('加入中…');
 try{
  const data=await request('/join',{client_id,side:pick});
  if(epoch!==id||data.round_id!==state.round_id)return;
  side=data.side;remember();mergeTotals(data.totals);msg(side===pick?'':'已恢復原本的陣營');
 }catch(e){if(epoch===id){
  if(e.code==='SIDE_LOCKED'){side=pick==='rain'?'drought':'rain';remember();msg('已恢復原本的陣營')}
  else{msg(e.code?e.message:'連線不穩，請再選一次');refresh()}
 }}finally{if(epoch===id){joining=false;render(state);tick()}}
}
for(const b of document.querySelectorAll('[data-side]'))b.onclick=()=>{
 const pick=b.dataset.side;
 if(state.phase==='idle'){pre=pick===pre?'':pick;render(state)}
 else if(state.phase==='open')join(pick)
};
const tap=$('#tap');
tap.onclick=()=>{
 if(!side||!timeLeft()||state.phase!=='open')return;
 pending++;count++;remember();$('#mine').textContent=format(count);navigator.vibrate?.(10);
};
async function flush(){
 if(sending||!side||!pending||state.phase!=='open'||!timeLeft())return;
 const id=epoch,taps=Math.min(pending,30);
 pending-=taps;sending=true;
 const rect=tap.getBoundingClientRect(),x=rect.left+rect.width/2;
 fly($('#flying'),'HTTP POST /tap +'+taps,side,[x,rect.top+25],[x,rect.top-92],640,4);
 try{
  const data=await request('/tap',{client_id,side,taps});
  if(epoch===id&&data.round_id===state.round_id){mergeTotals(data.totals);msg('')}
 }catch(e){
  if(id!==epoch)return;
  if(e.status===429||e.code==='TOO_FAST'){pending+=taps;msg('正在補送點擊…')}
  else if(e.code==='SIDE_LOCKED'){side=side==='rain'?'drought':'rain';pending=0;count=0;remember();render(state);msg('已恢復原本的陣營')}
  else{msg(e.code?e.message:'這批點擊未確認，請看總分');refresh()}
 }finally{if(id===epoch)sending=false}
}
setInterval(flush,400);connect({});
