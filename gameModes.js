/* Optional music-party rules. Pure, dependency-free; audio and host UI remain adapters.
 * create(config) -> State; dispatch(state, event) -> {state, accepted, reason, effects}.
 * Event id is a router-assigned safe integer, strictly increasing across the local session; round token
 * is returned by ROUND_STARTED. Only the host adjudicates answers. Timestamps are monotonic
 * milliseconds from the same clock, not wall-clock seconds. No player/song names are retained.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MuzikaGameModes = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const VERSION = 1, MAX_SCORE = 9999, MAX_ROUNDS = 1000;
  const MODES = Object.freeze(['classic', 'artist', 'year', 'decade', 'timed', 'tournament']);
  const KINDS = Object.freeze(['song', 'artist', 'year', 'decade']);
  const ROUND_EVENTS = new Set(['PLAYING', 'BUFFERING', 'AWARD', 'SKIP', 'END_ROUND']);
  const EVENTS = new Set(['START', 'START_ROUND', 'PLAYING', 'BUFFERING', 'PAUSE', 'RESUME', 'HIDE', 'SHOW', 'AWARD', 'UNDO', 'SKIP', 'END_ROUND', 'TICK', 'END', 'TIEBREAK', 'FINALIZE', 'REMATCH']);
  const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
  const safeText = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 512;
  const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  function freeze(s) {
    Object.freeze(s.config); Object.freeze(s.scores); Object.freeze(s.tiebreakTeams);
    if (s.round) Object.freeze(s.round);
    if (s.undo) Object.freeze(s.undo);
    return Object.freeze(s);
  }
  function normalize(raw = {}) {
    if (!isObject(raw)) throw new TypeError('invalid_config');
    const mode = raw.mode === undefined ? 'classic' : raw.mode;
    if (!MODES.includes(mode)) throw new RangeError('invalid_mode');
    const teams = raw.teams === undefined ? 2 : raw.teams;
    if (!int(teams, mode === 'classic' ? 1 : 2, 12)) throw new RangeError('invalid_teams');
    const target = raw.target === undefined ? 0 : raw.target;
    if (!int(target, 0, MAX_SCORE) || (target && (mode === 'timed' || mode === 'tournament'))) throw new RangeError('invalid_target');
    const seconds = raw.seconds === undefined ? 60 : raw.seconds;
    if (mode === 'timed' && ![30,60,90].includes(seconds)) throw new RangeError('invalid_timer');
    const roundsPerStage = raw.roundsPerStage === undefined ? 5 : raw.roundsPerStage;
    const stages = raw.stages === undefined ? 3 : raw.stages;
    if (mode === 'tournament' && (!int(roundsPerStage,1,20) || !int(stages,2,5))) throw new RangeError('invalid_tournament');
    const seed = raw.seed === undefined ? 1 : raw.seed;
    if (!int(seed,1,0xffffffff)) throw new RangeError('invalid_seed');
    return {mode, teams, target, seconds: mode === 'timed' ? seconds : 0,
      roundsPerStage: mode === 'tournament' ? roundsPerStage : 0, stages: mode === 'tournament' ? stages : 0, seed};
  }
  function initial(config, match = 1, at = 0, eventId = 0) {
    return freeze({version: VERSION, config, match, phase: 'ready', scores: Array(config.teams).fill(0),
      round: null, opened: 0, played: 0, completedRounds: 0, skipped: 0, stage: 1,
      tiebreak: false, tiebreakTeams: [], paused: false, hidden: false, remainingMs: config.seconds * 1000,
      lastAt: at, lastEventId: eventId, undo: null, finishReason: null, completionReported: false});
  }
  function create(config) { return initial(normalize(config)); }
  function kindAt(s) {
    switch (s.config.mode) {
      case 'artist': return 'artist'; case 'year': return 'year'; case 'decade': return 'decade';
      case 'tournament': {
        // deterministic balanced rotation; seed chooses initial offset, not another song order.
        const x = Math.imul(s.config.seed ^ (s.config.seed >>> 16), 0x45d9f3b) >>> 0;
        return KINDS[(x % KINDS.length + s.opened) % KINDS.length];
      }
      default: return 'song';
    }
  }
  function available(meta, kind) {
    if (!isObject(meta) || meta.eligible !== true || !safeText(meta.title) || !safeText(meta.artist)) return false;
    // Unknown or unverified vintage never becomes a question. Exact answer is adjudicated by host.
    return (kind !== 'year' && kind !== 'decade') || (meta.yearVerified === true && int(meta.year, 1900, 2100));
  }
  function winners(s) {
    const hi = Math.max(...s.scores);
    return hi > 0 ? s.scores.flatMap((points, index) => points === hi ? [index] : []) : [];
  }
  function countdownOn(s) {
    return s.phase === 'round' && s.config.mode === 'timed' && s.round && s.round.playback === 'playing' && !s.hidden && !s.paused;
  }
  function fail(s, reason) { return {state: s, accepted: false, reason, effects: []}; }
  function finish(s, reason, effects) {
    s.phase = 'finished'; s.finishReason = reason;
    // Effect contract: MATCH_COMPLETE{final:false} is provisional (a tied tournament may still go to TIEBREAK; it
    // never marks completionReported). MATCH_COMPLETE{final:true} is the single authoritative completion; an UNDO out
    // of a finished target match emits MATCH_REOPENED and clears the flag so the corrected finish reports once more.
    const tied = s.config.mode === 'tournament' && reason === 'tournament_complete' && !s.tiebreak && s.opened < MAX_ROUNDS && winners(s).length >= 2;
    if (tied) effects.push({type:'MATCH_COMPLETE', reason, final:false});
    else if (!s.completionReported) { s.completionReported = true; effects.push({type:'MATCH_COMPLETE', reason, final:true}); }
  }
  function endRound(s, skip, effects) {
    const r = s.round;
    if (skip) s.skipped++;
    else s.completedRounds++;
    s.round = null; s.phase = 'between'; s.undo = null;
    effects.push({type: skip ? 'ROUND_SKIPPED' : 'ROUND_COMPLETED', token:r.token});
    if (s.opened >= MAX_ROUNDS) finish(s,'round_limit',effects);
    else if (s.config.mode === 'tournament') {
      const limit = s.config.roundsPerStage * s.config.stages;
      if (s.tiebreak || s.opened >= limit) finish(s,'tournament_complete',effects);
      else s.stage = Math.floor(s.opened / s.config.roundsPerStage) + 1;
    }
  }
  function dispatch(s, e) {
    if (!isObject(s) || s.version !== VERSION || !Object.isFrozen(s) || !isObject(s.config) || !Array.isArray(s.scores)) throw new TypeError('use_create_state');
    if (!isObject(e) || !EVENTS.has(e.type) || !int(e.id,1,Number.MAX_SAFE_INTEGER) || !int(e.at,0,Number.MAX_SAFE_INTEGER)) return fail(s,'invalid_event');
    if (e.match !== s.match) return fail(s,'stale_match');
    if (e.id <= s.lastEventId) return fail(s,'duplicate_or_stale_event');
    if (e.at < s.lastAt) return fail(s,'stale_clock');
    if (ROUND_EVENTS.has(e.type) && (!s.round || e.token !== s.round.token || s.phase !== 'round')) return fail(s,'stale_round');
    const effects = [], n = {...s, scores: s.scores.slice(), round:s.round && {...s.round}, undo:s.undo && {...s.undo}};
    function reject(reason) { return fail(s,reason); }
    function accept() { n.lastAt = e.at; n.lastEventId = e.id; return {state:freeze(n), accepted:true, reason:null,effects}; }
    // Only elapsed playable, visible time counts. At exact deadline a point cannot be awarded.
    if (countdownOn(s)) {
      n.remainingMs = Math.max(0, s.remainingMs - (e.at - s.lastAt));
      if (n.remainingMs === 0) { finish(n,'timer_expired',effects); return accept(); }
    }
    switch (e.type) {
      case 'START':
        if (s.phase !== 'ready') return reject('invalid_phase');
        n.phase='between'; effects.push({type:'MATCH_STARTED'}); return accept();
      case 'START_ROUND': { // adapter supplies eligible metadata, never actual audio
        if (s.phase !== 'between' || s.hidden || s.paused) return reject('invalid_phase');
        if (s.opened >= MAX_ROUNDS) return reject('round_limit');
        const kind = kindAt(s);
        if (!available(e.meta,kind)) return reject('metadata_unavailable');
        n.opened++; n.phase='round'; n.undo=null;
        n.round={token:s.match+':'+n.opened, kind, playback:'buffering', played:false, awarded:false};
        effects.push({type:'ROUND_STARTED',token:n.round.token,kind,stage:n.stage}); return accept();
      }
      case 'PLAYING':
        if (s.round.playback === 'playing') return reject('duplicate_playback');
        n.round.playback='playing';
        if (!s.round.played) { n.round.played=true; n.played++; effects.push({type:'VALID_PLAYBACK',token:n.round.token}); }
        return accept();
      case 'BUFFERING':
        if (s.round.playback === 'buffering') return reject('duplicate_playback');
        n.round.playback='buffering'; return accept();
      case 'PAUSE': case 'RESUME': case 'HIDE': case 'SHOW': {
        if (s.phase === 'finished') return reject('invalid_phase');
        const field=(e.type==='PAUSE'||e.type==='RESUME')?'paused':'hidden';
        const value=e.type==='PAUSE'||e.type==='HIDE';
        if (s[field]===value) return reject('duplicate_state');
        n[field]=value; return accept();
      }
      case 'AWARD': {
        if (!s.round.played || s.hidden || s.paused) return reject('not_adjudicable');
        if (!int(e.team,0,s.config.teams-1)) return reject('invalid_team');
        if (s.tiebreak && !s.tiebreakTeams.includes(e.team)) return reject('not_tiebreak_team');
        if (s.config.mode!=='classic' && s.round.awarded) return reject('already_awarded');
        if (s.scores[e.team] >= MAX_SCORE) return reject('score_limit');
        n.scores[e.team]++; n.round.awarded=true;
        n.undo={token:s.round.token, team:e.team, prior:s.scores[e.team], priorAwarded:s.round.awarded};
        effects.push({type:'POINT_AWARDED',team:e.team,token:s.round.token});
        if (s.config.target && n.scores[e.team]>=s.config.target) finish(n,'target',effects);
        return accept();
      }
      case 'UNDO':
        if (!s.undo || !s.round || s.undo.token!==s.round.token || e.token!==s.round.token || (s.phase!=='round' && !(s.phase==='finished' && s.finishReason==='target'))) return reject('nothing_to_undo');
        n.scores[s.undo.team]=s.undo.prior; n.round.awarded=s.undo.priorAwarded; n.undo=null;
        if (s.phase==='finished') { n.phase='round'; n.finishReason=null; if (s.completionReported) { n.completionReported=false; effects.push({type:'MATCH_REOPENED'}); } }
        effects.push({type:'POINT_UNDONE',team:s.undo.team,token:s.round.token}); return accept();
      case 'SKIP':
        // An awarded round must be completed rather than silently discarding an earned point.
        if (s.round.awarded) return reject('already_awarded');
        endRound(n,true,effects); return accept();
      case 'END_ROUND':
        if (!s.round.played) return reject('not_played');
        endRound(n,false,effects); return accept();
      case 'TICK':
        if (s.phase!=='round') return reject('invalid_phase');
        return accept();
      case 'END':
        if (s.phase==='ready'||s.phase==='finished') return reject('invalid_phase');
        finish(n,'host_ended',effects); return accept();
      case 'FINALIZE': // host accepts the current result (e.g. a tie without tiebreak)
        if (s.phase!=='finished') return reject('invalid_phase');
        if (s.completionReported) return reject('already_final');
        n.completionReported=true; effects.push({type:'MATCH_COMPLETE', reason:s.finishReason, final:true}); return accept();
      case 'TIEBREAK':
        if (s.phase!=='finished'||s.config.mode!=='tournament'||s.finishReason!=='tournament_complete'||winners(s).length<2||s.tiebreak||s.opened>=MAX_ROUNDS) return reject('not_tied');
        if (s.completionReported) return reject('already_final');
        n.tiebreak=true; n.tiebreakTeams=winners(s); n.phase='between'; n.finishReason=null; n.round=null; n.undo=null; n.paused=false; n.hidden=false;
        effects.push({type:'TIEBREAK_STARTED'}); return accept();
      case 'REMATCH':
        if (s.phase!=='finished'||s.match>=Number.MAX_SAFE_INTEGER) return reject('invalid_phase');
        if (!s.completionReported) effects.push({type:'MATCH_COMPLETE', reason:s.finishReason, final:true});
        effects.push({type:'REMATCH_READY'});
        return {state:initial(s.config,s.match+1,e.at,e.id),accepted:true,reason:null,effects};
      default: return reject('invalid_event');
    }
  }
  function view(s) {
    return {version:s.version,match:s.match,mode:s.config.mode,phase:s.phase,scores:s.scores.slice(),
      roundToken:s.round?s.round.token:null,currentKind:s.round?s.round.kind:null,nextKind:kindAt(s),stage:s.stage,totalStages:s.config.stages,tiebreakTeams:s.tiebreakTeams.slice(),
      opened:s.opened,played:s.played,completedRounds:s.completedRounds,skipped:s.skipped,
      remainingMs:s.remainingMs,canUndo:!!s.undo,paused:s.paused,hidden:s.hidden,
      winners:s.phase==='finished'?winners(s):[],finishReason:s.finishReason};
  }
  return Object.freeze({VERSION,MODES,KINDS,MAX_ROUNDS,create,dispatch,view,available});
}));
