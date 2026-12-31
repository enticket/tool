// Runs inside the buyer frame. Never send workbook rows to the host page.
const extractor=(()=>{
  const $=id=>document.getElementById(id);
  const sources=[],choices=new Map();
  const value=id=>$(id).value.trim();
  const unknown='확인 필요';
  let revision=0,reading=false,records=[],conflicting=0,duplicates=0,notLinked=0,timer;
  const labels={title:'공연명',exclude:'제외 공연',venue:'공연장',genre:'장르',grade:'좌석등급',type:'권종'};
  const standard=['예매자명','예매자 연락처','SMS수신여부'];
  const sections={
    '예매자 정보':['예매자명','예매자 연락처','성별','연령','지역'],
    '수신 정보':['SMS수신여부','이메일주소','이메일수신여부'],
    '공연 정보':['공연장','장르','공연명','공연일','공연시간'],
    '예매 정보':['예매번호','좌석등급','권종','단가'],
    '구매 정보':['좌석수','구매금액','예매 건수','공연 수']
  };
  const fields=Object.values(sections).flat();
  const asTime=v=>v===0?'00:00':fmtTime(v);
  const identity=r=>key(norm(r.venue),norm(r.title),r.date,r.time,r.id);
  const atShow=(r,time)=>key(norm(r.venue),norm(r.title),r.date,time,r.phoneKey||r.phone);
  const status=s=>consent(s)?'yes':['수신거부','거부','미동의','N'].includes(norm(s).toUpperCase())?'no':'unknown';

  // Keep the date and all filter values inside the isolated document.
  const calendar=document.querySelector('.ui-calendar');
  new MutationObserver(()=>parent.postMessage({buyerCalendarOpen:calendar.open},'*'))
    .observe(calendar,{attributes:true,attributeFilter:['open']});
  window.addEventListener('message',event=>{
    if(event.source!==parent || !event.data) return;
    if(event.data.closeBuyerCalendar===true){
      if(calendar.open) calendar.close();
      return;
    }
    const {buyerView,buyerCenter,buyerVisible}=event.data;
    if(Number.isFinite(buyerCenter) && Number.isFinite(buyerVisible)){
      const style=document.documentElement.style;
      style.setProperty('--buyer-center',buyerCenter+'px');
      style.setProperty('--buyer-visible',buyerVisible+'px');
    }
    if(!['make','extract','closed'].includes(buyerView)) return;
    if(calendar.open) calendar.close();
    closeChoices();
    if(buyerView==='closed') return;
    $('buyerWork').hidden=buyerView==='extract';
    $('extractWork').hidden=buyerView==='make';
  });
  for(const zone of document.querySelectorAll('.drop')){
    zone.onkeydown=e=>{
      if(e.target===zone && (e.key==='Enter'||e.key===' ')){
        e.preventDefault();
        zone.querySelector('input').click();
      }
    };
  }

  function readTable(book,name,required,visit){
    const sheet=book.Sheets[book.SheetNames.find(n=>norm(n)===norm(name))];
    if(!sheet || !sheet['!ref']) throw Error('sheet');
    const range=XLSX.utils.decode_range(sheet['!ref']);
    if(range.e.c>100 || range.e.r>1048575) throw Error('range');
    const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,blankrows:false});
    const headers=Array.from(rows.shift()||[],norm);
    if(!required.every(h=>headers.includes(h))) throw Error('header');
    const col=new Map(headers.map((h,i)=>[h,i]));
    for(const row of rows){
      const raw=h=>row[col.get(h)];
      const get=h=>clean(raw(h));
      if(!row.some(clean)) continue;
      const date=fmtDate(raw('공연일')),time=asTime(raw('공연시간'));
      if(!get('공연명') || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
         new Date(date).toISOString().slice(0,10)!==date || (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) throw Error('session');
      const phone=get('예매자연락처');
      visit({title:get('공연명'),venue:get('공연장'),genre:get('장르'),date,time,
        name:get('예매자명'),phone,phoneKey:phoneKey(phone)},get,raw);
    }
  }
  function dateOnly(raw){
    const date=fmtDate(raw);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0,10)===date?date:null;
  }
  function parseRoster(book){
    const shared=['공연장','장르','공연명','공연일','예매자명','예매자연락처'];
    const byBooking=new Map(),bySession=new Map(),rows=[];
    // Ambiguous matches must not copy one person's demographics to another.
    function index(map,id,row){
      if(!map.has(id)) map.set(id,row);
      else if(map.get(id)!==row) map.set(id,null);
    }
    readTable(book,'예매자 명단',[...shared,'SMS수신여부','연령','지역','성별'],(r,get)=>{
      const info={buyerName:r.name,sms:get('SMS수신여부'),email:get('이메일주소'),mailStatus:get('이메일수신여부'),
        sex:get('성별'),age:integer(get('연령')),region:get('지역')};
      const session=atShow(r,r.time);
      if(r.phoneKey) index(bySession,session,info);
      for(const id of get('예매번호').split(',').map(clean).filter(Boolean)) index(byBooking,key(session,id),info);
    });
    readTable(book,'예매 상세 내역',[...shared,'공연시간','예매번호'],(r,get,raw)=>{
      const id=get('예매번호');
      if(!id || !r.time) throw Error('detail');
      let info;
      for(const time of [r.time,'']){
        const session=atShow(r,time);
        info=byBooking.get(key(session,id))||bySession.get(session);
        if(info) break;
      }
      // A shared phone is not evidence that another buyer's age or email belongs to this row.
      const sameBuyer=info && r.name && norm(info.buyerName)===norm(r.name);
      const booked=dateOnly(raw('예매일시')||raw('예매일'));
      const approved=dateOnly(raw('승인일시')||raw('승인일'));
      const rate=get('할인율');
      const percent=rate.endsWith('%')?Number(rate.slice(0,-1)):Number(rate)*100;
      const discount=rate && percent>=0 && percent<=100?Math.round(percent*100)/100:null;
      rows.push({...r,id,discount,booked,approved,...(sameBuyer?info:{sms:info?.sms}),linked:!!sameBuyer,
        grade:get('좌석등급'),type:get('권종'),unit:price(get('단가')),
        seats:integer(get('매수')),amount:get('단가')===unknown?null:price(get('구매금액'))});
    });
    if(!rows.length) throw Error('empty');
    return rows;
  }

  // Reconcile overlapping annual workbooks before applying any filters.
  const signature=group=>group.map(r=>key(r.phoneKey||r.phone,r.name,r.grade,r.type,r.unit,r.seats,r.amount)).sort().join('\n');
  function combine(){
    const bookings=new Map(),permissions=new Map(),bad=new Set();
    duplicates=0;
    for(const source of sources){
      const batch=new Map();
      for(const r of source.rows){
        const id=identity(r);
        if(!batch.has(id)) batch.set(id,[]);
        batch.get(id).push(r);
        if(r.phoneKey && !r.onsite){
          if(!permissions.has(r.phoneKey)) permissions.set(r.phoneKey,new Set());
          permissions.get(r.phoneKey).add(status(r.sms));
        }
      }
      for(const [id,lines] of batch){
        const previous=bookings.get(id);
        if(!previous){bookings.set(id,lines);continue;}
        if(signature(previous)===signature(lines)) duplicates++;
        else bad.add(id);
      }
    }
    conflicting=bad.size;
    records=[];
    notLinked=0;
    for(const [id,lines] of bookings){
      if(bad.has(id)) continue;
      for(const r of lines){
        if(r.onsite){
          // A legacy sheet 1 can still contain the shared line. Never infer personal details from it.
          records.push({...r,booking:id,sms:'onsite',sex:'',age:null,region:'',email:'',mailStatus:'',linked:false});
          continue;
        }
        if(!r.linked) notLinked++;
        const sms=r.phoneKey && permissions.get(r.phoneKey).size===1?status(r.sms):'unknown';
        records.push({...r,booking:id,sms});
      }
    }
  }
  function checkbox(container,text,checked=false){
    const label=document.createElement('label'),box=document.createElement('input');
    box.type='checkbox';
    box.value=text;
    box.checked=checked;
    label.className='toggle';
    label.append(box,document.createTextNode(text));
    container.append(label);
    return box;
  }
  for(const [name,options] of Object.entries(sections)){
    const row=document.createElement('div'),title=document.createElement('strong');
    title.textContent=name;
    row.setAttribute('role','group');
    row.setAttribute('aria-label',name);
    row.append(title);
    for(const field of options) checkbox(row,field,standard.includes(field));
    $('extractFields').append(row);
  }
  for(const [field,label] of Object.entries(labels)){
    const menu=document.createElement('details'),summary=document.createElement('summary');
    const search=document.createElement('input'),list=document.createElement('div');
    search.type='text';
    search.autocomplete='off';
    search.placeholder=label+' 검색';
    search.setAttribute('aria-label',search.placeholder);
    list.className='extract-list';
    menu.id='exPick-'+field;
    const wrapper=document.createElement('div'),popup=document.createElement('div');
    wrapper.className='ig-field';
    popup.className='ui-select-popup extract-popup';
    popup.append(search,list);
    menu.append(summary,popup);
    wrapper.append(label,menu);
    $(['exclude','grade','type'].includes(field)?'extractExtras':'extractChoices').append(wrapper);
    menu.ontoggle=()=>{if(menu.open) closeChoices(menu);};
    const picked=new Set();
    const refresh=()=>{
      const first=picked.values().next().value;
      summary.textContent=picked.size?first+(picked.size>1?' 외 '+(picked.size-1)+'개':''):field==='exclude'?'없음':'전체';
      summary.setAttribute('aria-label',label+' '+summary.textContent);
    };
    list.onchange=e=>{
      const box=e.target;
      if(box.checked) picked.add(box.value); else picked.delete(box.value);
      refresh();
    };
    search.oninput=()=>{
      for(const item of list.children) item.hidden=!norm(item.textContent).toLowerCase().includes(norm(search.value).toLowerCase());
    };
    choices.set(field,{picked,menu,list,search,refresh});
  }
  function closeChoices(except){
    for(const {menu} of choices.values()) if(menu!==except) menu.open=false;
  }
  for(const event of ['pointerdown','focusin']){
    document.addEventListener(event,e=>closeChoices(e.target.closest('#extractFilters .extract-grid details')));
  }
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape') return;
    const menu=document.querySelector('#extractFilters .extract-grid details[open]');
    if(menu){menu.open=false;menu.querySelector('summary').focus();}
  });
  function rebuildChoices(){
    updateDateChoice();
    const regions=[...new Set(records.map(r=>r.region).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
    $('exRegions').replaceChildren();
    for(const region of regions) $('exRegions').append(new Option(region,region));
    for(const [field,{picked,menu,list,search,refresh}] of choices){
      const available=new Set(records.map(r=>r[field==='exclude'?'title':field]).filter(Boolean));
      menu.open=false;
      search.value='';
      list.replaceChildren();
      for(const val of [...available].sort((a,b)=>a.localeCompare(b,'ko'))) checkbox(list,val,picked.has(val));
      for(const val of picked) if(!available.has(val)) picked.delete(val);
      if(!available.size) list.textContent='선택 가능한 항목이 없습니다.';
      refresh();
    }
  }
  const datePairs=[['exStart','exEnd'],['exBookedStart','exBookedEnd']];
  function updateDateChoice(){
    const booked=records.some(r=>r.booked),approved=records.some(r=>r.approved);
    const unavailable=records.length>0 && !booked && !approved;
    const previous=$('exApproved').checked;
    if(!booked || !approved) $(approved?'exApproved':'exBooked').checked=true;
    if(unavailable || previous!==$('exApproved').checked){
      $('exBookedStart').value=$('exBookedEnd').value='';
      dateBounds();
    }
    $('exDateRange').disabled=unavailable;
    $('exDateChoice').hidden=!(booked && approved);
    $('exDateLabel').hidden=booked && approved;
    $('exDateLabel').textContent=unavailable?'예매일 정보 없음':approved?'승인일':'예매일';
    syncDateLabels();
  }
  function syncDateLabels(){
    const label=$('exApproved').checked?'승인':'예매';
    $('exBookedStart').setAttribute('aria-label',label+' 시작일');
    $('exBookedEnd').setAttribute('aria-label',label+' 종료일');
  }
  $('exDateChoice').onchange=syncDateLabels;
  function dateBounds(){
    for(const [start,end] of datePairs){
      $(start).max=value(end);
      $(end).min=value(start);
    }
  }
  for(const id of datePairs.flat()) $(id).oninput=dateBounds;
  const fullAmount=()=>value('exAmountScope')==='contact';
  // One output row per contact prevents repeating a lifetime total on each booking.
  let previousScope='all';
  $('exAmountScope').onchange=()=>{
    const scope=$('exScope');
    if(fullAmount()) previousScope=scope.value;
    scope.value=fullAmount()?'all':previousScope;
    scope.disabled=fullAmount();
  };
  function syncOnsite(){
    const mode=value('exOnsite');
    const sms=$('exSms');
    if(mode==='only' && !sms.disabled){
      sms.dataset.previous=sms.value;
      sms.value='na';
    }else if(mode!=='only' && sms.value==='na'){
      sms.value=sms.dataset.previous??'yes';
    }
    sms.disabled=mode==='only';
    $('exSmsLabel').textContent=mode==='include'?'SMS 수신 여부 (일반 예매)':'SMS 수신 여부';
  }
  $('exOnsite').onchange=syncOnsite;
  function resetFilters(){
    for(const control of $('extractFilters').querySelectorAll('input,select')){
      if(control.type==='radio') control.checked=control.defaultChecked;
      else if(control.type==='checkbox') control.checked=false;
      else if(control.tagName==='SELECT') control.selectedIndex=0;
      else control.value='';
    }
    syncOnsite();
    $('exScope').disabled=false;
    previousScope='all';
    dateBounds();
    for(const {picked} of choices.values()) picked.clear();
    rebuildChoices();
    preview();
  }
  function showEditor(open){
    $('extractEditor').hidden=!open;
    $('extractCustom').setAttribute('aria-expanded',String(open));
  }
  function usePreset(id){
    showEditor(false);
    selectFields(presets[id]);
  }
  const presets={
    extractMinimal:standard,
    extractAnalysis:['성별','연령','지역','공연장','장르','공연명',...sections['구매 정보']]
  };
  function selectFields(names){
    for(const box of $('extractFields').querySelectorAll('input')) box.checked=names.includes(box.value);
    preview();
  }
  const selectedFields=()=>Array.from($('extractFields').querySelectorAll('input:checked'),box=>box.value);
  const add=(a,b)=>a==null || b==null?null:a+b;
  function selection(){
    const bounds=['Age','Money','Seats','Discount'].map(field=>['Min','Max'].map(edge=>value('ex'+edge+field)===''?null:Number(value('ex'+edge+field))));
    const [age,moneyRange,seats,discount]=bounds;
    const orders=Number(value('exOrders')),shows=Number(value('exShows'));
    const dateField=$('exApproved').checked?'approved':'booked';
    const [dates,purchases]=datePairs.map(pair=>pair.map(id=>value(id)||null));
    if($('extractFilters').querySelector(':invalid') || bounds.some(([min,max])=>min!=null && max!=null && min>max))
      return {error:'입력 범위를 확인해 주세요.'};
    const within=(v,[min,max])=>(min==null || (v!=null && v>=min)) && (max==null || (v!=null && v<=max));
    const regions=value('exRegion').split(',').map(norm).filter(Boolean);
    const sex=value('exSex'),sms=value('exSms'),scope=value('exScope'),paid=value('exPaid');
    const mode=value('exOnsite');
    const excluded=choices.get('exclude').picked,blocked=new Set();
    if(excluded.size) for(const r of records) if(!r.onsite && excluded.has(r.title) && r.phoneKey) blocked.add(r.phoneKey);
    const active=[...choices].filter(([field,c])=>field!=='exclude' && c.picked.size);
    const groups=new Map(),totals=new Map(),entire=fullAmount();
    for(const r of records){
      // Accumulate across reconciled workbooks, independently of the targeting filters.
      if(r.onsite){
        if(mode==='exclude' || excluded.has(r.title)) continue;
      }else if(mode==='only' || (excluded.size && (!r.phoneKey || blocked.has(r.phoneKey)))) continue;
      // The shared office phone is not a customer identity.
      const contact=r.onsite?r.booking:r.phoneKey||r.booking;
      if(entire) totals.set(contact,add(totals.has(contact)?totals.get(contact):0,r.amount));
      if(!within(r.date,dates) || !within(r[dateField],purchases) || !within(r.discount,discount)) continue;
      if(active.some(([field,c])=>!c.picked.has(r[field]))) continue;
      if(regions.length && !regions.some(region=>norm(r.region).includes(region))) continue;
      if(sex && ((r.sex||'미확인').replace(/^(여|남)성$/,'$1')!==sex)) continue;
      if(!r.onsite && sms && (r.sms!==sms || (sms==='yes' && !/^01[016789]\d{7,8}$/.test(r.phoneKey)))) continue;
      if(!within(r.age,age) || (paid==='paid' && !(r.unit>0)) || (paid==='free' && r.unit!==0)) continue;
      const venue=norm(r.venue),title=norm(r.title);
      const group=entire || scope==='all'?contact:scope==='line'?r:scope==='booking'||r.onsite||!r.phoneKey?r.booking:
        scope==='venue'?key(r.phoneKey,venue):
        scope==='show'?key(r.phoneKey,venue,title):atShow(r,r.time);
      if(!groups.has(group)) groups.set(group,{rows:[],ids:new Set(),shows:new Set(),amount:0,seats:0});
      const item=groups.get(group);
      item.rows.push(r);
      item.ids.add(r.booking);
      item.shows.add(key(venue,title));
      item.amount=add(item.amount,r.amount);
      item.seats=add(item.seats,r.seats);
    }
    const result=[];
    for(const [group,item] of groups){
      if(item.ids.size<orders || item.shows.size<shows || !within(item.seats,seats)) continue;
      if(entire) item.amount=totals.get(group)??null;
      if(within(item.amount,moneyRange)) result.push(item);
    }
    return {result};
  }
  function summarize(result){
    const phones=new Set(),bookings=new Set(),missing=new Set(),onsite=new Set();
    let seats=0,amount=0;
    for(const item of result){
      const phone=item.rows[0].phoneKey;
      if(item.rows[0].onsite) onsite.add(item.rows[0].booking);
      else if(phone) phones.add(phone);
      else missing.add(item.rows[0].booking);
      for(const id of item.ids) bookings.add(id);
      seats=add(seats,item.seats);
      amount=add(amount,item.amount);
    }
    const format=(number,unit)=>number==null?unknown:number.toLocaleString('ko-KR')+unit;
    const only=value('exOnsite')==='only';
    $('exPeople').textContent=only?'—':format(phones.size,'명');
    $('exMissing').textContent=missing.size?'연락처 미확인 '+format(missing.size,'건')+(fullAmount()?' · 예매번호별 합산':''):'';
    $('exBookings').textContent=format(bookings.size,'건')+
      (!only && onsite.size?' (현장 '+format(onsite.size,'건')+')':'');
    $('exSeats').textContent=format(seats,'매');
    $('exAmountLabel').textContent=fullAmount()?'전체 구매금액':'구매금액';
    $('exAmount').textContent=format(amount,'원');
  }
  function preview(){
    clearTimeout(timer);
    const columns=selectedFields();
    const active=$('extractAdvanced').querySelector('input[type=checkbox]:checked, :invalid') ||
      [...$('extractAdvanced').querySelectorAll('select,input[type=date],input[type=number]')]
        .some(control=>control.tagName==='SELECT'?control.selectedIndex>0:control.value!=='');
    $('exActive').textContent=active?'적용 중':'';
    for(const [id,names] of Object.entries(presets)){
      $(id).setAttribute('aria-pressed',String(columns.length===names.length && names.every(name=>columns.includes(name))));
    }
    const {result=[],error}=selection();
    const limit=30,show=result.length && columns.length && !error;
    $('extractResult').hidden=!records.length;
    $('extractCount').textContent=error?'':result.length.toLocaleString()+'행 · '+columns.length+'개 항목';
    $('extractSave').disabled=reading || !show;
    $('extractStats').hidden=!!error;
    summarize(result);
    const table=$('extractPreview').querySelector('table');
    table.replaceChildren();
    $('extractPreview').hidden=!show;
    if(show) renderPreviewTable(table,extractSheet(result.slice(0,limit),columns));
    $('extractHint').textContent=error || (!columns.length?'다운로드 항목을 선택해 주세요.':
      !result.length?'조건에 맞는 내역이 없습니다.':result.length>limit?'미리보기 '+limit+'행':'');
  }
  function output(item){
    const rows=item.rows;
    const latest=rows.reduce((a,b)=>a.date+a.time>b.date+b.time?a:b);
    const distinct=field=>[...new Set(rows.map(r=>r[field]).filter(v=>v!=null && v!==''))];
    const join=field=>distinct(field).join(', ');
    const dates=distinct('date'),units=distinct('unit');
    return {'예매자명':latest.name,'예매자 연락처':latest.phone,'SMS수신여부':{yes:'수신',no:'수신거부',onsite:'해당 없음',unknown}[latest.sms],
      '지역':latest.region,'성별':latest.sex,'연령':latest.age,'이메일주소':latest.email,'이메일수신여부':latest.mailStatus,
      '공연장':join('venue'),'장르':join('genre'),'공연명':join('title'),'공연일':dates.length===1?excelDate(dates[0]):dates.join(', '),
      '공연시간':join('time'),'예매번호':join('id'),'좌석등급':join('grade'),'권종':join('type'),
      '단가':units.length===1?money(units[0]):units.join(', ')||unknown,'좌석수':item.seats??unknown,
      '구매금액':money(item.amount),'예매 건수':item.ids.size,'공연 수':item.shows.size};
  }
  function extractSheet(result,columns){
    const sheet=XLSX.utils.aoa_to_sheet([columns]);
    for(const item of result){
      const row=output(item);
      XLSX.utils.sheet_add_aoa(sheet,[columns.map(field=>row[field]??'')],{origin:-1});
    }
    return sheet;
  }
  $('extractSave').onclick=()=>{
    if(reading || !allowed()) return;
    const {result}=selection(),columns=selectedFields();
    if(!result?.length || !columns.length) return;
    try{
      const sheet=extractSheet(result,columns);
      const book=XLSX.utils.book_new();
      appendSheet(book,'맞춤 명단',sheet,columns.map(f=>['공연명','권종','이메일주소'].includes(f)?40:22));
      saveBook(book,'엔티켓_맞춤명단.xlsx');
    }catch{
      $('extractHint').textContent='파일을 생성할 수 없습니다. 조건을 좁혀 다시 시도해 주세요.';
    }
  };
  function refresh(){
    combine();
    $('extractFileList').hidden=!sources.length;
    if(!sources.length) $('extractFileList').open=false;
    $('extractSource').textContent=sources.length?'명단 '+sources.length+'개 · 상세 '+records.length.toLocaleString()+'행':'';
    $('extractFiles').replaceChildren();
    for(const [index,source] of sources.entries()){
      const line=document.createElement('div'),remove=document.createElement('button');
      line.textContent=source.name+' · '+source.rows.length.toLocaleString()+'행';
      remove.className='btn ghost sm';
      remove.textContent='제거';
      remove.onclick=()=>{if(!reading){sources.splice(index,1);refresh();}};
      line.append(remove);
      $('extractFiles').append(line);
    }
    $('extractNotice').textContent=[
      duplicates?'중복 예매 '+duplicates+'건은 한 번만 집계':'',
      conflicting?'예매 내역 불일치 '+conflicting+'건 제외':'',
      notLinked?'예매자 미확인 '+notLinked+'행 · 인적 정보 제외':'',
      records.some(r=>r.amount==null)?'구매가격 누락 · 합계 확인 필요':''
    ].filter(Boolean).join('\n');
    rebuildChoices();
    preview();
  }
  function useCurrent(){
    if(reading || busy || !allowed() || el('Use').disabled) return;
    if($('extractWork').hidden) parent.postMessage({buyerView:'extract'},'*');
    try{
      const rows=parseRoster(rosterBook());
      markCounterBookings(rows);
      const source={live:true,name:'방금 만든 통합 명단',rows};
      const old=sources.findIndex(s=>s.live);
      if(old===-1) sources.push(source); else sources[old]=source;
      refresh();
    }catch{
      $('extractNotice').textContent='제작 중인 명단을 확인해 주세요.';
    }
  }
  async function upload(batch){
    if(reading || !allowed() || !batch.length) return;
    const token=revision;
    reading=true;
    $('extractSave').disabled=$('extractInput').disabled=true;
    const errors=[];
    for(const [index,file] of batch.entries()){
      $('extractFileList').hidden=false;
      $('extractSource').textContent='파일 확인 중 '+(index+1)+' / '+batch.length;
      try{
        if(!/\.xlsx$/i.test(file.name)) throw Error('file');
        const data=await file.arrayBuffer();
        if(token!==revision) return;
        const workbook=XLSX.read(data,{type:'array',cellFormula:false,cellHTML:false,cellText:false,cellDates:false});
        const rows=parseRoster(workbook);
        markCounterBookings(rows);
        sources.push({name:file.name,rows});
      }catch{errors.push(index+1);}
      if(token!==revision) return;
    }
    reading=false;
    $('extractInput').disabled=false;
    refresh();
    if(errors.length) $('extractNotice').textContent+='\n선택한 파일 중 '+errors.join(', ')+'번째 파일을 읽지 못했습니다. 두 시트가 있는 통합 명단(.xlsx)인지 확인해 주세요.';
  }
  $('extractInput').onchange=e=>{
    const batch=Array.from(e.target.files);
    e.target.value='';
    upload(batch);
  };
  $('extractDrop').ondragover=e=>{e.preventDefault();$('extractDrop').classList.add('hover');};
  $('extractDrop').ondragleave=()=>$('extractDrop').classList.remove('hover');
  $('extractDrop').ondrop=e=>{
    e.preventDefault();
    $('extractDrop').classList.remove('hover');
    upload(Array.from(e.dataTransfer.files));
  };
  $('extractFilters').oninput=e=>{
    if(e.target.closest('.extract-grid details')) return;
    clearTimeout(timer);
    $('extractSave').disabled=true;
    timer=setTimeout(preview,120);
  };
  $('extractFilters').onchange=preview;
  $('extractFields').onchange=preview;
  $('extractClear').onclick=resetFilters;
  $('extractCustom').onclick=()=>showEditor($('extractEditor').hidden);
  for(const id of Object.keys(presets)) $(id).onclick=()=>usePreset(id);
  $('extractAll').onclick=()=>selectFields(fields);
  $('extractNone').onclick=()=>selectFields([]);
  $('extractCurrent').onclick=el('Use').onclick=useCurrent;
  function reset(){
    revision++;
    reading=false;
    $('extractInput').disabled=false;
    $('extractInput').value='';
    sources.length=0;
    refresh();
    resetFilters();
    $('extractAdvanced').open=false;
    usePreset('extractMinimal');
  }
  $('extractReset').onclick=reset;
  return {reset};
})();

  