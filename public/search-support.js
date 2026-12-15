(function(root,build){
  if(typeof module==='object') module.exports=build();
  else root.SearchSupport=build();
})(typeof self==='undefined'?this:self,function(){
  // Read the latest dated assessment. Free text and mailbox checks never confer authority.
  function assessment(value,label,choices,now,maxDays) {
    const row=String(value||'').split(/\r?\n/).reverse().find(s=>s.startsWith(label+' · '));
    if(!row)return null;
    const [,date,choice,detail]=row.split(' · ');
    const age=(Date.parse(now)-Date.parse(date))/86400000;
    if(!/^\d{4}-\d\d-\d\d$/.test(date)||!(age>=0&&age<=maxDays)||!choices.includes(choice))return null;
    return {date,choice,detail};
  }
  const routes=['Referral','Confirmed manager','Likely manager','Recruiter','Posting contact','No verified route'];
  function contact(j,today) {
    const a=assessment(j.contactResearch,'Contact path',routes,today,14);
    if(!a)return {choice:j.contactResearch?.trim()||j.contactReferral?.trim()?'Review contact notes':'Research needed',named:false};
    return {...a,named:a.choice!==routes.at(-1)};
  }
  const actions=['Apply now','Network first','Verify first','Pass'];
  function priority(j,today) {
    if(j.stage!=='Saved')return {choice:'',detail:''};
    const p=assessment(j.decisionBrief,'Priority',actions,today,7);
    const caution=()=>({choice:'Verify first',detail:'Refresh the employer posting and any open requirements.'});
    if(!p)return j.recommendation==='Low priority'?{choice:'Pass'}:caution();
    if(p.choice==='Apply now'||p.choice==='Network first'){
      const age=(Date.parse(today)-Date.parse(String(j.lastVerifiedAt||'').slice(0,10)))/86400000;
      if(!(age>=0&&age<=7)||j.fitBasis!=='JD'||!j.fit||!p.detail||j.recommendation!=='Worth a look'||
          (j.closeDate&&j.closeDate.slice(0,10)<today)||
          (p.choice==='Network first'&&!contact(j,today).named))return caution();
    }
    return p;
  }
  function order(j,today){
    const action=priority(j,today).choice;
    if(!action)return 0;
    return {'Apply now':3,'Network first':2,'Verify first':1,'Pass':-1}[action];
  }
  return {contact,priority,order};
});
