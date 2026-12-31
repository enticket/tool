// This document is destroyed on logout and cannot access its parent DOM.
(function buyerRoster(){
  const el=id=>document.getElementById('buyer'+id);
  const allowed=()=>!document.getElementById('buyerApp').hidden;
  const detailFields=[
    {title:'좌석등급',width:14,value:line=>line.grade},
    {title:'권종',width:36,value:line=>line.type},
    {title:'단가',width:16,value:line=>money(line.unit)},
    {title:'매수',width:10,value:line=>line.quantity??'확인 필요'},
    {title:'구매금액',width:16,value:line=>money(line.amount)}
  ];
  const clean=value=>String(value??'').trim();
  const key=(...parts)=>JSON.stringify(parts);
  function phoneKey(value){
    const digits=value.replace(/[\s().-]/g,'').replace(/^\+?82(?=[1-6]|70)/,'0');
    return /^0(?:2\d{7,8}|[1-9]\d{8,9})$/.test(digits)?digits:'';
  }
  const consent=value=>['수신','수신동의','동의','Y'].includes(norm(value).toUpperCase());
  // The release process supplies the shared desk number. No fallback to a customer number.
  const deskPhone=phoneKey('__ENTICKET_DESK_PHONE__');
  if(!deskPhone) throw new Error('Missing desk configuration');
  function markCounterBookings(rows){
    for(const row of rows) if(phoneKey(row.phone)===deskPhone) row.onsite=true;
  }
  function integer(text){
    if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
    const n=Number(text.replace(/,/g,''));
    return Number.isSafeInteger(n)?n:null;
  }
  const price=text=>integer(text.replace(/^₩\s*|\s*원$/g,''));
  const money=value=>value==null?'확인 필요':{t:'n',v:value,z:'#,##0"원"'};
  const excelDate=date=>({t:'n',v:Date.parse(date)/86400000+25569,z:'yyyy-mm-dd'});
  function parseFile(bytes){
    const data=readAOA(bytes);
    const start=data.slice(0,15).findIndex(row=>['공연명','공연일','공연시간','예매번호'].every(h=>row.map(norm).includes(h)));
    if(start<0) return null;
    const headers=data[start].map(norm);
    const buyer=headers.indexOf('예매자명');
    const viewer=headers.indexOf('관람자명');
    const isBooking=buyer!==-1;
    const required=isBooking?['SMS수신여부','이메일주소','이메일수신여부','좌석수']:['좌석idx','관람자명','성별','나이','지역'];
    if(required.some(h=>!headers.includes(h))) return null;
    // Excel1 has two 연락처 columns. Never fall back to the attendee contact.
    const nameIndex=isBooking?buyer:viewer;
    const phoneIndex=headers.indexOf(isBooking?'예매자연락처':'관람자연락처');
    const tel=phoneIndex>=0?phoneIndex:nameIndex+1;
    if(phoneIndex<0 && headers[tel]!=='연락처') return null;
    const rows=[];
    let invalid=0;
    for(let i=start+1;i<data.length;i++){
      const row=data[i];
      const get=h=>clean(row[headers.indexOf(h)]);
      if(!row.some(clean) || (row.length===1 && !get('예매번호'))) continue;
      const id=get('예매번호'), title=get('공연명');
      const date=fmtDate(row[headers.indexOf('공연일')]);
      const raw=row[headers.indexOf('공연시간')];
      const time=raw===0?'00:00':fmtTime(raw);
      if(!id || !title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
         new Date(date).toISOString().slice(0,10)!==date || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)){
        invalid++; continue;
      }
      const stamp=field=>{
        const v=row[headers.indexOf(field)];
        return typeof v==='number' && serialParts(v)?fmtDate(v)+' '+fmtTime(v):clean(v);
      };
      const base={id,title,date,time,booked:stamp('예매일시')||stamp('예매일'),approved:stamp('승인일시')||stamp('승인일'),
        payment:get('결제방법')||get('결제수단'),venue:get('공연장')||get('공연장명'),genre:get('장르'),account:get('아이디'),name:clean(row[nameIndex]),phone:clean(row[tel])};
      if(isBooking){
        const seats=integer(get('좌석수'));
        rows.push({...base,approvalStatus:get('승인상태').replace(/\s+/g,' ').replace(/\s*,\s*/g,', '),
          email:get('이메일주소'),emailStatus:get('이메일수신여부'),
          sms:get('SMS수신여부')||'확인 필요',seats:seats>0?seats:null});
      }else{
        const age=get('나이');
        const quantity=integer(get('티켓수')||'1');
        if(!get('좌석idx') || !(quantity>0)){invalid++; continue;}
        rows.push({...base,seat:get('좌석idx'),number:get('좌석명')||get('좌석번호'),
          regular:price(get('정상가')||get('정가')),grade:get('좌석등급'),type:get('권종'),unit:price(get('구매가격')),quantity,
          gender:get('성별'),age:/^\d+$/.test(age)?Number(age):age,region:get('지역')});
      }
    }
    return {isBooking,rows,invalid};
  }

  function accountMismatch(booking,seats,phone){
    const id=booking.account;
    if(!id || !seats.some(s=>s.account && s.account!==id)) return false;
    // Only accept a clipped Excel1 ID when every seat confirms the same identity.
    const prefix=id.match(/^([^\uFFFD]+?)(?:\.{2,}|…+)$/)?.[1];
    const full=seats[0].account;
    return !prefix || !full.startsWith(prefix) || full.length<=prefix.length ||
      /\uFFFD|\.{2,}$|…$/.test(full) || !phone || !booking.name ||
      seats.some(s=>s.account!==full || phoneKey(s.phone)!==phone || norm(s.name)!==norm(booking.name));
  }
  function matchesTitle(a,b){
    const x=norm(a),y=norm(b);
    const prefix=s=>s.replace(/(?:\.{2,}|…+)$/,'');
    return x===y || (prefix(x)!==x && !!prefix(x) && y.startsWith(prefix(x))) ||
      (prefix(y)!==y && !!prefix(y) && x.startsWith(prefix(y)));
  }
  // Never repeat the booking total on each ticket line.
  function detailLines(booking,seats){
    if(!seats.length){
      return [{grade:'확인 필요',type:'확인 필요',unit:null,quantity:booking.seats,amount:null}];
    }
    const lines=new Map();
    for(const seat of seats){
      const {grade,type,unit}=seat;
      const payment=seat.payment||booking.payment;
      const id=key(grade,type,unit,seat.regular,payment);
      if(!lines.has(id)) lines.set(id,{grade:grade||'확인 필요',type:type||'확인 필요',
        unit,quantity:0,regular:seat.regular,numbers:[],payment});
      const line=lines.get(id);
      line.quantity+=seat.quantity;
      if(seat.number) line.numbers.push(seat.number);
    }
    for(const line of lines.values()) line.amount=line.unit==null?null:line.unit*line.quantity;
    return [...lines.values()];
  }
  function reconcile(files){
    const groups=new Map(),shows=new Map(),bookings=[],phones=new Map();
    let invalid=0,duplicates=0,conflicts=0,missing1=0,missing2=0,unverified=0;
    for(const [index,file] of files.entries()){
      invalid+=file.invalid;
      for(const row of file.rows){
        const k=key(row.date,row.time,row.id);
        if(!groups.has(k)) groups.set(k,{seats:new Map(),source:index});
        const group=groups.get(k);
        const phone=phoneKey(row.phone);
        if(file.isBooking && phone){
          if(!phones.has(phone)) phones.set(phone,new Set());
          phones.get(phone).add(consent(row.sms)?'yes':norm(row.sms));
        }
        const existing=file.isBooking?group.booking:group.seats.get(row.seat);
        if(existing){
          if(key(existing)===key(row)) duplicates++;
          else group.conflict=true;
        }else if(file.isBooking){group.booking=row;group.source=index;}
        else group.seats.set(row.seat,row);
      }
    }
    for(const group of groups.values()){
      const b=group.booking, seats=[...group.seats.values()], first=seats[0];
      const {date,time,title:originalTitle}=b||first;
      // Excel1 may split a UTF-8 character immediately before its truncation marker.
      const prefix=b && norm(originalTitle).match(/^([^\uFFFD]+?)\uFFFD?(?:\.{2,}|…+)$/)?.[1];
      const full=prefix && first && norm(first.title);
      const restore=full && full.startsWith(prefix) && full.length>prefix.length &&
        !/\uFFFD|\.{2,}$|…$/.test(full) && seats.every(s=>norm(s.title)===full);
      const title=restore?first.title:originalTitle;
      const source=group.source;
      const venue=b?.venue||first?.venue||'';
      const session=key(date,time,norm(title));
      // Keep the editable venue separate for each source until the operator identifies it.
      const k=key(source,session,norm(venue));
      if(!shows.has(k)){
        const metadata=files[source].metadata;
        const fieldKey=key(key(date,time,norm(originalTitle)),norm(venue));
        if(!metadata.has(fieldKey)) metadata.set(fieldKey,{공연장:venue,장르:b?.genre||first?.genre||''});
        shows.set(k,{session,source,date,time,title,info:metadata.get(fieldKey),count:0,missing1:0,missing2:0,errors:0,priceErrors:0});
      }
      const show=shows.get(k);
      if(group.conflict){
        show.errors++; conflicts++; continue;
      }
      if(!b){show.missing1++; missing1++; continue;}
      if(!first){show.missing2++; missing2++;}
      const phone=phoneKey(b.phone);
      const mismatch=first && (accountMismatch(b,seats,phone) || seats.some(s=>!matchesTitle(title,s.title) ||
        (s.venue && norm(s.venue)!==norm(venue))) || b.seats!==seats.reduce((sum,s)=>sum+s.quantity,0));
      if(mismatch){show.errors++; conflicts++;}
      const verified=first && !mismatch && b.name && phone && seats.every(s=>
        norm(s.name)===norm(b.name) && phoneKey(s.phone)===phone &&
        s.gender===first.gender && s.age===first.age && s.region===first.region);
      if(first && !verified && !b.onsite) unverified++;
      const lines=detailLines(b,mismatch?[]:seats);
      const priceError=!!first && !mismatch && lines.some(line=>line.amount==null);
      if(priceError) show.priceErrors++;
      bookings.push({...b,title,booked:b.booked||(!mismatch && first?.booked)||'',
        approved:b.approved||(!mismatch && first?.approved)||'',show,lines,phoneKey:phone,
        gender:verified?first.gender:'',age:verified?first.age:'',region:verified?first.region:''});
      show.count++;
    }
    const order=(a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.title.localeCompare(b.title,'ko');
    return {bookings:bookings.sort(order),shows:[...shows.values()].sort(order),phones,
      invalid,duplicates,conflicts,missing1,missing2,unverified};
  }

  const files=[];
  let current=reconcile(files),busy=false,generation=0;
  function selected(){
    const rows=new Map(),bookings=current.bookings;
    let detailCount=0;
    for(const row of current.bookings){
      detailCount+=row.lines.length;
      if(row.onsite) continue;
      const phone=row.phoneKey;
      const mixed=phone && current.phones.get(phone).size>1;
      const {session,source,info}=row.show;
      // Never infer that two unidentified venues in different files are the same.
      const venue=norm(info.공연장)||source;
      const id=phone?key(session,venue,phone):row;
      if(!rows.has(id)) rows.set(id,{row,sms:mixed?'확인 필요':row.sms});
    }
    return {buyers:[...rows.values()],bookings,detailCount};
  }
  // Count imported sessions before applying the export filters, including Excel2-only sessions.
  function updateReview(){
    const sessions=new Set(),sources=new Map(),unidentified=new Set();
    for(const {session,source,info,count} of current.shows){
      const venue=norm(info.공연장);
      sessions.add(key(session,venue||source));
      if(!count) continue;
      if(!sources.has(session)) sources.set(session,new Set());
      sources.get(session).add(source);
      if(!venue) unidentified.add(session);
    }
    el('VenueHint').hidden=![...unidentified].some(session=>sources.get(session).size>1);
    if(busy) return;
    const summary=[];
    if(files.length) summary.push(files.length+'개 파일');
    if(sessions.size) summary.push(sessions.size+'회차');
    if(current.bookings.length) summary.push(current.bookings.length.toLocaleString()+'건');
    el('Status').textContent=summary.join(' · ');
  }
  const previewButtons=el('Counts').querySelectorAll('button');
  let detailView=false;
  for(const button of previewButtons) button.onclick=()=>{
    detailView=button.dataset.preview==='detail';
    el('Preview').scrollTo(0,0);
    update();
  };
  function preview(buyers,detailCount){
    const table=el('Preview').querySelector('table');
    table.replaceChildren();
    if(!detailCount) detailView=false;
    else if(!buyers.length) detailView=true;
    for(const button of previewButtons) button.disabled=button.dataset.preview==='roster' && !buyers.length;
    for(const button of previewButtons) button.setAttribute('aria-pressed',String((button.dataset.preview==='detail')===detailView));
    if(!detailCount) return;
    const limit=30,total=detailView?detailCount:buyers.length;
    table.setAttribute('aria-label',detailView?'예매 상세 내역 미리보기':'예매자 명단 미리보기');
    // Use the export builders, including conditional columns and Excel formats.
    const {sheet}=detailView?detailSheet(current.bookings,limit):rosterSheet(buyers,limit);
    renderPreviewTable(table,sheet);
    el('Limit').textContent=total>limit?'미리보기 30행 · 다운로드 시 전체 '+total.toLocaleString()+'행 포함':'';
  }
  function renderPreviewTable(table,sheet){
    const head=table.createTHead().insertRow(),body=table.createTBody();
    const [labels,...rows]=XLSX.utils.sheet_to_json(sheet,{header:1,raw:false,defval:''});
    for(const label of labels){
      const th=document.createElement('th');
      th.textContent=label;
      head.append(th);
    }
    for(const values of rows){
      const tr=body.insertRow();
      for(const value of values) tr.insertCell().textContent=value;
    }
  }
  function update(){
    const {buyers,detailCount}=selected();
    updateReview();
    const available=current.bookings.length>0;
    el('Output').hidden=!available;
    preview(buyers,detailCount);
    el('RosterCount').textContent=buyers.length.toLocaleString()+'행';
    el('DetailCount').textContent=detailCount.toLocaleString()+'행';
    document.getElementById('extractCurrent').disabled=el('Use').disabled=el('Save').disabled=busy || !available || !allowed();
  }
  function render(){
    current=reconcile(files);
    const {shows,invalid,duplicates,conflicts,missing1,missing2,unverified}=current;
    el('Review').hidden=el('Connector').hidden=!files.length;
    const priceErrors=shows.reduce((sum,show)=>sum+show.priceErrors,0);
    el('Notice').textContent=[
      invalid?'읽을 수 없는 파일 또는 행 '+invalid+'개 제외 · 파일별 결과를 확인하세요.':'',
      files.length && !shows.length && !invalid?'예매 내역이 없습니다. 다른 파일을 넣어 주세요.':'',
      duplicates?'중복된 원본 행 '+duplicates+'개 제외':'',
      missing1?'엑셀1 누락 '+missing1+'건 제외 · 해당 공연의 엑셀1을 추가하세요.':'',
      missing2?'엑셀2 누락 '+missing2+'건 · 기본 정보만 저장됩니다.':'',
      conflicts?'대조 오류 '+conflicts+'건 · 충돌한 예매는 제외하고 좌석 불일치 시 엑셀1만 사용합니다.':'',
      priceErrors?'구매가격 누락 '+priceErrors+'건':'',
      unverified?'예매자와 관람자 일치 여부 미확인 '+unverified+'건 · 성별·연령·지역 공란':''
    ].filter(Boolean).join('\n');
    el('Files').hidden=!files.length;
    if(!files.length) el('Files').open=false;
    else if(invalid || !shows.length) el('Files').open=true;
    el('List').replaceChildren();
    files.forEach((file,i)=>{
      const line=document.createElement('div'),remove=document.createElement('button');
      line.textContent=(i+1)+'번 · '+file.name+' · '+(file.error?'파일 형식 확인 필요':(file.isBooking?'엑셀1 ':'엑셀2 ')+file.rows.length+'행'+(file.invalid?' · 오류 '+file.invalid+'행':''));
      remove.className='btn ghost sm';
      remove.textContent='제거';
      remove.onclick=()=>{if(!busy){files.splice(i,1);render();}};
      line.append(remove);
      el('List').append(line);
    });
    el('Table').hidden=!shows.length;
    el('Shows').replaceChildren();
    for(const [index,show] of shows.entries()){
      const tr=el('Shows').insertRow();
      const status=[show.missing1?'엑셀1 필요 '+show.missing1+'건':'',show.missing2?'엑셀2 필요 '+show.missing2+'건':'',
        show.errors?'대조 오류 '+show.errors+'건':'',show.priceErrors?'구매가격 누락 '+show.priceErrors+'건':''].filter(Boolean).join(' · ')||'일치';
      for(const value of [index+1,show.title,show.date+' '+show.time,show.count,status]) tr.insertCell().textContent=value;
      // An Excel2-only row will be replaced by the booking file when it arrives.
      if(!show.count){
        for(let i=0;i<2;i++) tr.insertCell().textContent='—';
        continue;
      }
      const info=show.info;
      for(const field of ['공연장','장르']){
        const input=document.createElement('input');
        input.setAttribute('aria-label',(index+1)+'번 '+show.title+' '+show.date+' '+show.time+' '+field);
        input.type='text';
        input.autocomplete='off';
        input.placeholder=field+' 입력';
        input.value=info[field]||'';
        input.oninput=()=>{info[field]=input.value.trim();update();};
        tr.insertCell().append(input);
      }
    }
    update();
  }

  function appendSheet(book,name,sheet,widths){
    sheet['!cols']=widths.map(wch=>({wch}));
    sheet['!autofilter']={ref:sheet['!ref']};
    XLSX.utils.book_append_sheet(book,sheet,name);
  }
  const rosterHeader=['공연장','장르','예매자명','예매자 연락처','이메일주소','이메일수신여부','SMS수신여부','공연명','공연일','공연시간','성별','연령','지역'];
  // Infer only from a single standard fare in this exact source/session/grade.
  function standardFares(bookings){
    const fares=new Map();
    for(const row of bookings){
      const grades=fares.get(row.show)||new Map();
      fares.set(row.show,grades);
      for(const line of row.lines){
        if(line.grade==='확인 필요' || norm(line.type)!=='일반' || line.unit==null) continue;
        const prior=grades.get(line.grade);
        grades.set(line.grade,prior===undefined || prior===line.unit?line.unit:null);
      }
    }
    return fares;
  }
  function detailSheet(bookings,limit=Infinity){
    const header=['공연장','장르','공연명','공연일','공연시간','예매번호','예매자명','예매자 연락처',...detailFields.map(field=>field.title)];
    const widths=[22,14,48,14,12,22,16,20,...detailFields.map(field=>field.width)];
    const fares=standardFares(bookings);
    const approvals=bookings.some(row=>row.approved);
    const explicit=bookings.some(row=>row.lines.some(line=>line.regular!=null));
    header.push('예매일시');
    widths.push(22);
    if(approvals){header.push('승인일시');widths.push(22);}
    header.push('좌석번호','정상가','할인금액','할인율','결제수단','승인상태');
    widths.push(42,22,16,12,18,48);
    const sheet=XLSX.utils.aoa_to_sheet([header]);
    let count=0;
    outer: for(const row of bookings){
      const info=row.show.info;
      for(const line of row.lines){
        const values=[info.공연장,info.장르,row.title,excelDate(row.date),row.time,row.id,row.name,row.phone,
          ...detailFields.map(field=>field.value(line))];
        values.push(row.booked);
        if(approvals) values.push(row.approved);
        const regular=explicit?line.regular:fares.get(row.show).get(line.grade);
        const valid=regular>0 && line.unit!=null && line.unit>=0 && line.unit<=regular;
        const diff=valid?regular-line.unit:null;
        values.push(line.numbers?.join(', ')||'',regular==null?'':money(regular),
          valid?money(diff*line.quantity):'',valid?{t:'n',v:diff/regular,z:'0.00%'}:'',line.payment||row.payment,row.approvalStatus);
        XLSX.utils.sheet_add_aoa(sheet,[values],{origin:-1});
        if(++count===limit) break outer;
      }
    }
    return {sheet,widths};
  }
  function rosterSheet(buyers,limit=Infinity){
    const widths=[22,14,16,20,34,18,18,48,14,12,8,8,22];
    const sheet=XLSX.utils.aoa_to_sheet([rosterHeader]);
    for(const item of buyers.slice(0,limit)){
      const {row:r,sms}=item;
      const info=r.show.info;
      const values=[info.공연장||'',info.장르||'',r.name,r.phone,r.email,r.emailStatus,sms,r.title,
        excelDate(r.date),r.time,r.gender,r.age,r.region];
      // SheetJS treats strings as text cells, including leading '=' and '+'.
      XLSX.utils.sheet_add_aoa(sheet,[values],{origin:-1});
    }
    return {sheet,widths};
  }
  function rosterBook(){
    const {buyers,bookings}=selected();
    if(!bookings.length) return;
    const book=XLSX.utils.book_new();
    const roster=rosterSheet(buyers),detail=detailSheet(bookings);
    appendSheet(book,'예매자 명단',roster.sheet,roster.widths);
    appendSheet(book,'예매 상세 내역',detail.sheet,detail.widths);
    return book;
  }
  function saveBook(book,filename){
    const data=XLSX.write(book,{type:'array',bookType:'xlsx',compression:true});
    const url=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const link=document.createElement('a');
    link.href=url;
    link.download=filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function download(){
    if(!allowed() || busy) return;
    try{
      saveBook(rosterBook(),'예매자명단_엔티켓_회차별.xlsx');
    }catch{
      el('Notice').textContent='엑셀을 만들 수 없습니다. 파일 수를 줄인 뒤 다시 시도해 주세요.';
    }
  }
  async function add(batch){
    if(!allowed() || busy || !batch.length) return;
    const revision=generation;
    busy=true;
    el('Review').hidden=el('Connector').hidden=false;
    el('Input').disabled=true;
    document.getElementById('extractCurrent').disabled=el('Use').disabled=el('Save').disabled=true;
    for(const [i,file] of batch.entries()){
      el('Status').textContent='파일 읽는 중 '+(i+1)+' / '+batch.length;
      let parsed=null;
      try{
        if(/\.xlsx?$/i.test(file.name)){
          const bytes=new Uint8Array(await file.arrayBuffer());
          if(revision!==generation || !allowed()) return;
          parsed=parseFile(bytes);
          if(parsed?.isBooking) markCounterBookings(parsed.rows);
        }
      }catch{ /* Never display workbook content or library errors. */ }
      if(revision!==generation || !allowed()) return;
      files.push({name:file.name,metadata:new Map(),...(parsed||{error:true,invalid:1,rows:[]})});
    }
    busy=false;
    el('Input').disabled=false;
    render();
  }
  function reset(){
    generation++;
    files.length=0;
    busy=false;
    el('Input').disabled=false;
    el('Input').value='';
    extractor.reset();
    render();
  }
  el('Input').onchange=e=>{
    const batch=Array.from(e.target.files);
    e.target.value='';
    add(batch);
  };
  const {port1:dropPort,port2}=new MessageChannel();
  parent.postMessage({buyerDropReady:true},'*',[port2]);
  const making=()=>allowed() && !el('Work').hidden;
  function dropFiles(batch){
    if(!making()) return;
    dropPort.postMessage('leave');
    if(busy) return dropPort.postMessage('busy');
    const excel=batch.filter(f=>f instanceof File && /\.xlsx?$/i.test(f.name));
    if(!excel.length) return dropPort.postMessage('invalid');
    add(excel);
  }
  dropPort.onmessage=event=>dropFiles(event.data);
  for(const type of ['dragover','drop']) document.addEventListener(type,event=>{
    if(!making() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    if(type==='drop') dropFiles(Array.from(event.dataTransfer.files));
    else{
      event.dataTransfer.dropEffect=busy?'none':'copy';
      dropPort.postMessage(busy?'busy':'over');
    }
  });
  document.addEventListener('dragleave',event=>{
    if(!event.relatedTarget) dropPort.postMessage('leave');
  });
  el('Save').onclick=download;
  el('Reset').onclick=reset;
  