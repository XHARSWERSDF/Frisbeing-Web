/* PE Day inter-grade round robin. Used by both the browser and the score API. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PETournament = factory();
})(globalThis, function () {
  'use strict';
  const teams = ['G9','G10.1','G10.2','G11.1','G11.2','G12.1','G12.2'];
  // Each entry is a field. Team indices refer to the seven registered squads above.
  const rounds = [
    ['3:30–3:50', [[0,2],[3,5],[4,6]]],
    ['3:55–4:15', [[1,5],[0,4],[2,6]]],
    ['4:20–4:40', [[1,3],[2,4],[0,6]]],
    ['4:45–5:05', [[0,1],[3,6],[4,5]]],
    ['5:10–5:30', [[1,6],[0,3],[2,5]]],
    ['5:35–5:55', [[1,4],[2,3],[0,5]]]
  ];
  const fixtures = rounds.flatMap(([time,pairs],round) => {
    const active = pairs.flat();
    const bye = teams.find((team,index)=>!active.includes(index));
    return pairs.map(([a,b],field)=>({id:'R'+(round+1)+'F'+(field+1), time, field:field+1, bye, teams:[teams[a],teams[b]]}));
  });
  const empty = () => ({version:0, scores:{}, lots:{}});
  function compare(a,b) {
    if (!a.played || !b.played) return Number(!!b.played)-Number(!!a.played);
    // Compare the exact fractions. Rounding is for the display only.
    return b.points*a.played-a.points*b.played || b.diff*a.played-a.diff*b.played;
  }
  function medalsFor(rows) {
    return [9,10,11,12].map(grade=>{
      const places=rows.flatMap((row,i)=>row.team.split('.')[0]==='G'+grade?[i+1]:[]);
      const sum=places.length===1 ? places[0]*2 : places[0]+places[1];
      return {grade,places,sum};
    }).sort((a,b)=>a.sum-b.sum || Math.min(...a.places)-Math.min(...b.places))
      .map((grade,i)=>({...grade,medal:['Gold','Silver','Bronze','4th'][i]}));
  }
  function evaluate(state) {
    const games=fixtures.map(f=>({...f,score:state.scores[f.id]}));
    const rows=teams.map(team=>({team,played:0,points:0,diff:0}));
    for(const g of games.filter(g=>g.score)){
      g.teams.forEach((team,side)=>{
        const row=rows.find(r=>r.team===team), diff=g.score[side]-g.score[1-side];
        row.played++;
        row.points+=diff>0?3:diff===0?1:0;
        row.diff+=diff;
      });
    }
    rows.sort(compare);
    const draws=[],complete=games.every(g=>g.score);
    if(complete){
      for(let start=0;start<rows.length;){
        let end=start+1;
        while(end<rows.length && compare(rows[start],rows[end])===0)end++;
        const tied=rows.slice(start,end);
        if(tied.length>1){
          let order;
          if(tied.length===2){
            const match=games.find(g=>tied.every(r=>g.teams.includes(r.team)));
            if(match && match.score[0]!==match.score[1])order=match.score[0]>match.score[1]?match.teams:match.teams.slice().reverse();
          }
          if(!order){
            const names=tied.map(r=>r.team).sort(), key=names.join('/');
            order=state.lots[key];
            if(!order)draws.push({key,teams:names});
          }
          if(order)rows.splice(start,end-start,...order.map(team=>tied.find(r=>r.team===team)));
        }
        start=end;
      }
    }
    const ranked=complete && !draws.length;
    return {games,rows,draws,ranked,medals:ranked?medalsFor(rows):[]};
  }
  function change(state,action,randomIndex) {
    if(!action || action.version!==state.version)throw new Error('Scores have changed. Refresh and try again.');
    const next={version:state.version+1,scores:{...state.scores},lots:{...state.lots}};
    if(action.type==='lot'){
      const draw=evaluate(state).draws.find(d=>d.key===action.key);
      if(!draw)throw new Error('No draw is pending for these teams.');
      const order=draw.teams.slice();
      for(let i=order.length-1;i>0;i--){const j=randomIndex(i+1);[order[i],order[j]]=[order[j],order[i]];}
      next.lots[draw.key]=order;
    }else{
      if(action.type!=='score' || !fixtures.some(g=>g.id===action.id))throw new Error('Unknown fixture.');
      const score=action.score;
      if(score===null)delete next.scores[action.id];
      else if(Array.isArray(score) && score.length===2 && score.every(n=>Number.isInteger(n)&&n>=0&&n<=999))next.scores[action.id]=score;
      else throw new Error('Enter two whole scores from 0 to 999.');
    }
    return next;
  }
  return {empty,evaluate,change};
});
