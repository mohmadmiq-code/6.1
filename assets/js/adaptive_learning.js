/* Core Up — lesson 6.1 adaptive analytics. Offline, lesson-scoped, model-driven. */
(function(){
  'use strict';
  if(window.AdaptiveLearning && window.AdaptiveLearning.__lesson61Version === '2.1.0') return;

  const LESSON_ID = '6.1';
  const KEYS = Object.freeze({
    events: 'stat102_6_1_events_v1',
    mastery: 'stat102_6_1_mastery_v1',
    session: 'stat102_6_1_session_v1',
    analytics: 'stat102_6_1_analytics_v1'
  });
  const MAX_EVENTS = 1000;
  let models = {bkt:null, lr:null, extended:null};
  let modelError = '';

  function safeParse(raw, fallback){ try{ const v=JSON.parse(raw); return v==null?fallback:v; }catch(_e){ return fallback; } }
  function getJSON(key, fallback){ try{ return safeParse(localStorage.getItem(key), fallback); }catch(_e){ return fallback; } }
  function setJSON(key, value){ try{ localStorage.setItem(key, JSON.stringify(value)); return true; }catch(_e){ return false; } }
  function clamp(v,min,max){ v=Number(v); return Number.isFinite(v)?Math.max(min,Math.min(max,v)):min; }
  function sigmoid(z){ return 1/(1+Math.exp(-clamp(z,-50,50))); }
  function nowIso(){ return new Date().toISOString(); }
  function randomId(){
    try{ const a=new Uint32Array(2); crypto.getRandomValues(a); return `${Date.now()}-${a[0].toString(16)}${a[1].toString(16)}`; }
    catch(_e){ return `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
  }
  function emit(name, detail){ try{ window.dispatchEvent(new CustomEvent(name,{detail})); }catch(_e){} }

  function ensureSession(){
    let s=getJSON(KEYS.session,null);
    if(!s || s.lesson_id!==LESSON_ID){ s={lesson_id:LESSON_ID,session_id:randomId(),started_at:nowIso()}; setJSON(KEYS.session,s); }
    return s;
  }
  function newSession(){ const s={lesson_id:LESSON_ID,session_id:randomId(),started_at:nowIso()}; setJSON(KEYS.session,s); emit('stat102:lesson61-session',s); return s; }
  function getEvents(){ const e=getJSON(KEYS.events,[]); return Array.isArray(e)?e:[]; }
  function saveEvents(events){ return setJSON(KEYS.events,(Array.isArray(events)?events:[]).slice(-MAX_EVENTS)); }
  function getMasteryMap(){ const m=getJSON(KEYS.mastery,{}); return m&&typeof m==='object'&&!Array.isArray(m)?m:{}; }
  function saveMasteryMap(m){ return setJSON(KEYS.mastery,m||{}); }
  function getAnalyticsState(){
    const fallback={lesson_id:LESSON_ID,theta:0,theta_se:1,skill_memory:{},calibration:[],error_counts:{conceptual:0,computational:0,application:0},last_prediction:null};
    const a=getJSON(KEYS.analytics,fallback);
    return Object.assign(fallback,a&&typeof a==='object'?a:{});
  }
  function saveAnalyticsState(a){ return setJSON(KEYS.analytics,a); }

  function validateBKT(m){
    if(!m || m.lesson!==LESSON_ID || !Array.isArray(m.skills)) throw new Error('ملف BKT لا يخص الدرس 6.1 أو لا يحتوي قائمة مهارات.');
    ['prior_mastery','learn_rate','guess','slip'].forEach(k=>{ if(!Number.isFinite(Number(m[k]))) throw new Error('معلمة BKT مفقودة: '+k); });
    return m;
  }
  function validateLR(m){
    if(!m || m.lesson!==LESSON_ID || !Array.isArray(m.features) || !m.weights) throw new Error('ملف LR لا يخص الدرس 6.1 أو بنيته غير مكتملة.');
    if(!Number.isFinite(Number(m.weights.bias))) throw new Error('وزن bias مفقود في LR.');
    m.features.forEach(k=>{ if(!Number.isFinite(Number(m.weights[k]))) throw new Error('وزن LR مفقود: '+k); });
    return m;
  }
  function validateExtended(m){
    if(!m || m.lesson!==LESSON_ID || !m.knn || !m.naive_bayes || !m.fuzzy || !m.ensemble_weights || !m.irt || !m.forgetting) throw new Error('ملف المؤشرات الإضافية غير مكتمل.');
    return m;
  }
  async function fetchJson(path){ const r=await fetch(path,{cache:'no-store'}); if(!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return r.json(); }
  async function loadModelWeights(paths){
    paths=paths||{}; modelError='';
    try{
      const [b,l,x]=await Promise.all([
        fetchJson(paths.bktPath||'../models/bkt_model.json'),
        fetchJson(paths.lrPath||'../models/lr_model.json'),
        fetchJson(paths.extendedPath||'../models/extended_models.json')
      ]);
      models.bkt=validateBKT(b); models.lr=validateLR(l); models.extended=validateExtended(x);
      const mastery=getMasteryMap();
      models.bkt.skills.forEach(skill=>{ if(!Number.isFinite(Number(mastery[skill]))) mastery[skill]=Number(models.bkt.prior_mastery); });
      saveMasteryMap(mastery); ensureSession();
      const result={ok:true,models:getModelSummary()}; emit('stat102:lesson61-models-ready',result); return result;
    }catch(err){
      models={bkt:null,lr:null,extended:null}; modelError=String(err&&err.message||err); const result={ok:false,error:modelError}; emit('stat102:lesson61-models-error',result); throw err;
    }
  }
  function getModelSummary(){ return {ready:!!(models.bkt&&models.lr&&models.extended),error:modelError,bkt_version:models.bkt&&models.bkt.version,lr_version:models.lr&&models.lr.version,extended_version:models.extended&&models.extended.version}; }
  function requireModels(){ if(!models.bkt||!models.lr||!models.extended) throw new Error(modelError||'نماذج التحليل لم تُحمّل بعد.'); }
  function getMastery(skillId){ requireModels(); const skill=String(skillId||''); if(!models.bkt.skills.includes(skill)) throw new Error('مهارة غير موجودة في BKT: '+skill); const m=getMasteryMap(); const v=Number(m[skill]); return Number.isFinite(v)?v:Number(models.bkt.prior_mastery); }
  function updateBKT(skillId,isCorrect){
    requireModels(); const skill=String(skillId||''); const p=getMastery(skill); const L=Number(models.bkt.learn_rate), G=Number(models.bkt.guess), S=Number(models.bkt.slip);
    const num=isCorrect?p*(1-S):p*S; const den=isCorrect?(p*(1-S)+(1-p)*G):(p*S+(1-p)*(1-G));
    const posterior=den>0?num/den:p; const updated=clamp(posterior+(1-posterior)*L,0.001,0.999);
    const map=getMasteryMap(); map[skill]=updated; saveMasteryMap(map);
    return {skill_id:skill,prior_mastery:p,posterior,mastery:updated,parameters:{learn_rate:L,guess:G,slip:S}};
  }
  function difficultyValue(value){
    requireModels(); const key=String(value==null?'medium':value).trim(); const mp=models.extended.difficulty_map||{};
    if(Number.isFinite(Number(value))) return clamp(Number(value),0,1);
    if(Number.isFinite(Number(mp[key]))) return Number(mp[key]);
    const low=key.toLowerCase(); if(Number.isFinite(Number(mp[low]))) return Number(mp[low]);
    return 0.5;
  }
  function predictMastery(payload){
    requireModels(); payload=payload||{};
    const values={
      difficulty:difficultyValue(payload.difficulty),
      attempts_count:Math.max(1,Number(payload.attempts_count)||1),
      used_help:payload.used_help?1:0,
      time_spent_sec:clamp(Number(payload.time_spent_sec)||0,0,600),
      showed_solution:payload.showed_solution?1:0,
      bkt_mastery:clamp(Number(payload.bkt_mastery),0,1)
    };
    let z=Number(models.lr.weights.bias), contributions={bias:z};
    models.lr.features.forEach(f=>{ const c=Number(models.lr.weights[f])*Number(values[f]||0); contributions[f]=c; z+=c; });
    const p=clamp(sigmoid(z),0.001,0.999);
    return {probability_mastered:p,predicted_success:p,z,features:values,contributions,weights:Object.assign({},models.lr.weights),difficulty_mapping:Object.assign({},models.extended.difficulty_map)};
  }
  function recent(events,n){ return events.slice(-Math.max(1,n||8)); }
  function accuracy(events){ return events.length?events.filter(e=>e.correct).length/events.length:0; }
  function avgAttempts(events){ return events.length?events.reduce((s,e)=>s+(Number(e.attempts_count)||1),0)/events.length:1; }
  function computeKNN(events,mastery){
    requireModels(); const r=recent(events,8); const f=[accuracy(r),clamp(mastery,0,1),clamp((avgAttempts(r)-1)/2,0,1)];
    const cfg=models.extended.knn, eps=Number(cfg.epsilon)||0.08, k=Math.max(1,Number(cfg.k)||3);
    const near=(cfg.prototypes||[]).map(p=>{ const pf=p.features||[]; const d=Math.sqrt(f.reduce((s,v,i)=>s+Math.pow(v-Number(pf[i]||0),2),0)); return {distance:d,weight:1/(d+eps),success:Number(p.success)||0}; }).sort((a,b)=>a.distance-b.distance).slice(0,k);
    const sw=near.reduce((s,x)=>s+x.weight,0)||1; return {score:clamp(near.reduce((s,x)=>s+x.weight*x.success,0)/sw,0,1),features:f,neighbors:near};
  }
  function helpRate(events){ return events.length?events.filter(e=>e.used_help||e.showed_solution).length/events.length:0; }
  function meanMastery(){ if(!models.bkt) return 0; const map=getMasteryMap(); return models.bkt.skills.reduce((s,k)=>s+Number(map[k]??models.bkt.prior_mastery),0)/Math.max(1,models.bkt.skills.length); }
  function computeNaiveBayes(events,mastery){
    requireModels(); const cfg=models.extended.naive_bayes, r=recent(events,8), th=cfg.thresholds||{};
    const observed={recent_accuracy_high:accuracy(r)>=Number(th.recent_accuracy_high||0.65),mastery_high:Number(mastery)>=Number(th.mastery_high||0.60),attempts_low:avgAttempts(r)<=Number(th.attempts_low||1.40),help_low:helpRate(r)<=Number(th.help_low||0.35)};
    let ps=clamp(Number(cfg.prior_success),0.01,0.99), pf=1-ps; const details={};
    Object.keys(cfg.features||{}).forEach(k=>{const f=cfg.features[k]||{},yes=!!observed[k],ls=clamp(Number(f.success),0.01,0.99),lf=clamp(Number(f.failure),0.01,0.99);ps*=yes?ls:(1-ls);pf*=yes?lf:(1-lf);details[k]={observed:yes,success_likelihood:yes?ls:1-ls,failure_likelihood:yes?lf:1-lf};});
    const den=ps+pf, score=clamp(den?ps/den:Number(cfg.prior_success)||0.5,0.001,0.999); return {score,observed,details};
  }
  function rampLow(v,end){return clamp((Number(end)-Number(v))/Math.max(0.001,Number(end)),0,1);}
  function rampHigh(v,start){return clamp((Number(v)-Number(start))/Math.max(0.001,1-Number(start)),0,1);}
  function computeFuzzy(events,mastery){
    requireModels(); const cfg=models.extended.fuzzy, r=recent(events,8), acc=accuracy(r), attempts=avgAttempts(r), help=helpRate(r);
    const mLow=rampLow(mastery,cfg.mastery.low_end),mHigh=rampHigh(mastery,cfg.mastery.high_start),mMed=clamp(1-Math.max(mLow,mHigh),0,1);
    const aLow=rampLow(acc,cfg.accuracy.low_end),aHigh=rampHigh(acc,cfg.accuracy.high_start),aMed=clamp(1-Math.max(aLow,aHigh),0,1);
    const effortGood=Math.min(clamp((Number(cfg.effort.poor_attempts)-attempts)/Math.max(0.001,Number(cfg.effort.poor_attempts)-Number(cfg.effort.good_attempts)),0,1),clamp((Number(cfg.effort.poor_help_rate)-help)/Math.max(0.001,Number(cfg.effort.poor_help_rate)-Number(cfg.effort.good_help_rate)),0,1));
    const effortPoor=clamp(1-effortGood,0,1), strong=Math.min(mHigh,aHigh,effortGood), support=Math.max(mLow,aLow,effortPoor), developing=Math.max(Math.min(mMed,aMed),Math.min(mHigh,aMed),Math.min(mMed,aHigh));
    const out=cfg.outputs||{support:0.25,developing:0.58,strong:0.86}, den=strong+developing+support||1;
    return {score:clamp((strong*Number(out.strong)+developing*Number(out.developing)+support*Number(out.support))/den,0,1),memberships:{mastery:{low:mLow,medium:mMed,high:mHigh},accuracy:{low:aLow,medium:aMed,high:aHigh},effort:{good:effortGood,poor:effortPoor}},rules:{strong,developing,support},inputs:{accuracy:acc,mastery:Number(mastery),attempts,help_rate:help}};
  }
  function weightedEnsemble(parts){ requireModels(); const w=models.extended.ensemble_weights; let score=0,total=0; Object.keys(w).forEach(k=>{ const ww=Number(w[k])||0; score+=ww*Number(parts[k]||0); total+=ww; }); return clamp(total?score/total:0,0,1); }
  function updateExtended(event,bkt,lr){
    requireModels(); const a=getAnalyticsState(), cfg=models.extended, events=getEvents();
    const diffKey=difficultyValue(event.difficulty)<=0.25?'easy':difficultyValue(event.difficulty)>=0.75?'hard':'medium';
    const irt=cfg.irt, discr=Number(irt.discrimination)||1, b=Number((irt.difficulty||{})[diffKey])||0;
    const theta=Number.isFinite(Number(a.theta))?Number(a.theta):Number(irt.initial_theta)||0;
    const p=1/(1+Math.exp(-discr*(theta-b))); const n=events.length; const eta=(Number(irt.learning_rate)||0.65)/(1+n*0.02);
    a.theta=clamp(theta+eta*((event.correct?1:0)-p),-3,3); a.theta_se=clamp(1/Math.sqrt(1+n*0.5),0.15,Number(irt.initial_standard_error)||1);
    const mem=a.skill_memory&&typeof a.skill_memory==='object'?a.skill_memory:{}; const old=mem[event.skill_id]||{stability_days:Number(cfg.forgetting.initial_stability_days)||1,last_reviewed_at:event.timestamp};
    const mult=event.correct?Number(cfg.forgetting.correct_multiplier):Number(cfg.forgetting.incorrect_multiplier);
    old.stability_days=clamp(Number(old.stability_days||1)*mult,Number(cfg.forgetting.minimum_stability_days)||0.3,Number(cfg.forgetting.maximum_stability_days)||60); old.last_reviewed_at=event.timestamp; mem[event.skill_id]=old; a.skill_memory=mem;
    const ec=a.error_counts||{conceptual:0,computational:0,application:0}; if(!event.correct){ const t=event.error_type||'application'; ec[t]=(ec[t]||0)+1; } a.error_counts=ec;
    const cal=Array.isArray(a.calibration)?a.calibration:[]; cal.push({prediction:Number(event.predicted_before??lr.predicted_success),outcome:event.correct?1:0,timestamp:event.timestamp}); a.calibration=cal.slice(-Math.max(1,Number(cfg.calibration&&cfg.calibration.window)||60));
    const knn=computeKNN(events,bkt.mastery), nb=computeNaiveBayes(events,bkt.mastery), fuzzy=computeFuzzy(events,bkt.mastery), acc=accuracy(events);
    const ensemble=weightedEnsemble({bkt:bkt.mastery,lr:lr.predicted_success,accuracy:acc,knn:knn.score,naive_bayes:nb.score,fuzzy:fuzzy.score});
    a.last_prediction={bkt:bkt.mastery,lr:lr.predicted_success,accuracy:acc,knn:knn.score,naive_bayes:nb.score,fuzzy:fuzzy.score,ensemble,theta:a.theta,timestamp:event.timestamp,skill_id:event.skill_id};
    a.last_explanations={knn,naive_bayes:nb,fuzzy};
    saveAnalyticsState(a); return {state:a,knn,naive_bayes:nb,fuzzy,accuracy:acc,ensemble};
  }
  function classifyError(payload){
    if(payload.correct) return 'none'; const type=String(payload.part_type||''); const branch=String(payload.branch_id||'');
    if(type==='mcq' || /verify|value_set|sample_space|mapping|graph|cdf/.test(branch)) return 'conceptual';
    if(type==='number' && Number(payload.attempts_count)>1) return 'computational'; return 'application';
  }
  function recordStudentEvent(payload){
    requireModels(); payload=payload||{}; const required=['question_id','branch_id','skill_id','variant_id','correct','attempts_count','used_help','showed_solution','time_spent_sec'];
    required.forEach(k=>{ if(payload[k]===undefined||payload[k]===null) throw new Error('حقل الحدث مفقود: '+k); });
    const session=ensureSession(); const before=getMastery(payload.skill_id); const predictedBefore=predictMastery(Object.assign({},payload,{bkt_mastery:before}));
    const bkt=updateBKT(payload.skill_id,!!payload.correct); const lr=predictMastery(Object.assign({},payload,{bkt_mastery:bkt.mastery}));
    const event={lesson_id:LESSON_ID,session_id:session.session_id,question_id:String(payload.question_id),branch_id:String(payload.branch_id),skill_id:String(payload.skill_id),variant_id:payload.variant_id,correct:!!payload.correct,attempts_count:Math.max(1,Number(payload.attempts_count)||1),used_help:!!payload.used_help,showed_solution:!!payload.showed_solution,time_spent_sec:Math.max(0,Number(payload.time_spent_sec)||0),difficulty:String(payload.difficulty||'medium'),part_type:String(payload.part_type||''),error_type:classifyError(payload),predicted_before:predictedBefore.predicted_success,bkt_mastery:bkt.mastery,lr_predicted_success:lr.predicted_success,timestamp:payload.timestamp||nowIso()};
    const events=getEvents(); events.push(event); saveEvents(events); const extended=updateExtended(event,bkt,lr);
    const result={ok:true,event,bkt,lr,extended,events_count:events.length}; emit('stat102:lesson61-analysis-updated',result); return result;
  }
  function getRetentionBySkill(){
    requireModels(); const a=getAnalyticsState(), now=Date.now(), out={}; models.bkt.skills.forEach(skill=>{ const m=a.skill_memory&&a.skill_memory[skill]; if(!m){ out[skill]=null; return; } const days=Math.max(0,(now-Date.parse(m.last_reviewed_at))/86400000); out[skill]=Math.exp(-days/Math.max(0.1,Number(m.stability_days)||1)); }); return out;
  }

  function getGradePrediction(completion){
    requireModels(); const a=getAnalyticsState(), events=getEvents(), last=a.last_prediction||{}; const cfg=models.extended.grade_prediction||{};
    const weights=cfg.weights||{ensemble:0.5,completion:0.25,trend:0.15,retention:0.1};
    const recentAll=recent(events,8), half=Math.max(1,Math.floor(recentAll.length/2));
    const first=recentAll.slice(0,half), second=recentAll.slice(half); const trend=second.length?accuracy(second)-accuracy(first):0;
    const ret=Object.values(getRetentionBySkill()).filter(v=>Number.isFinite(Number(v))); const retention=ret.length?ret.reduce((s,v)=>s+Number(v),0)/ret.length:meanMastery();
    const parts={ensemble:Number(last.ensemble)||meanMastery(),completion:clamp(Number(completion)||0,0,1),trend:clamp((trend+1)/2,0,1),retention:clamp(retention,0,1)};
    let score=0,total=0; Object.keys(weights).forEach(k=>{const w=Number(weights[k])||0;score+=w*Number(parts[k]||0);total+=w;}); score=clamp(total?score/total:0,0,1);
    const thresholds=Array.isArray(cfg.thresholds)?cfg.thresholds:[]; const band=thresholds.find(t=>score>=Number(t.minimum))||{label:'يحتاج مراجعة',range:'أقل من 60'};
    return {score,label:band.label,range:band.range,components:parts,weights:Object.assign({},weights),note:'توقع تدريبي مبني على الأداء الحالي، وليس درجة رسمية.'};
  }

  function getDashboard(){
    const ready=getModelSummary(); const events=getEvents(); if(!ready.ready) return {ready:false,error:ready.error,events};
    const mastery=getMasteryMap(), analytics=getAnalyticsState(), last=analytics.last_prediction, ret=getRetentionBySkill();
    const recentEvents=recent(events,8), acc=accuracy(events), recentAcc=accuracy(recentEvents), avg=avgAttempts(events);
    const brier=analytics.calibration&&analytics.calibration.length?analytics.calibration.reduce((s,e)=>s+Math.pow(Number(e.prediction)-Number(e.outcome),2),0)/analytics.calibration.length:null;
    return {ready:true,events,mastery,analytics,last,retention:ret,accuracy:acc,recent_accuracy:recentAcc,average_attempts:avg,brier_score:brier,models:ready};
  }
  function collectStudentEvent(payload){ const events=getEvents(); const e=Object.assign({lesson_id:LESSON_ID,timestamp:nowIso()},payload||{}); events.push(e); saveEvents(events); return {ok:true,count:events.length}; }
  function resetLessonData(opts){ opts=opts||{}; [KEYS.events,KEYS.mastery,KEYS.analytics].forEach(k=>{try{localStorage.removeItem(k);}catch(_e){}}); if(opts.newSession!==false)newSession(); emit('stat102:lesson61-analysis-reset',{}); }

  window.AdaptiveLearning={
    __lesson61Version:'2.1.0', LESSON_ID, KEYS,
    loadModelWeights,getModelSummary,getDashboard,getEvents,getMasteryMap,getAnalyticsState,getRetentionBySkill,getGradePrediction,
    updateBKT,predictMastery,recordStudentEvent,collectStudentEvent,newSession,ensureSession,resetLessonData,difficultyValue,computeKNN,computeNaiveBayes,computeFuzzy
  };
})();
