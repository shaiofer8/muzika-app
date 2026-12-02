'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const G = require('../gameModes.js');
let total=0, failed=0;
function test(name, fn) { total++; try { fn(); console.log('ok '+total+' '+name); } catch (e) { failed++; console.error('FAIL '+total+' '+name+'\n'+e.stack); } }
const verified={eligible:true,title:'fixture title',artist:'fixture artist',year:1999,yearVerified:true};
function game(config={}) {
  let s=G.create(config), id=0, time=0;
  return {get s(){return s;}, get v(){return G.view(s);}, get time(){return time;},
    send(type, extra={}, dt=0) {time+=dt; const r=G.dispatch(s,{type,id:++id,at:time,match:s.match,token:s.round?.token,...extra}); s=r.state;return r;},
    yes(type,extra={},dt=0){const r=this.send(type,extra,dt);assert.equal(r.accepted,true,type+':'+r.reason);return r;},
    no(type,reason,extra={},dt=0){const old=s;const r=this.send(type,extra,dt);assert.equal(r.accepted,false);assert.equal(r.reason,reason);assert.equal(s,old);return r;},
    round(meta=verified){if(s.phase==='ready') this.yes('START');this.yes('START_ROUND',{meta});return this.yes('PLAYING');},
    close(){this.yes('END_ROUND');},
  };
}
// configuration and public contract
for(const [field,val] of [['mode','unknown'],['teams',0],['teams',13],['teams',2.2],['teams','2'],['target',-1],['target',10000],['seed',0],['seed',4294967296],['seed',false],['mode',null]])test('reject invalid '+field+' '+val,()=>assert.throws(()=>G.create({[field]:val})));
for(const teams of [1,2,3,6,12])test('classic '+teams+' teams and old-style multiple points',()=>{let g=game({teams});g.round();for(let i=0;i<teams;i++)g.yes('AWARD',{team:i});g.yes('AWARD',{team:0});assert.equal(g.v.scores[0],2);assert.equal(g.v.scores.length,teams);g.close();});
for(const mode of ['artist','year','decade','timed','tournament'])test(mode+' requires two teams',()=>assert.throws(()=>G.create({mode,teams:1})));
for(const n of [0,20,45,91,'60'])test('reject timer '+n,()=>assert.throws(()=>G.create({mode:'timed',seconds:n})));
for(const k of [{roundsPerStage:0},{stages:1},{stages:6},{roundsPerStage:21},{target:5}])test('reject invalid tournament '+JSON.stringify(k),()=>assert.throws(()=>G.create({mode:'tournament',...k})));
test('browser UMD export without DOM, storage, network',()=>{let ctx={window:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../gameModes.js'),'utf8'),ctx);assert.equal(ctx.window.MuzikaGameModes.VERSION,1);assert.equal(ctx.window.MuzikaGameModes.create().phase,'ready')});
test('frozen state, config, scores and non-mutable view',()=>{const s=G.create();assert(Object.isFrozen(s)&&Object.isFrozen(s.config)&&Object.isFrozen(s.scores));const v=G.view(s);v.scores[0]=100;assert.equal(s.scores[0],0)});
test('configuration excludes unexpected private fields',()=>{const s=G.create({names:['private'],song:'song',userId:'private'});assert(!JSON.stringify(s).includes('private'));assert(!JSON.stringify(s).includes('song"'))});
test('state transition pure and deterministic',()=>{const s=G.create();const e={type:'START',at:10,id:1,match:1};assert.deepEqual(G.dispatch(s,e),G.dispatch(s,e));assert.equal(s.phase,'ready')});
// flow and event ordering
for(const [type,opts,reason] of [['START_ROUND',{meta:verified},'invalid_phase'],['AWARD',{team:0},'stale_round'],['END',{},'invalid_phase'],['TICK',{},'invalid_phase'],['REMATCH',{},'invalid_phase'],['FAKE',{},'invalid_event']])test('ready rejects '+type,()=>game().no(type,reason,opts));
test('start once',()=>{const g=game();g.yes('START');g.no('START','invalid_phase')});
test('stale match rejected',()=>{const g=game();g.no('START','stale_match',{match:2})});
test('negative clock rejected',()=>{const g=game();g.no('START','invalid_event',{at:-1})});
test('clock rollback rejected',()=>{const g=game();g.yes('START',{},20);g.no('START_ROUND','stale_clock',{at:19,meta:verified})});
test('same event ID no repeated point',()=>{const g=game();g.round();g.yes('AWARD',{team:0});g.no('AWARD','duplicate_or_stale_event',{team:0,id:g.s.lastEventId});assert.equal(g.v.scores[0],1)});
test('old provider token ignored',()=>{const g=game();g.round();const old=g.v.roundToken;g.close();g.yes('START_ROUND',{meta:verified});g.no('PLAYING','stale_round',{token:old});assert.equal(g.v.played,1)});
test('buffering before play cannot score or complete',()=>{const g=game();g.yes('START');g.yes('START_ROUND',{meta:verified});g.no('AWARD','not_adjudicable',{team:0});g.no('END_ROUND','not_played');g.yes('SKIP');assert.equal(g.v.skipped,1);assert.equal(g.v.played,0)});
test('duplicate PLAYING does not create second start',()=>{const g=game();g.round();g.no('PLAYING','duplicate_playback');g.yes('BUFFERING');g.yes('PLAYING');assert.equal(g.v.played,1)});
test('stale and malformed IDs disallowed',()=>{const g=game();g.no('START','invalid_event',{id:'1'});g.no('START','invalid_event',{id:0});g.no('START','invalid_event',{id:Infinity})});
for(const meta of [null,{},[],{...verified,title:''},{...verified,artist:null},{...verified,eligible:false}])test('reject missing eligible track '+JSON.stringify(meta),()=>{const g=game();g.yes('START');g.no('START_ROUND','metadata_unavailable',{meta});assert.equal(g.v.opened,0)});
for(const mode of ['artist','year','decade'])test(mode+' round exposes correct kind without storing title',()=>{const g=game({mode});g.round();assert.equal(g.v.currentKind,mode);assert(!JSON.stringify(g.s).includes(verified.title));g.yes('AWARD',{team:0});g.no('AWARD','already_awarded',{team:1})});
for(const mode of ['year','decade'])for(const meta of [{...verified,year:undefined},{...verified,year:1800},{...verified,yearVerified:false},{...verified,year:'1999'}])test(mode+' unknown year is not silently widened',()=>{const g=game({mode});g.yes('START');g.no('START_ROUND','metadata_unavailable',{meta});assert.equal(g.v.opened,0)});
for(const bad of [-1,2,1.3,'0',null])test('invalid team '+bad,()=>{let g=game();g.round();g.no('AWARD','invalid_team',{team:bad})});
test('undo only last award and duplicate undo rejected',()=>{const g=game();g.round();g.yes('AWARD',{team:0});g.yes('AWARD',{team:1});g.yes('UNDO');assert.deepEqual(g.v.scores,[1,0]);g.no('UNDO','nothing_to_undo')});
test('undo alternate mode permits replacement',()=>{const g=game({mode:'artist'});g.round();g.yes('AWARD',{team:0});g.yes('UNDO');g.yes('AWARD',{team:1});assert.deepEqual(g.v.scores,[0,1])});
test('cannot skip awarded round',()=>{const g=game();g.round();g.yes('AWARD',{team:0});g.no('SKIP','already_awarded');g.close()});
test('undo from previous round refused',()=>{const g=game();g.round();g.yes('AWARD',{team:0});g.close();g.round();g.no('UNDO','nothing_to_undo')});
test('target has single completion effect; can correct last score',()=>{const g=game({target:1});g.round();const r=g.yes('AWARD',{team:1});assert.equal(r.effects.filter(x=>x.type==='MATCH_COMPLETE').length,1);assert.deepEqual(g.v.winners,[1]);g.yes('UNDO');assert.equal(g.v.phase,'round');const r2=g.yes('AWARD',{team:0});assert(!r2.effects.some(x=>x.type==='MATCH_COMPLETE'));assert.deepEqual(g.v.winners,[0])});
test('rematch new match identity / clean scores / old callbacks ignored',()=>{const g=game({target:1});g.round();const token=g.v.roundToken;g.yes('AWARD',{team:0});g.yes('REMATCH');assert.deepEqual(g.v.scores,[0,0]);g.no('START','stale_match',{match:1});g.round();g.no('PLAYING','stale_round',{token});assert.equal(g.v.match,2)});
test('host ends with explicit tie',()=>{const g=game();g.round();g.yes('AWARD',{team:0});g.yes('AWARD',{team:1});g.yes('END');assert.deepEqual(g.v.winners,[0,1])});
test('no false winner at zero',()=>{const g=game();g.yes('START');g.yes('END');assert.deepEqual(g.v.winners,[])});
// timing and backgrounding
for(const seconds of [30,60,90])test('timer '+seconds+' active playback only',()=>{const g=game({mode:'timed',seconds});g.yes('START');g.yes('START_ROUND',{meta:verified},5000);g.yes('PLAYING',{},3000);assert.equal(g.v.remainingMs,seconds*1000);g.yes('TICK',{},2000);assert.equal(g.v.remainingMs,seconds*1000-2000);g.yes('BUFFERING',{},1000);g.yes('TICK',{},10000);assert.equal(g.v.remainingMs,seconds*1000-3000);g.yes('PLAYING',{},1000);g.yes('HIDE',{},1000);g.yes('TICK',{},10000);assert.equal(g.v.remainingMs,seconds*1000-4000);g.yes('SHOW');g.yes('PAUSE',{},1000);g.yes('TICK',{},10000);assert.equal(g.v.remainingMs,seconds*1000-5000);g.yes('RESUME');g.yes('TICK',{},seconds*1000-5000);assert.equal(g.v.phase,'finished');assert.equal(g.v.finishReason,'timer_expired')});
test('timer expires exactly at deadline before a point',()=>{const g=game({mode:'timed',seconds:30});g.round();let r=g.yes('AWARD',{team:0},30000);assert.deepEqual(g.v.scores,[0,0]);assert.equal(g.v.finishReason,'timer_expired');assert(!r.effects.some(x=>x.type==='POINT_AWARDED'))});
test('time across rounds ignores host setup gaps',()=>{const g=game({mode:'timed',seconds:30});g.round();g.yes('END_ROUND',{},5000);g.yes('START_ROUND',{meta:verified},15000);g.yes('PLAYING',{},5000);g.yes('TICK',{},1000);assert.equal(g.v.remainingMs,24000)});
test('overlapping pause and hidden do not resume timer early',()=>{const g=game({mode:'timed',seconds:30});g.round();g.yes('PAUSE',{},1000);g.yes('HIDE',{},3000);g.yes('RESUME',{},5000);g.yes('TICK',{},5000);assert.equal(g.v.remainingMs,29000);g.yes('SHOW');g.yes('TICK',{},1000);assert.equal(g.v.remainingMs,28000)});
test('no award while hidden or manually paused',()=>{const g=game();g.round();g.yes('HIDE');g.no('AWARD','not_adjudicable',{team:0});g.yes('SHOW');g.yes('PAUSE');g.no('AWARD','not_adjudicable',{team:0});g.yes('RESUME');g.yes('AWARD',{team:0})});
// tournament and bounded adversarial sequences
for(const teams of [2,3,6,12])test('tournament stages '+teams+' groups',()=>{const g=game({mode:'tournament',teams,roundsPerStage:2,stages:3});for(let i=0;i<6;i++){g.round();assert.equal(g.v.stage,Math.floor(i/2)+1);g.yes('AWARD',{team:i%teams});g.close()}assert.equal(g.v.phase,'finished');assert.equal(g.v.completedRounds,6);assert.equal(g.v.scores.reduce((a,b)=>a+b),6)});
test('tournament seed is deterministic and covers all question kinds',()=>{function kinds(seed){const g=game({mode:'tournament',seed,roundsPerStage:4,stages:2});let r=[];for(let i=0;i<8;i++){g.round();r.push(g.v.currentKind);g.close()}return r}assert.deepEqual(kinds(123),kinds(123));assert.equal(new Set(kinds(123)).size,4)});
test('tie requires explicit extra round; no hidden random winner',()=>{const g=game({mode:'tournament',roundsPerStage:1,stages:2});for(let t of [0,1]){g.round();g.yes('AWARD',{team:t});g.close()}assert.deepEqual(g.v.winners,[0,1]);g.yes('TIEBREAK');g.round();g.yes('AWARD',{team:1});g.close();assert.deepEqual(g.v.winners,[1]);g.no('TIEBREAK','not_tied')});
test('tiebreak restricts awards to tied leaders',()=>{const g=game({mode:'tournament',teams:3,roundsPerStage:1,stages:2});for(let t of [0,1]){g.round();g.yes('AWARD',{team:t});g.close()}g.yes('TIEBREAK');assert.deepEqual(g.v.tiebreakTeams,[0,1]);g.round();g.no('AWARD','not_tiebreak_team',{team:2});g.yes('AWARD',{team:1});g.close();assert.deepEqual(g.v.winners,[1])});
test('tiebreak with no valid result preserves tie, bounded',()=>{const g=game({mode:'tournament',roundsPerStage:1,stages:2});for(let t of [0,1]){g.round();g.yes('AWARD',{team:t});g.close()}g.yes('TIEBREAK');g.round();g.close();assert.deepEqual(g.v.winners,[0,1]);g.no('TIEBREAK','not_tied')});
test('early tournament end is not a tiebreak qualification',()=>{const g=game({mode:'tournament'});g.round();g.yes('END');g.no('TIEBREAK','not_tied')});
test('round cap bounded and intentional',()=>{const g=game();for(let i=0;i<G.MAX_ROUNDS;i++){g.round();g.close()}assert.equal(g.v.phase,'finished');assert.equal(g.v.finishReason,'round_limit')});
test('1000 deterministic sessions with mixed valid and malformed callbacks',()=>{let attempts=0;for(let i=1;i<=1000;i++){const mode=G.MODES[i%G.MODES.length], teams=mode==='classic'?1+i%12:2+i%11;const g=game({mode,teams,seed:i,roundsPerStage:2,stages:2,seconds:30});for(let j=0;j<4&&g.v.phase!=='finished';j++){g.round();g.no('PLAYING','stale_round',{token:'old'});g.yes('BUFFERING',{},12);g.yes('PLAYING',{},17);g.yes('AWARD',{team:(i+j)%teams},25);if(j%2===0){g.yes('UNDO');g.yes('AWARD',{team:(i+j)%teams})}g.close();attempts++;assert.equal(g.v.played,j+1);assert.equal(g.v.completedRounds,j+1);assert.equal(g.v.scores.reduce((a,b)=>a+b),j+1);assert(g.v.scores.every(x=>Number.isSafeInteger(x)&&x>=0));assert(g.v.remainingMs>=0)}if(g.v.phase!=='finished')g.yes('END');assert(g.v.winners.every(x=>x<teams))}assert.equal(attempts,4000);console.log('SIMULATION: 1,000 sessions, 4,000 completed rounds')});
console.log(`MZ-206: ${total-failed}/${total} passed; ${failed} failed`);if(failed)process.exitCode=1;
