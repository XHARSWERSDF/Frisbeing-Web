(function () {
  'use strict';
  const api = String(window.FBServer?.apiBase || '').replace(/\/$/,'');
  const engine = window.PETournament, $ = id => document.getElementById(id);
  const localKey = 'frisbeing.pe-day-2026.seven.practice.v1';
  const practiceURL = new URL(location.href);
  let practice = practiceURL.searchParams.get('practice') === '1';
  let state = engine.empty(), editable = false, editing, view;
  let requestNumber = 0;
  function node(tag,text,cls) {
    const el=document.createElement(tag);
    if(text!==undefined) el.textContent=text;
    if(cls) el.className=cls;
    return el;
  }
  function button(text,fn,cls) {
    const el=node('button',text,cls);el.type='button';el.addEventListener('click',fn);return el;
  }
  function table(head,rows) {
    const tbl=node('table'),tr=tbl.createTHead().insertRow();
    head.forEach(col=>tr.append(node('th',col)));
    const body=tbl.createTBody();
    rows.forEach(row=>{const line=body.insertRow();row.forEach(col=>line.insertCell().textContent=col);});
    return tbl;
  }
  function openGame(game) {
    editing={id:game.id,version:state.version};
    $('editTitle').textContent=game.score?'Edit result':'Record result';
    $('editMeta').textContent=game.time+' PM · Field '+game.field;
    $('left').textContent=game.teams[0];$('right').textContent=game.teams[1];
    $('leftScore').value=game.score?.[0]??'';$('rightScore').value=game.score?.[1]??'';
    $('clear').hidden=!game.score;$('editError').textContent='';$('editor').showModal();
  }
  function fixture(game) {
    const row=node('div',undefined,'fixture'),sides=node('div',undefined,'teams');
    row.append(node('span','Field '+game.field,'field'),sides);
    game.teams.forEach((team,i)=>{
      const line=node('div',undefined,'side');
      line.append(node('span',team),node('b',game.score?.[i]??'–'));
      sides.append(line);
    });
    if(editable && game.teams.every(Boolean))row.append(button(game.score?'Edit':'Score',()=>openGame(game)));
    return row;
  }
  function ranking() {
    const card=node('div',undefined,'pool');
    const rate=(value,row)=>row.played?(value/row.played).toFixed(2):'–';
    card.append(table(['Squad','Played','Pts','PPG','GD/G'],view.rows.map((r,i)=>[
      (view.ranked?(i+1)+'. ':'')+r.team,r.played,r.points,rate(r.points,r),rate(r.diff,r)
    ])));
    for(const draw of view.draws){
      card.append(node('p','Lots required for '+draw.teams.join(', ')+'.'));
      if(editable)card.append(button('Draw lots',()=>submit({type:'lot',key:draw.key,version:state.version}),'draw'));
    }
    return card;
  }
  function render(){
    view=engine.evaluate(state);
    $('total').textContent=view.games.filter(g=>g.score).length+' / '+view.games.length;
    $('games').replaceChildren();
    let previous='',section;
    for(const g of view.games){
      if(previous!==g.time){
        previous=g.time;
        section=node('div',undefined,'round');
        section.append(node('h3',g.time+' PM'),node('small','Resting: '+g.bye));
        $('games').append(section);
      }
      section.append(fixture(g));
    }
    $('tables').replaceChildren(ranking());
    $('podium').hidden=!view.medals.length;
    if(view.medals.length){
      $('podium').replaceChildren(node('h2','Grade '+view.medals[0].grade+' wins the tournament'),
        table(['Medal','Grade','Squad places','Total'],view.medals.map(m=>[
          m.medal,'G'+m.grade,m.places.length===1?m.places[0]+' × 2':m.places.join(' + '),m.sum
        ])));
    }
  }
  function practiceState(){const s=localStorage.getItem(localKey);return s?JSON.parse(s):engine.empty();}
  async function network(method,action) {
    const headers={Accept:'application/json'};
    const token=window.FBAuth?.token();
    if(token)headers.Authorization='Bearer '+token;
    if(action)headers['Content-Type']='application/json';
    const response=await fetch(api+'/pe-tournament-seven',{method,headers,cache:'no-store',body:action?JSON.stringify(action):undefined});
    if(!response.ok){const msg=await response.json().catch(()=>({}));throw new Error(msg.error||'Scoreboard unavailable.');}
    return response.json();
  }
  async function refresh(){
    const id=++requestNumber;
    try{
      let latest;
      if(practice){latest={state:practiceState(),canEdit:true};}
      else if(api){latest=await network('GET');}
      else {latest={state:engine.empty(),canEdit:false};}
      if(id!==requestNumber)return;
      const changed=latest.state.version!==state.version || latest.canEdit!==editable;
      state=latest.state;editable=latest.canEdit;
      $('mode').textContent=practice?'Practice scorecard · saved on this device':!api?'Schedule preview · live server not connected':editable?'Live scorecard · scorekeeper access':'Live scorecard · spectator view';
      if(changed||!view)render();
    } catch(error){if(id===requestNumber){editable=false;$('mode').textContent='Could not refresh scores. Showing last available schedule.';render();}}
  }
  async function submit(action){
    $('save').disabled=true;$('clear').disabled=true;
    try{
      let result;
      if(practice){
        result=engine.change(practiceState(),action,n=>Math.floor(Math.random()*n));
        localStorage.setItem(localKey,JSON.stringify(result));
      }else{result=(await network('PUT',action)).state;}
      ++requestNumber;state=result;
      if($('editor').open)$('editor').close();
      $('feedback').textContent=action.type==='lot'?'Draw recorded.':action.score===null?'Score cleared.':'Score saved.';
      render();
    }catch(error){
      await refresh();
      if($('editor').open){
        $('editError').textContent=error.message+(editing.version!==state.version?' Close and reopen this fixture to review.':'');
      }else $('feedback').textContent=error.message;
    }finally{$('save').disabled=false;$('clear').disabled=false;}
  }
  $('cancel').onclick=()=>$('editor').close();
  $('form').onsubmit=e=>{e.preventDefault();submit({...editing,type:'score',score:[$('leftScore').valueAsNumber,$('rightScore').valueAsNumber]});};
  $('clear').onclick=()=>submit({...editing,type:'score',score:null});
  $('practice').hidden=false;
  $('practice').textContent=practice?'Exit practice':'Try scoring';
  $('practice').onclick=()=>{
    if(practice)practiceURL.searchParams.delete('practice');else practiceURL.searchParams.set('practice','1');
    location.assign(practiceURL.href);
  };
  addEventListener('storage',e=>{if(practice&&e.key===localKey)refresh();});
  render();refresh();
  if(api&&!practice)setInterval(()=>{if(!document.hidden)refresh();},10000);
})();
