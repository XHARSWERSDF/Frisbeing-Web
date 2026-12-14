const test=require('node:test');
const assert=require('node:assert/strict');
const E=require('../assets/pe-tournament');
function score(s,id,result){return E.change(s,{version:s.version,type:'score',id,score:result});}
test('18 distinct cross-grade fixtures fit six collision-free rounds',()=>{
  const games=E.evaluate(E.empty()).games;
  assert.equal(games.length,18);
  assert.equal(new Set(games.map(g=>g.teams.slice().sort().join('/'))).size,18);
  const opponents={};
  for(const game of games){
    const [a,b]=game.teams;
    assert.notEqual(a.split('.')[0],b.split('.')[0]);
    for(const team of game.teams)opponents[team]=(opponents[team]||0)+1;
  }
  for(const [team,count] of Object.entries(opponents))assert.equal(count,team==='G9'?6:5);
  for(let i=0;i<18;i+=3){
    const round=games.slice(i,i+3);
    const active=new Set(round.flatMap(g=>g.teams));
    assert.equal(active.size,6);assert(!active.has(round[0].bye));
  }
});
test('final places drive the four grade results, including the single squad',()=>{
  let s=E.empty();
  const order=['G10.1','G9','G12.2','G12.1','G10.2','G11.1','G11.2'];
  for(const game of E.evaluate(s).games){
    const [a,b]=game.teams.map(t=>order.indexOf(t));
    s=score(s,game.id,[10-a,10-b]);
  }
  const view=E.evaluate(s);
  assert(view.ranked);
  assert.equal(view.medals.length,4);
  const g9=view.medals.find(m=>m.grade===9);
  assert.equal(g9.sum,g9.places[0]*2);
  assert.deepEqual(view.medals.map(m=>m.sum),view.medals.map(m=>m.sum).sort((a,b)=>a-b));
  assert.equal(E.evaluate(score(s,'R1F1',null)).medals.length,0);
});
test('all draws have equal points per game despite the extra G9 match',()=>{
  let s=E.empty();
  for(const g of E.evaluate(s).games)s=score(s,g.id,[0,0]);
  const view=E.evaluate(s);
  assert.equal(view.draws[0].teams.length,7);
  assert.equal(view.medals.length,0);
  s=E.change(s,{type:'lot',version:s.version,key:view.draws[0].key},()=>0);
  assert.equal(E.evaluate(s).medals.length,4);
  assert.throws(()=>score(s,'R1F1',[-1,0]),/whole scores/);
});
