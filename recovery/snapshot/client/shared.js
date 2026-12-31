if (window.XLSX) {
// Shared app controls. Native form values/events remain the source of truth.
(() => {
  const node=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;};
  const emit=input=>{input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));};
  const usable=input=>input?.isConnected&&!input.matches(':disabled')&&!input.closest('[hidden]');
  const icon=kind=>kind==='time'?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4m8-4v4M4 10h16"/></svg>';
  const button=(text,cls='btn ghost sm')=>{const n=node('button',text,cls);n.type='button';return n;};

  // Explicit, cancellable in-app messages; no confirmation is accepted automatically.
  const message=node('dialog',undefined,'ui-dialog ui-message');message.setAttribute('aria-labelledby','uiMessageTitle');message.setAttribute('aria-describedby','uiMessageText');
  message.innerHTML='<form method="dialog"><div class="ui-dialog-head"><h3 id="uiMessageTitle"></h3><button type="button" class="ui-dialog-close" data-close aria-label="닫기">×</button></div><p id="uiMessageText" class="ui-dialog-message"></p><input type="password" id="uiMessageInput" aria-label="파일 암호" autocomplete="off" hidden><div class="ui-dialog-actions"><button type="button" class="btn ghost" data-cancel>취소</button><button type="submit" class="btn" data-accept>확인</button></div></form>';
  document.body.append(message);
  let queue=[],activeMessage=null;
  function nextMessage(){
    if(activeMessage||!queue.length)return;activeMessage=queue.shift();
    const {kind,text}=activeMessage;
    message.querySelector('h3').textContent=kind==='prompt'?'파일 암호 입력':kind==='confirm'?'확인해 주세요':'안내';
    message.querySelector('p').textContent=String(text);
    const input=message.querySelector('input');input.hidden=kind!=='prompt';input.value='';
    message.querySelector('[data-cancel]').hidden=kind==='alert';message.returnValue='';message.showModal();
    (kind==='prompt'?input:message.querySelector(kind==='confirm'?'[data-cancel]':'[data-accept]')).focus();
  }
  for(const sel of ['[data-cancel]','[data-close]'])message.querySelector(sel).onclick=()=>message.close('cancel');
  message.querySelector('form').addEventListener('submit',e=>{e.preventDefault();message.close('accept');});
  message.addEventListener('close',()=>{
    if(!activeMessage)return;const item=activeMessage;activeMessage=null;
    const accepted=message.returnValue==='accept',value=message.querySelector('input').value;message.querySelector('input').value='';
    item.resolve(item.kind==='prompt'?(accepted?value:null):accepted);queueMicrotask(nextMessage);
  });
  const ask=(kind,text)=>new Promise(resolve=>{queue.push({kind,text,resolve});nextMessage();});
  window.EnticketUI={alert:text=>ask('alert',text),confirm:text=>ask('confirm',text),prompt:text=>ask('prompt',text)};

  // CSS base-select covers Chromium. Other engines receive the same app listbox.
  if(!CSS.supports('appearance','base-select')){
    const popup=node('div',undefined,'ui-select-popup');popup.id='uiSelectOptions';popup.setAttribute('role','listbox');popup.setAttribute('popover','manual');popup.hidden=true;
    let target=null,active=-1,search='',searchTime=0;const optionAria=new Map();
    const enabled=option=>!!option&&!option.disabled&&!option.closest('optgroup[disabled]')&&!option.hidden;
    function close(){
      if(!target)return;target.setAttribute('aria-expanded','false');target.removeAttribute('aria-activedescendant');target=null;
      for(const [option,value]of optionAria){if(value===null)option.removeAttribute('aria-hidden');else option.setAttribute('aria-hidden',value);}optionAria.clear();
      if(popup.hidePopover&&popup.matches(':popover-open'))popup.hidePopover();popup.hidden=true;
    }
    function place(){
      if(!target)return;if(!usable(target)||!target.getClientRects().length){close();return;}
      const r=target.getBoundingClientRect(),v=window.visualViewport,w=v?.width||innerWidth,h=v?.height||innerHeight;
      popup.style.width=Math.min(Math.max(r.width,180),w-24)+'px';popup.style.left=Math.max(12,Math.min(r.left,w-popup.offsetWidth-12))+'px';
      const below=h-r.bottom-12,above=r.top-12,up=below<180&&above>below;
      popup.style.maxHeight=Math.max(50,Math.min(340,up?above-6:below-6))+'px';popup.style.top=(up?r.top-popup.offsetHeight-6:r.bottom+6)+'px';
    }
    function highlight(index){
      active=index;for(const option of popup.querySelectorAll('[role=option]'))option.dataset.active=String(Number(option.dataset.index)===index);
      const option=popup.querySelector('[data-index="'+index+'"]');if(option){target.setAttribute('aria-activedescendant',option.id);option.scrollIntoView({block:'nearest'});}
    }
    function draw(){
      popup.replaceChildren();let group=null;
      [...target.options].forEach((option,i)=>{
        if(!optionAria.has(option)){optionAria.set(option,option.getAttribute('aria-hidden'));option.setAttribute('aria-hidden','true');}
        if(option.hidden)return;
        const parent=option.closest('optgroup');if(parent&&parent!==group){popup.append(node('div',parent.label,'ui-select-group'));group=parent;}
        const row=node('div',option.label,'ui-select-option');row.id='uiOption'+i;row.dataset.index=i;row.setAttribute('role','option');row.setAttribute('aria-selected',String(option.selected));row.setAttribute('aria-disabled',String(!enabled(option)));popup.append(row);
      });
      highlight(active);place();
    }
    function open(select){
      if(!usable(select)||select.multiple||select.size>1)return;close();target=select;active=select.selectedIndex;
      (select.closest('dialog')||document.body).append(popup);popup.hidden=false;popup.setAttribute('aria-label',select.getAttribute('aria-label')||select.labels?.[0]?.childNodes[0]?.textContent.trim()||'항목 선택');
      select.setAttribute('aria-controls',popup.id);select.setAttribute('aria-expanded','true');select.focus();draw();if(popup.showPopover)popup.showPopover();place();highlight(active);
    }
    function choose(index){
      if(!target||!enabled(target.options[index]))return;const select=target;close();select.focus();if(select.selectedIndex!==index){select.selectedIndex=index;emit(select);}
    }
    popup.addEventListener('pointerdown',e=>e.preventDefault());
    popup.addEventListener('click',e=>{const row=e.target.closest('[data-index]');if(row)choose(Number(row.dataset.index));});
    popup.addEventListener('pointermove',e=>{const row=e.target.closest('[data-index]');if(row&&row.getAttribute('aria-disabled')!=='true')highlight(Number(row.dataset.index));});
    document.addEventListener('pointerdown',e=>{const select=e.target.closest('select');if(select&&!select.multiple&&select.size<=1){e.preventDefault();target===select?close():open(select);}else if(!popup.contains(e.target))close();},true);
    document.addEventListener('click',e=>{if(e.target.closest('select:not([multiple])'))e.preventDefault();},true);
    document.addEventListener('keydown',e=>{
      const select=e.target.closest('select');if(!select||select.multiple||select.size>1||!usable(select))return;
      if(e.key==='Tab'){close();return;}if(e.key==='Escape'){if(target){e.preventDefault();e.stopPropagation();close();}return;}
      if(['ArrowDown','ArrowUp','Home','End','Enter',' ','PageDown','PageUp'].includes(e.key)){
        e.preventDefault();if(!target){open(select);if(['Enter',' '].includes(e.key))return;}
        if(['Enter',' '].includes(e.key)){choose(active);return;}
        const items=[...select.options].map((o,i)=>enabled(o)?i:-1).filter(i=>i>=0);if(!items.length)return;
        let i=items.indexOf(active);i=e.key==='Home'?0:e.key==='End'?items.length-1:i+(e.key==='ArrowUp'?-1:e.key==='PageUp'?-5:e.key==='PageDown'?5:1);highlight(items[Math.max(0,Math.min(items.length-1,i))]);
      }else if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.isComposing){
        e.preventDefault();if(!target)open(select);search=Date.now()-searchTime>700?e.key:search+e.key;searchTime=Date.now();const i=[...select.options].findIndex(o=>enabled(o)&&o.label.toLocaleLowerCase().startsWith(search.toLocaleLowerCase()));if(i>=0)highlight(i);
      }
    },true);
    document.addEventListener('focusin',e=>{if(target&&e.target!==target&&!popup.contains(e.target))close();});
    document.addEventListener('scroll',e=>{if(target&&!popup.contains(e.target))place();},true);window.addEventListener('resize',place);
    new MutationObserver(records=>{if(!target)return;if(!usable(target))close();else if(records.some(r=>r.target===target||target.contains(r.target)))draw();}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden','selected','label']});
    document.addEventListener('enticket-auth',close);
  }

  // A complete RGB picker (plus brand swatches) without an operating-system window.
  const colour=node('dialog',undefined,'ui-dialog ui-colour');colour.setAttribute('aria-labelledby','uiColourTitle');
  colour.innerHTML='<div class="ui-dialog-head"><h3 id="uiColourTitle">색상 선택</h3><button type="button" class="ui-dialog-close" data-close aria-label="닫기">×</button></div><div class="ui-colour-preview"></div><label class="ui-colour-hex">HEX<input type="text" aria-label="색상 HEX 코드" maxlength="7" spellcheck="false"></label><div class="ui-colour-swatches"></div><div class="ui-colour-channels"></div><div class="ui-dialog-actions"><button type="button" class="btn ghost" data-cancel>취소</button><button type="button" class="btn" data-apply>적용</button></div>';
  document.body.append(colour);let colourTarget=null,colourValue='#000000';
  const hex=colour.querySelector('input'),channels=[];
  function colourSync(value){
    colourValue=value.toLowerCase();hex.value=colourValue.toUpperCase();hex.setAttribute('aria-invalid','false');colour.querySelector('[data-apply]').disabled=false;colour.querySelector('.ui-colour-preview').style.background=colourValue;
    channels.forEach((input,i)=>{input.value=parseInt(value.slice(1+i*2,3+i*2),16);input.nextElementSibling.value=input.value;});
    for(const b of colour.querySelectorAll('[data-colour]'))b.setAttribute('aria-pressed',String(b.dataset.colour===colourValue));
  }
  for(const name of ['R','G','B']){
    const row=node('label',name,'ui-colour-channel'),slider=node('input');slider.type='range';slider.min=0;slider.max=255;slider.setAttribute('aria-label',name);const value=node('output');row.append(slider,value);channels.push(slider);colour.querySelector('.ui-colour-channels').append(row);
    slider.addEventListener('input',()=>colourSync('#'+channels.map(s=>Number(s.value).toString(16).padStart(2,'0')).join('')));
  }
  for(const value of ['#ffffff','#fff1e1','#111111','#606060','#602b89','#b80808','#d6ac72','#264c3b','#f2eafa','#d5c1e9','#f4d3d3','#f7e4b5','#d8e8db','#dce7f4','#233b60','#000000']){
    const swatch=button('','');swatch.dataset.colour=value;swatch.style.background=value;swatch.setAttribute('aria-label',value);swatch.onclick=()=>colourSync(value);colour.querySelector('.ui-colour-swatches').append(swatch);
  }
  hex.addEventListener('input',()=>{const value=hex.value.startsWith('#')?hex.value:'#'+hex.value;if(/^#[\da-f]{6}$/i.test(value))colourSync(value);else{hex.setAttribute('aria-invalid','true');colour.querySelector('[data-apply]').disabled=true;}});
  for(const selector of ['[data-close]','[data-cancel]'])colour.querySelector(selector).onclick=()=>colour.close();
  colour.querySelector('[data-apply]').onclick=()=>{if(usable(colourTarget)&&colourTarget.value!==colourValue){colourTarget.value=colourValue;emit(colourTarget);}colour.close();};
  function openColour(input){if(!usable(input))return;colourTarget=input;colourSync(input.value);colour.showModal();hex.focus();}
  document.addEventListener('click',e=>{if(e.target.matches('input[type=color]')){e.preventDefault();openColour(e.target);}},true);

  document.addEventListener('enticket-auth',()=>{
    if(colour.open)colour.close();colourTarget=null;
    for(const item of queue)item.resolve(item.kind==='prompt'?null:false);queue=[];
    if(message.open)message.close('cancel');
  });
  // Embedded in shared-controls.js; typed native values and form validity are retained.
const calendar=node('dialog',undefined,'ig-calendar ui-calendar');calendar.setAttribute('aria-label','날짜와 시간 선택');
calendar.innerHTML='<div class="ig-calendar-head"><button type="button" class="ig-calendar-icon" data-prev aria-label="이전 달">‹</button><strong></strong><button type="button" class="ig-calendar-icon" data-next aria-label="다음 달">›</button><button type="button" class="ig-calendar-icon" data-close aria-label="닫기">×</button></div><div class="ig-calendar-grid"></div><div class="ig-calendar-time"><label>시간</label><div class="ig-time-stepper"><button type="button" tabindex="-1" data-step="1" aria-label="시 증가"></button><input aria-label="시" inputmode="numeric" type="text" maxlength="2" value="00" data-max="23"><button type="button" tabindex="-1" data-step="-1" aria-label="시 감소"></button></div><span>:</span><div class="ig-time-stepper"><button type="button" tabindex="-1" data-step="1" aria-label="분 증가"></button><input aria-label="분" inputmode="numeric" type="text" maxlength="2" value="00" data-max="59"><button type="button" tabindex="-1" data-step="-1" aria-label="분 감소"></button></div></div><p class="ui-dialog-error" role="status" hidden></p><div class="ui-dialog-actions"><button type="button" class="btn ghost sm" data-clear>비우기</button><button type="button" class="btn sm ig-calendar-apply">선택 완료</button></div>';
// Dismiss without applying the pending date. Older browsers lack closedby.
calendar.setAttribute('closedby','any');
if(!('closedBy' in calendar)){
  const outside=e=>{
    const r=calendar.getBoundingClientRect();
    return e.target===calendar && (e.clientX<r.left || e.clientX>=r.right || e.clientY<r.top || e.clientY>=r.bottom);
  };
  let startedOutside=false;
  calendar.addEventListener('pointerdown',e=>{startedOutside=outside(e);});
  calendar.addEventListener('click',e=>{
    if(startedOutside && outside(e)) calendar.close();
    startedOutside=false;
  });
}
document.body.append(calendar);
const grid=calendar.querySelector('.ig-calendar-grid'),[hour,minute]=calendar.querySelectorAll('.ig-time-stepper input'),pad=n=>String(n).padStart(2,'0');
let dateTarget=null,dateTrigger=null,selected='',month=null,dateType='date';
const korea=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
function normalizeTime(input){input.value=pad(Math.min(Number(input.dataset.max),Math.max(0,Number(input.value)||0)));}
for(const input of [hour,minute]){
  const step=delta=>{normalizeTime(input);input.value=pad((Number(input.value)+delta+Number(input.dataset.max)+1)%(Number(input.dataset.max)+1));};
  input.parentElement.querySelectorAll('button').forEach(b=>b.onclick=()=>step(Number(b.dataset.step)));
  input.addEventListener('input',()=>{input.value=input.value.replace(/[^0-9]/g,'').slice(0,2);});input.addEventListener('blur',()=>normalizeTime(input));input.addEventListener('focus',()=>input.select());
  input.addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();step(e.key==='ArrowUp'?1:-1);}});
}
function limits(){
  if(dateTarget.calendarOptions)return dateTarget.calendarOptions.bounds();
  const length=dateType==='month'?7:10;
  return {min:dateTarget.min?.slice(0,length),max:dateTarget.max?.slice(0,length)};
}
let markedDays=new Set(), calendarOpening=0;
function markDay(button){
  const marked=markedDays.has(button.dataset.date);
  button.classList.toggle('has-reservation',marked);
  button.setAttribute('aria-label',button.dataset.label+(marked?' · 예약 있음':''));
}
async function loadDayMarks(input,opening){
  try{
    const days=await input.calendarOptions.markedDays();
    if(opening!==calendarOpening || !calendar.open || dateTarget!==input)return;
    markedDays=days;
    grid.querySelectorAll('button[data-date]').forEach(markDay);
  }catch{
    if(opening!==calendarOpening || !calendar.open || dateTarget!==input)return;
    const error=calendar.querySelector('.ui-dialog-error');
    error.textContent='예약 표시를 불러오지 못했습니다. 달력을 다시 열어 주세요.';error.hidden=false;
  }
}
function renderCalendarPicker(){
  const {min,max}=limits(),visible=month.toISOString().slice(0,7),y=month.getUTCFullYear(),m=month.getUTCMonth(),isMonth=dateType==='month',isTime=dateType==='time';
  calendar.querySelector('[data-prev]').hidden=isTime;calendar.querySelector('[data-next]').hidden=isTime;grid.hidden=isTime;
  calendar.querySelector('[data-prev]').disabled=!!min&&(isMonth?String(y)<=min.slice(0,4):visible<=min.slice(0,7));
  calendar.querySelector('[data-next]').disabled=!!max&&(isMonth?String(y)>=max.slice(0,4):visible>=max.slice(0,7));
  calendar.querySelector('[data-prev]').setAttribute('aria-label',isMonth?'이전 해':'이전 달');calendar.querySelector('[data-next]').setAttribute('aria-label',isMonth?'다음 해':'다음 달');
  calendar.querySelector('strong').textContent=isTime?'시간 선택':isMonth?`${y}년`:`${y}년 ${m+1}월`;
  calendar.querySelector('.ig-calendar-time').hidden=!['time','datetime-local'].includes(dateType);
  calendar.querySelector('.ig-calendar-time label').textContent=dateType==='datetime-local'?'한국 시간':'시간';
  grid.classList.toggle('is-months',isMonth);grid.replaceChildren();
  const add=(value,text,label)=>{
    const b=button(text,'ig-calendar-day');b.dataset.date=value;b.dataset.label=label;markDay(b);b.setAttribute('aria-pressed',String(value===selected));b.disabled=!!(min&&value<min||max&&value>max);
    b.onclick=()=>{selected=value;renderCalendarPicker();grid.querySelector('[data-date="'+value+'"]')?.focus();};grid.append(b);
  };
  if(isMonth){for(let n=1;n<=12;n++)add(`${y}-${pad(n)}`,n+'월',`${y}년 ${n}월`);}
  else if(!isTime){
    for(const day of ['일','월','화','수','목','금','토'])grid.append(node('span',day));
    for(let n=0;n<new Date(Date.UTC(y,m,1)).getUTCDay();n++)grid.append(node('i'));
    for(let n=1;n<=new Date(Date.UTC(y,m+1,0)).getUTCDate();n++)add(`${y}-${pad(m+1)}-${pad(n)}`,n,`${y}년 ${m+1}월 ${n}일`);
  }
}
function openCalendar(input,trigger){
  if(!usable(input)&&!input.matches('input[type=datetime-local][data-calendar]'))return;if(input.matches(':disabled'))return;
  markedDays=input.calendarOptions?.cachedDays() || new Set();const opening=++calendarOpening;
  dateTarget=input;dateTrigger=trigger;dateType=input.type;calendar.setAttribute('aria-label',dateType==='datetime-local'?'예약 날짜와 시간 선택':dateType==='time'?'시간 선택':dateType==='month'?'월 선택':'날짜 선택');
  const now=new Date(Date.now()+10*3600000).toISOString().slice(0,16),value=input.value||now;
  selected=dateType==='month'?value.slice(0,7):dateType==='time'?korea():value.slice(0,10);
  const {min,max}=limits();if(min&&selected<min)selected=min;if(max&&selected>max)selected=max;
  month=new Date(selected.slice(0,7)+'-01T00:00:00Z');const time=dateType==='time'?(input.value||'19:00'):value.slice(11,16);[hour.value,minute.value]=time.split(':');
  calendar.querySelector('.ui-dialog-error').hidden=true;calendar.querySelector('[data-clear]').hidden=input.required||dateType==='datetime-local';renderCalendarPicker();calendar.showModal();
  if(input.calendarOptions)loadDayMarks(input,opening);
  (dateType==='time'?hour:grid.querySelector('[aria-pressed=true]:not(:disabled)')||calendar.querySelector('[data-close]')).focus();
}
for(const [selector,delta]of [['[data-prev]',-1],['[data-next]',1]])calendar.querySelector(selector).onclick=()=>{if(dateType==='month')month.setUTCFullYear(month.getUTCFullYear()+delta);else month.setUTCMonth(month.getUTCMonth()+delta);renderCalendarPicker();};
calendar.querySelector('[data-close]').onclick=()=>calendar.close();
function applyDate(value){
  if(!dateTarget?.isConnected||dateTarget.matches(':disabled')){calendar.close();return;}
  const probe=dateTarget.cloneNode();probe.value=value;
  if(!probe.checkValidity() || (dateTarget.calendarOptions && !dateTarget.calendarOptions.valid(value))){
    const error=calendar.querySelector('.ui-dialog-error');error.textContent='입력 가능한 날짜와 시간 범위를 확인해 주세요.';error.hidden=false;return;
  }
  const input=dateTarget;calendar.close();if(input.value!==value){input.value=value;emit(input);}
}
calendar.querySelector('.ig-calendar-apply').onclick=()=>{normalizeTime(hour);normalizeTime(minute);applyDate(dateType==='time'?hour.value+':'+minute.value:dateType==='datetime-local'?selected+'T'+hour.value+':'+minute.value:selected);};
calendar.querySelector('[data-clear]').onclick=()=>applyDate('');
calendar.addEventListener('close',()=>{if(dateTrigger?.isConnected)dateTrigger.focus({preventScroll:true});dateTarget=null;dateTrigger=null;});
grid.addEventListener('keydown',e=>{
  const b=e.target.closest('[data-date]');if(!b)return;
  const keys={ArrowLeft:-1,ArrowRight:1,ArrowUp:dateType==='month'?-3:-7,ArrowDown:dateType==='month'?3:7};
  if(!(e.key in keys))return;e.preventDefault();const all=[...grid.querySelectorAll('button')],next=all[all.indexOf(b)+keys[e.key]];if(next&&!next.disabled)next.focus();
});
const attachedDates=new WeakMap();
function attachDate(input){
  if(attachedDates.has(input)||input.closest('.ui-calendar'))return;
  const type=input.type,full=type==='datetime-local',trigger=button('',full?'ig-date-trigger':'ui-picker-open');
  trigger.setAttribute('aria-label',full?'예약 날짜와 시간 선택':type==='date'?'날짜 선택':type==='month'?'월 선택':'시간 선택');trigger.setAttribute('aria-haspopup','dialog');
  if(full){input.dataset.calendar='true';input.hidden=true;input.tabIndex=-1;input.after(trigger);}
  else{const wrap=node('span',undefined,'ui-field-picker');input.before(wrap);wrap.append(input,trigger);trigger.innerHTML=icon(type);}
  let displayed=null;
  function sync(){const disabled=input.matches(':disabled');if(trigger.disabled!==disabled)trigger.disabled=disabled;if(full&&displayed!==input.value){displayed=input.value;trigger.replaceChildren(node('span',input.value?input.value.replace('T','  ').replaceAll('-','.'):'날짜와 시간 선택'));const symbol=node('span');symbol.innerHTML=icon(type);symbol.className='ui-date-icon';trigger.append(symbol);}}
  trigger.onclick=()=>openCalendar(input,trigger);input.addEventListener('keydown',e=>{if(e.key==='ArrowDown'&&e.altKey){e.preventDefault();openCalendar(input,trigger);}});
  for(const event of ['input','change'])input.addEventListener(event,sync);
  // Programmatic value assignments are common when loading saved drafts/reservations.
  if(full){const descriptor=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');Object.defineProperty(input,'value',{configurable:true,get(){return descriptor.get.call(this);},set(value){descriptor.set.call(this,value);sync();}});}
  attachedDates.set(input,sync);sync();
}
function scanDates(){
  for(const input of document.querySelectorAll('input:is([type=date],[type=time],[type=month],[type=datetime-local])')){attachDate(input);attachedDates.get(input)?.();}
  if(dateTarget&&(!dateTarget.isConnected||dateTarget.matches(':disabled')))calendar.close();
}
function startDates(){scanDates();new MutationObserver(scanDates).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',startDates,{once:true});else startDates();
document.addEventListener('enticket-auth',()=>{if(calendar.open)calendar.close();});

})();

  const norm=s=>String(s==null?"":s).replace(/\s+/g,"").trim();
  const pad=n=>String(n).padStart(2,"0");
  // 엑셀 날짜 일련번호를 UTC 기준으로 직접 분해함.
  // 라이브러리가 주는 Date는 한국 시간대에서 52초씩 밀려(엑셀 기준일 1899-12-30 당시
  // 서울 표준시가 +8:27:52) 날짜가 하루 어긋나므로 일련번호를 그대로 받아 계산함.
  function serialParts(n){
    if(!isFinite(n) || n<=0 || n>2958465) return null;
    const d=new Date(Math.round((n-25569)*86400000));
    if(isNaN(d)) return null;
    return { y:d.getUTCFullYear(), mo:d.getUTCMonth()+1, da:d.getUTCDate(), h:d.getUTCHours(), mi:d.getUTCMinutes() };
  }
  function fmtDate(v){
    if(v==null) return "";
    if(v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth()+1)}-${pad(v.getDate())}`;
    if(typeof v==="number"){
      // 20261212처럼 숫자로 들어온 YYYYMMDD
      if(v>=19000101 && v<=29991231 && Number.isInteger(v)){ const t=String(v); return `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6,8)}`; }
      const p=serialParts(v); return p?`${p.y}-${pad(p.mo)}-${pad(p.da)}`:String(v);
    }
    let s=String(v).trim(); if(!s) return ""; let m;
    m=s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/); if(m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m=s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/); if(m) return `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
    // 두 자리 연도: 앞자리가 12보다 크면 연도로 봄 (25.12.03 → 2025-12-03)
    m=s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{2})$/);
    if(m) return (+m[1]>12) ? `20${m[1]}-${pad(m[2])}-${pad(m[3])}` : `20${m[3]}-${pad(m[1])}-${pad(m[2])}`;
    m=s.match(/^(\d{4})(\d{2})(\d{2})$/); if(m) return `${m[1]}-${m[2]}-${m[3]}`;   // 20261225
    if(/^\d+(\.\d+)?$/.test(s)){ const n=parseFloat(s); const p=(n>=1000)?serialParts(n):null;
      return p?`${p.y}-${pad(p.mo)}-${pad(p.da)}`:s; }
    const d=new Date(s); if(!isNaN(d)) return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
    return s;
  }
  function fmtTime(v){
    if(v==null) return "";
    if(v instanceof Date && !isNaN(v)) return `${pad(v.getHours())}:${pad(v.getMinutes())}`;
    if(typeof v==="number"){ const p=serialParts(v); return p?`${pad(p.h)}:${pad(p.mi)}`:String(v); }
    let s=String(v).trim(); if(!s) return ""; let m;
    m=s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM|오전|오후)$/i);
    if(m){ let h=parseInt(m[1],10)%12; if(/PM|오후/i.test(m[3])) h+=12; return `${pad(h)}:${m[2]}`; }
    // 오전/오후가 앞에 붙는 한국식 표기
    m=s.match(/^(오전|오후|AM|PM)\s*(\d{1,2}):(\d{2})/i);
    if(m){ let h=parseInt(m[2],10)%12; if(/PM|오후/i.test(m[1])) h+=12; return `${pad(h)}:${m[3]}`; }
    m=s.match(/^(\d{1,2}):(\d{2})/); if(m) return `${pad(m[1])}:${m[2]}`;
    m=s.match(/^(\d{1,2})\s*시\s*(\d{1,2})?\s*분?/); if(m) return `${pad(m[1])}:${pad(m[2]||0)}`;
    return s;
  }
  // ── HTML 표로 위장한 .xls (예매처 다수) 감지·직접 파싱 ──
  function looksLikeHTML(bytes){
    let head=""; try{ head=new TextDecoder("ascii").decode(bytes.subarray(0,4096)).toLowerCase(); }catch(_){ return false; }
    return head.includes("<table")||head.includes("<html")||head.includes("<!doctype html")||/<tr[\s>]/.test(head);
  }
  function bytesToText(bytes){
    let cs="utf-8";
    try{ const head=new TextDecoder("ascii").decode(bytes.subarray(0,4096)); const m=head.match(/charset\s*=\s*["']?([\w-]+)/i); if(m) cs=m[1].toLowerCase(); }catch(_){}
    try{ return new TextDecoder(cs).decode(bytes); }
    catch(_){ try{ return new TextDecoder("euc-kr").decode(bytes); }catch(__){ return new TextDecoder("utf-8").decode(bytes); } }
  }
  function parseHTMLTable(text){
    // Parse spreadsheet markup in an inert document without loading embedded resources.
    const template=document.createElement("template");
    template.innerHTML=text;
    const doc=template.content;
    const tables=[...doc.querySelectorAll("table")];
    if(!tables.length) return [];
    let best=tables[0],bestRows=0;
    tables.forEach(t=>{ const rc=t.querySelectorAll("tr").length; if(rc>bestRows){ bestRows=rc; best=t; } });
    return [...best.querySelectorAll("tr")].map(tr=>[...tr.querySelectorAll("th,td")].map(td=>(td.textContent||"").replace(/ /g," ").trim()));
  }
  function readAOA(bytes){
    if(looksLikeHTML(bytes)) return parseHTMLTable(bytesToText(bytes));
    const wb=XLSX.read(bytes,{type:"array",cellDates:false});   // 날짜는 일련번호 그대로 받아 직접 계산
    const ws=wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws,{header:1,raw:true,defval:""});
  }
