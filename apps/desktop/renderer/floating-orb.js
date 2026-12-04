/** A presentation-only renderer: capture continues in the retained primary document. */
import { TideOrbController } from './tide-orb.js'
const bridge=globalThis.dshFloatingOrb
const host=document.getElementById('floating-orb-host')
if(bridge&&host){
 const orb=new TideOrbController(document,{host,floating:true})
 const button=document.createElement('button');button.id='floating-trigger';button.type='button';host.append(button)
 const label=document.createElement('p');label.id='floating-label';host.append(label)
 let recording=false,subscribed=false
 const apply=snapshot=>{orb.channels=snapshot.channels;orb.config={...orb.config,...snapshot.config};recording=snapshot.recording;orb.applyConfig(false);orb.update();button.disabled=!recording&&orb.state==='think';button.setAttribute('aria-label',recording?'结束录音':orb.state==='wait'?'打开应用处理提示':'开始语音录音');label.textContent=recording?'录音中':orb.state==='think'?'处理中':orb.state==='wait'?'需要你':'点击唤醒';button.title=orb.accessible.textContent}
 const unsubscribe=bridge.subscribe(snapshot=>{subscribed=true;apply(snapshot)})
 void bridge.read().then(snapshot=>{if(!subscribed)apply(snapshot)}).catch(()=>{label.textContent='请打开应用'})
 button.onclick=()=>{button.disabled=true;void bridge.trigger().catch(()=>{label.textContent='请打开应用'}).finally(()=>{button.disabled=!recording&&orb.state==='think'})}
 window.addEventListener('pagehide',()=>{unsubscribe();orb.dispose()},{once:true})
}
