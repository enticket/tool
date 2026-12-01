import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import {formatCaption} from '../src/instagram-caption.mjs';
const data={title:'테스트 공연',description:'',venue:'공연장',age:'',duration:'',price:'',inquiry:'02-123-4567',schedules:[{date:'2026-11-20',time:'19:30',text:'원문'}],tags:['공연','공연','엔티켓','지역','극장','장르','초과']};
const env={LOGIN_RATE_LIMITER:{limit:async()=>({success:true})},GOOGLE_CLIENT_ID:'client',ALLOWED_EMAILS:'staff@example.test',GEMINI_API_KEY:'secret-key'};
function request(file=new Blob([new Uint8Array([255,216,255,0])],{type:'image/jpeg'})){
 const form=new FormData();form.set('access_token','google-token');form.set('file',file,'poster.jpg');
 return new Request('https://tools.enticket.kr/api/instagram/caption',{method:'POST',body:form});
}
test('formats date, inquiry, missing fields and five unique tags',()=>{
 const r=formatCaption(data);assert.match(r.caption,/2026\.11\.20\.\(금\) 오후 7시 30분/);assert.match(r.caption,/문의 \| 02-123-4567/);assert.match(r.caption,/\[좌석 등급·가격\]/);assert.equal(r.caption.match(/#/g).length,5);assert.ok(r.missing.includes('price'));
 assert.match(formatCaption({...data,schedules:[{date:'2026-02-30',time:'19:00',text:'2월 말'}]}).caption,/일시 \| 2월 말/);
});
function mock(t,{allowed=true,status=200,payload,fetchError}={}){
 const calls=[];t.mock.method(globalThis,'fetch',async(url,opts)=>{
  if(String(url).includes('tokeninfo'))return Response.json({aud:'client',expires_in:300,email:allowed?'staff@example.test':'other@example.test',email_verified:true});
  calls.push({url,opts});assert.equal(opts.redirect,'manual');assert.equal(opts.headers['x-goog-api-key'],'secret-key');assert.ok(!opts.body.includes('google-token'));
  if(fetchError) throw fetchError;
  return Response.json(payload||{candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(data)}]}}]},{status});
 });return calls;
}
test('authorized request returns Gemini caption',async t=>{const calls=mock(t);const r=await worker.fetch(request(),env);assert.equal(r.status,200);assert.match((await r.json()).caption,/테스트 공연/);assert.equal(calls.length,1);});
test('denied identity cannot call Gemini',async t=>{const calls=mock(t,{allowed:false});assert.equal((await worker.fetch(request(),env)).status,403);assert.equal(calls.length,0);});
test('missing key and invalid image fail before Gemini',async t=>{const calls=mock(t);assert.equal((await worker.fetch(request(),{...env,GEMINI_API_KEY:''})).status,503);assert.equal((await worker.fetch(request(new Blob(['bad'],{type:'image/jpeg'})),env)).status,400);assert.equal(calls.length,0);});
const upstreamFailures = [
  {status:429, replyStatus:429, code:'caption_rate_limited'},
  {status:403, reason:'FREE_TIER_VERIFICATION_REQUIRED', replyStatus:503, code:'caption_verification_required'},
  {status:400, reason:'API_KEY_INVALID', replyStatus:503, code:'caption_access_denied'},
  {status:401, replyStatus:503, code:'caption_access_denied'},
  {status:403, reason:'UNKNOWN_REASON', replyStatus:503, code:'caption_access_denied'},
  {status:400, replyStatus:502, code:'caption_request_rejected'},
  {status:404, replyStatus:503, code:'caption_model_unavailable'},
  {status:503, replyStatus:503, code:'caption_service_busy'},
  {status:302, replyStatus:502, code:'caption_unavailable'},
];
for(const failure of upstreamFailures){
  const {status, reason, replyStatus, code} = failure;
  test(`maps Gemini ${status} ${reason || ''} to ${code} without retrying or exposing upstream details`, async t => {
    const details = [{debugInfo:'private diagnostic'}];
    if(reason) details.push({'@type':'type.googleapis.com/google.rpc.ErrorInfo', reason});
    const calls = mock(t,{status, payload:{error:{message:'private provider message', details}}});
    const response = await worker.fetch(request(),env);
    assert.equal(response.status,replyStatus);
    assert.deepEqual(await response.json(),{error:code});
    assert.equal(calls.length,1);
  });
}
test('returns a sanitized timeout after a single Gemini request', async t => {
  const calls = mock(t,{fetchError:new DOMException('private timeout detail','TimeoutError')});
  const response = await worker.fetch(request(),env);
  assert.equal(response.status,504);
  assert.deepEqual(await response.json(),{error:'caption_timeout'});
  assert.equal(calls.length,1);
});
test('keeps other network failures generic after a single Gemini request', async t => {
  const calls = mock(t,{fetchError:new TypeError('private network detail')});
  const response = await worker.fetch(request(),env);
  assert.equal(response.status,502);
  assert.deepEqual(await response.json(),{error:'caption_unavailable'});
  assert.equal(calls.length,1);
});
test('rejects malformed model output',async t=>{mock(t,{payload:{candidates:[{finishReason:'STOP',content:{parts:[{text:'{}'}]}}]}});assert.deepEqual(await (await worker.fetch(request(),env)).json(),{error:'caption_invalid_response'});});
