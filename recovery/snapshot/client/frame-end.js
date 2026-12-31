document.getElementById('buyerApp').hidden=false;
  document.getElementById('buyerLoadError').hidden=true;
  reset();
  // Only layout height, calendar visibility and the extraction navigation signal leave this frame.
  new ResizeObserver(()=>parent.postMessage({buyerHeight:Math.ceil(document.body.getBoundingClientRect().height)},'*')).observe(document.body);
})();

}