/* Isolated host adapter around gameModes.js (reducer reused, no game logic here).
 * create({config, now, dedupeMs}) -> adapter. No DOM, storage, network, audio or provider wiring.
 * Every call returns {accepted, reason, view, effects, host:{score, analytics}}:
 *   effects   - raw reducer effects (MATCH_COMPLETE{final}, MATCH_REOPENED, ...), copied.
 *   host.score     - {scores:[...]} when the old score integration must be overwritten, else null.
 *   host.analytics - [{name, params}] with privacy-safe params only (no titles/artists/names/tokens).
 */
(function (root, factory) {
  'use strict';
  var core = typeof module === 'object' && module.exports ? require('./gameModes.js') : root.MuzikaGameModes;
  var api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MuzikaGameModesAdapter = api;
}(typeof window !== 'undefined' ? window : globalThis, function (G) {
  'use strict';
  const HOST_ACTIONS = {award: 'AWARD', undo: 'UNDO', skip: 'SKIP', end_round: 'END_ROUND', end: 'END',
    tiebreak: 'TIEBREAK', finalize: 'FINALIZE', rematch: 'REMATCH'};
  const PROVIDER_EVENTS = {playing: 'PLAYING', buffering: 'BUFFERING'};
  const SEEN_LIMIT = 256;
  const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  const text = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 512;

  // Strict: only an explicit eligible===true record; a year counts only when yearVerified===true. Nothing is inferred.
  function sanitizeMeta(raw) {
    if (!isObj(raw) || raw.eligible !== true || !text(raw.title) || !text(raw.artist)) return null;
    const m = {eligible: true, title: raw.title, artist: raw.artist};
    if (raw.yearVerified === true && Number.isSafeInteger(raw.year)) { m.year = raw.year; m.yearVerified = true; }
    return m;
  }

  function create(opts) {
    opts = opts || {};
    if (typeof opts.now !== 'function') throw new TypeError('now_required');
    const dedupeMs = opts.dedupeMs === undefined ? 400 : opts.dedupeMs;
    if (!Number.isSafeInteger(dedupeMs) || dedupeMs < 0 || dedupeMs > 5000) throw new RangeError('invalid_dedupe');
    let state = G.create(opts.config);
    const base = opts.now();
    if (!Number.isFinite(base)) throw new TypeError('invalid_clock');
    let lastRaw = base, nextId = 1;
    const lastAccepted = new Map(), seen = new Set(), seenOrder = [];

    function out(r, accepted, reason, effects) {
      const analytics = [], v = state ? G.view(state) : null;
      let score = null;
      for (const e of effects) {
        if (e.type === 'MATCH_STARTED') analytics.push({name: 'match_started', params: {mode: v.mode, teams: v.scores.length}});
        else if (e.type === 'ROUND_STARTED') analytics.push({name: 'round_started', params: {kind: e.kind}});
        else if (e.type === 'MATCH_COMPLETE' && e.final) analytics.push({name: 'match_completed', params: {mode: v.mode, reason: e.reason, rounds: v.completedRounds}});
        else if (e.type === 'MATCH_REOPENED') analytics.push({name: 'match_reopened', params: {mode: v.mode}});
        if (e.type === 'POINT_AWARDED' || e.type === 'POINT_UNDONE' || e.type === 'REMATCH_READY') score = {scores: v.scores};
      }
      return {accepted, reason, view: v, effects: effects.map(e => ({...e})), host: {score, analytics}};
    }
    const reject = reason => out(null, false, reason, []);

    function clock() {
      const t = opts.now();
      if (!Number.isFinite(t)) return {error: 'invalid_clock'};
      if (t < lastRaw) return {error: 'clock_rollback'};
      return {at: Math.floor(t - base), raw: t};
    }
    function run(type, extra) {
      const c = clock();
      if (c.error) return reject(c.error);
      lastRaw = c.raw;
      const token = state.round ? state.round.token : undefined;
      const r = G.dispatch(state, {type, id: nextId++, at: c.at, match: state.match, token, ...extra});
      state = r.state;
      return Object.assign(out(r, r.accepted, r.reason, r.effects), {at: c.at});
    }

    function startMatch() { return run('START'); }
    function startRound(rawMeta) {
      const meta = sanitizeMeta(rawMeta);
      if (!meta) return reject('metadata_unavailable');
      return run('START_ROUND', {meta});
    }
    // Provider callbacks carry the token handed out by ROUND_STARTED (view().roundToken). Anything else is dropped.
    function provider(ev) {
      if (!isObj(ev) || !PROVIDER_EVENTS[ev.type]) return reject('unsupported_provider_event');
      if (typeof ev.token !== 'string') return reject('stale_round');
      if (ev.token.split(':')[0] !== String(state.match)) return reject('stale_match');
      if (!state.round || ev.token !== state.round.token) return reject('stale_round');
      return run(PROVIDER_EVENTS[ev.type], {token: ev.token});
    }
    // Host taps. inputId (optional) dedupes redelivered DOM events; same action/team within dedupeMs of the last
    // accepted one is a rapid double click; later repeats are deliberate (classic allows several points).
    function host(input) {
      if (!isObj(input) || !HOST_ACTIONS[input.action]) return reject('invalid_event');
      if (input.inputId !== undefined) {
        const id = String(input.inputId);
        if (seen.has(id)) return reject('duplicate_input');
        seen.add(id); seenOrder.push(id);
        if (seenOrder.length > SEEN_LIMIT) seen.delete(seenOrder.shift());
      }
      if (input.match !== undefined && input.match !== state.match) return reject('stale_match');
      if (input.token !== undefined && (!state.round || input.token !== state.round.token)) return reject('stale_round');
      const key = input.action + ':' + (input.action === 'award' ? input.team : '') + '@' + state.match + ':' + (state.round ? state.round.token : state.phase);
      const c = clock();
      if (c.error) return reject(c.error);
      const prev = lastAccepted.get(key);
      if (prev !== undefined && c.at - prev < dedupeMs) return reject('duplicate_input');
      const extra = input.action === 'award' ? {team: input.team} : {};
      const r = run(HOST_ACTIONS[input.action], extra);
      if (r.accepted) lastAccepted.set(key, r.at);
      if (r.accepted && input.action === 'rematch') lastAccepted.clear();
      return r;
    }
    // Clock sources: visibility, manual pause, tick. Duplicates are rejected by the reducer (duplicate_state).
    const setVisible = visible => run(visible ? 'SHOW' : 'HIDE');
    const setPaused = paused => run(paused ? 'PAUSE' : 'RESUME');
    const tick = () => run('TICK');
    return Object.freeze({startMatch, startRound, provider, host, setVisible, setPaused, tick,
      view: () => G.view(state), token: () => (state.round ? state.round.token : null)});
  }
  return Object.freeze({create, sanitizeMeta});
}));
