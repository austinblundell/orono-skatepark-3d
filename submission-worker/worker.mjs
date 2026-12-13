import '../crowns/crown-spots.js';
import '../crowns/crown-records.js';
import {clipRoute} from './clip-routes.mjs';
import {crownRoute} from './crown-board.mjs';
import {scanRoute} from './lidar-scans.mjs';
import {votesRoute} from './votes-route.mjs';
export {ClipQueue} from './clip-queue.mjs';
export {CrownBoard} from './crown-board.mjs';
export {LidarScans} from './lidar-scans.mjs';

const {valid, repo, catalog, issueFields, samePosition} = globalThis.OronoSpotRecords;
const issuesURL = 'https://api.github.com/repos/' + repo + '/issues';
const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type', 'Cache-Control': 'no-store'};

function reply(status, message, issue) {
  return Response.json({message, issue}, {status, headers: cors});
}

async function readSubmission(request) {
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder();
  let size = 0, text = '';
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) { await reader.cancel(); return null; }
    text += decoder.decode(value, {stream: true});
  }
  try { return JSON.parse(text + decoder.decode()); } catch { return null; }
}

export default {
  async fetch(request, env, ctx) {
    if (/^\/(crowns(\/|$)|review\/crowns)/.test(new URL(request.url).pathname)) return crownRoute(request, env);
    if (/^\/(scans(\/|$)|review\/scans)/.test(new URL(request.url).pathname)) return scanRoute(request, env, ctx);
    if (/^\/(votes\/|review\/voting(\/|\.js$|$))/.test(new URL(request.url).pathname)) return votesRoute(request, env, ctx);
    if (/^\/(clips|review)(\/|$)/.test(new URL(request.url).pathname)) return clipRoute(request, env, ctx);
    if (new URL(request.url).pathname !== '/submissions') return reply(404, 'Unknown route.');
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
    if (request.method !== 'POST') return reply(405, 'Use POST to submit a spot.');
    if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply(415, 'Expected JSON.');
    const spot = await readSubmission(request);
    if (!valid(spot) || !['suggest', 'move', 'relocate'].includes(spot.action) ||
        /[\u0000-\u001f\u007f]/u.test(spot.name + spot.mesh) ||
        (spot.action === 'move' ? !Number.isSafeInteger(spot.issue) || spot.issue < 1 : spot.issue != null)) {
      return reply(400, 'Choose a valid park spot and position.');
    }
    if (!env.GITHUB_TOKEN) return reply(503, 'The submission service is awaiting setup.');
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!(await env.VISITOR_LIMIT.limit({key: ip})).success || !(await env.QUEUE_LIMIT.limit({key: 'park'})).success) {
      return reply(429, 'Too many submissions. Try again in a minute.');
    }
    const headers = {Authorization: 'Bearer ' + env.GITHUB_TOKEN, Accept: 'application/vnd.github+json',
      'User-Agent': 'orono-crown-submissions', 'Content-Type': 'application/json'};
    try {
      const issues = [];
      for (let page = 1; ; page++) {
        const response = await fetch(issuesURL + '?state=all&per_page=100&page=' + page, {headers, cache: 'no-store'});
        if (!response.ok) throw Error();
        const batch = await response.json();
        issues.push(...batch);
        if (batch.length < 100) break;
      }
      const current = catalog(issues).get(spot.id);
      if (spot.action === 'relocate') {
        if (!current?.confirmed) return reply(409, 'Refresh the map and choose a confirmed crown.');
        if (samePosition(current, spot)) return reply(400, 'Choose a different position for this crown.');
        const duplicate = current.moves?.find(move => samePosition(move, spot));
        if (duplicate) return reply(200, 'Move already submitted.', duplicate.number);
        spot.name = current.name;
      } else if (current?.confirmed || current?.closed) {
        return reply(409, 'This spot is no longer pending.');
      } else if (spot.action === 'move') {
        if (!current || current.issue !== spot.issue) return reply(409, 'Refresh the map and choose the pending spot again.');
        spot.name = current.name;
        if (current.mesh === spot.mesh && current.point.every((v, i) => v === spot.point[i])) return reply(200, 'Position already submitted.', current.issue);
      } else if (current) {
        return reply(200, 'Spot already submitted.', current.issue);
      }
      // Construct the GitHub body here. Visitors can submit only the actions validated above.
      const created = await fetch(issuesURL, {method: 'POST', headers, body: JSON.stringify(issueFields(spot, spot.action))});
      if (created.status !== 201) throw Error();
      return reply(201, 'Submitted for review.', (await created.json()).number);
    } catch { return reply(503, 'The review queue is unavailable. Please retry.'); }
  }
};
