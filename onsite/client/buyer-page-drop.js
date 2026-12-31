  // The sandbox opens a one-way file delivery channel. Never forward files
  // to a window by wildcard origin, or reuse a channel after logout.
  let dropFrame,dropPort,dropTimer;
  const dropHint=document.createElement('div');
  dropHint.setAttribute('role','status');
  dropHint.style.cssText=[
    'position:fixed','top:18px','right:20px','z-index:9999','pointer-events:none',
    'display:flex','align-items:center','gap:10px','max-width:calc(100vw - 40px)',
    'padding:9px 15px 9px 10px','background:white','border:1px solid #ddd3fa',
    'border-radius:14px','box-shadow:0 4px 18px #39207418','color:#462781',
    'font-size:14px','font-weight:600','line-height:1.5'
  ].join(';');
  const mark=document.createElement('span');
  mark.style.cssText='display:grid;place-items:center;background:#f1ecff;color:#693cc3;width:30px;height:30px;flex:none;border-radius:9px';
  mark.innerHTML='<svg class="ico" aria-hidden="true"><use href="#i-plus"/></svg>';
  const badge=document.createElement('span');
  dropHint.append(mark,badge);
  function clearDrop(){
    clearTimeout(dropTimer);
    dropHint.remove();
  }
  function resetDrop(){
    clearDrop();
    dropPort?.close();
    dropPort=dropFrame=null;
  }
  function canDrop(){
    return active() && canOpen() && selected.dataset.buyerView==='make' &&
      dropFrame && dropFrame===host.querySelector('iframe');
  }
  function hintDrop(text){
    if(!canDrop()) return clearDrop();
    clearTimeout(dropTimer);
    if(badge.textContent!==text) badge.textContent=text;
    if(!dropHint.isConnected) document.body.append(dropHint);
    dropTimer=setTimeout(clearDrop,1500);
  }
  window.addEventListener('message',event=>{
    const frame=host.querySelector('iframe');
    if(!frame || event.source!==frame.contentWindow || event.origin!=='null' ||
       !canOpen() || event.data?.buyerDropReady!==true || !event.ports[0]) return;
    resetDrop();
    dropFrame=frame;
    dropPort=event.ports[0];
    dropPort.onmessage=({data})=>{
      if(data==='leave') clearDrop();
      if(data==='over') hintDrop('놓으면 엑셀이 추가됩니다');
      if(data==='invalid') hintDrop('엑셀 파일(.xls, .xlsx)만 추가할 수 있습니다');
      if(data==='busy') hintDrop('파일을 읽는 중입니다. 잠시 후 다시 놓아 주세요');
    };
  });
  for(const type of ['dragover','drop']) document.addEventListener(type,event=>{
    if(!active() || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    if(!canDrop()) return;
    if(type==='dragover'){
      event.dataTransfer.dropEffect='copy';
      hintDrop('놓으면 엑셀이 추가됩니다');
    }else{
      clearDrop();
      dropPort.postMessage(Array.from(event.dataTransfer.files).filter(f=>/\.xlsx?$/i.test(f.name)));
    }
  });
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget) clearDrop();});
