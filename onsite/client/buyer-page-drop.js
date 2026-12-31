  // The sandbox opens a one-way file delivery channel. Never forward files
  // to a window by wildcard origin, or reuse a channel after logout.
  let dropFrame,dropPort,dropTimer;
  const dropHint=document.createElement('div');
  dropHint.style.cssText='position:fixed;inset:12px;z-index:9999;pointer-events:none;border:3px dashed #12685d;border-radius:14px;background:#147d7012';
  const badge=document.createElement('div');
  badge.style.cssText='width:fit-content;max-width:90%;margin:30px auto;padding:14px 22px;border-radius:12px;background:#12584f;color:white;font-weight:bold';
  dropHint.append(badge);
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
    clearDrop();
    if(!canDrop()) return;
    badge.textContent=text;
    document.body.append(dropHint);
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
      if(data==='over') hintDrop('여기에 엑셀 파일을 놓아 추가하세요');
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
      hintDrop('여기에 엑셀 파일을 놓아 추가하세요');
    }else{
      clearDrop();
      dropPort.postMessage(Array.from(event.dataTransfer.files).filter(f=>/\.xlsx?$/i.test(f.name)));
    }
  });
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget) clearDrop();});
