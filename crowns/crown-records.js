// Shared by the map and the anonymous submission Worker. Approval is derived
// from the authenticated GitHub author and the exact snapshot they published.
globalThis.OronoSpotRecords = (() => {
  const maxName = 60;
  const repo = 'austinblundell/orono-skatepark-3d';
  const ownerId = 45920306;
  const marker = '<!-- orono-crown-v1 -->';
  const relocation = action => action === 'relocate' || action === 'approve-move';
  const samePosition = (a, b) => a.mesh === b.mesh && a.point.every((v, i) => v === b.point[i]);
  const positionKey = spot => JSON.stringify([spot.mesh, ...spot.point]);
  function valid(data) {
    return !!data && typeof data.id === 'string' && (/^suggested-[0-9]+(?:-[0-9]+){3}$/.test(data.id) ||
        (relocation(data.action) && globalThis.OronoCrownSpots.some(spot => spot.id === data.id))) &&
      typeof data.name === 'string' && !!data.name.trim() && data.name.length <= maxName &&
      typeof data.mesh === 'string' && !!data.mesh && data.mesh.length <= 512 &&
      Array.isArray(data.point) && data.point.length === 3 &&
      data.point.every(n => Number.isFinite(n) && Math.abs(n) < 1000);
  }
  function catalog(issues) {
    const result = new Map(globalThis.OronoCrownSpots.map(spot => [spot.id, {...spot, confirmed: true}]));
    for (const issue of issues.sort((a, b) => a.number - b.number)) {
      const body = issue.body?.replace(/\r\n/g, '\n');
      if (issue.pull_request || !body?.startsWith(marker + '\n')) continue;
      const json = body.match(/\n```json\n([^\n]+)\n```/);
      if (!json) continue;
      let data;
      try { data = JSON.parse(json[1]); } catch (_) { continue; }
      if (!valid(data)) continue;
      const prior = result.get(data.id);
      if (prior?.confirmed) {
        if (data.action === 'relocate') {
          (prior.moves ??= []).push({number: issue.number, mesh: data.mesh, point: data.point, closed: issue.state === 'closed'});
        } else if (data.action === 'approve-move' && issue.user?.id === ownerId) {
          const proposal = prior.moves?.find(move => move.number === data.proposal);
          if (proposal && samePosition(proposal, data)) {
            prior.mesh = proposal.mesh;
            prior.point = proposal.point;
            prior.moves = []; // Competing proposals were made against the previous position.
          }
        }
        continue;
      }
      if (data.action === 'approve' && issue.user?.id === ownerId &&
          Number.isSafeInteger(data.issue) && data.issue > 0 && data.issue < issue.number) {
        result.set(data.id, {id: data.id, name: data.name, mesh: data.mesh, point: data.point,
          issue: data.issue, confirmed: true, suggested: true});
      } else if (data.action === 'suggest' && !prior) {
        result.set(data.id, {id: data.id, name: data.name, mesh: data.mesh, point: data.point,
          issue: issue.number, closed: issue.state === 'closed', confirmed: false, suggested: true});
      } else if (data.action === 'move' && prior && data.issue === prior.issue && issue.state === 'open') {
        prior.mesh = data.mesh;
        prior.point = data.point;
      }
    }
    for (const spot of result.values()) {
      if (spot.moves) spot.moves = spot.moves.filter(move => !move.closed);
    }
    return result;
  }

  function issueFields(spot, action) {
    const data = {action, id: spot.id, name: spot.name, mesh: spot.mesh, point: spot.point};
    if (spot.issue) data.issue = spot.issue;
    if (action === 'approve-move') data.proposal = spot.proposal;
    const titles = {suggest: 'Suggest spot', move: 'Move spot', approve: 'Approve spot',
      relocate: 'Suggest crown move', 'approve-move': 'Approve crown move'};
    const title = titles[action] + ' · ' + spot.name;
    let body = marker + '\n\n```json\n' + JSON.stringify(data) + '\n```';
    if (action !== 'approve' && action !== 'approve-move') {
      const query = new URLSearchParams({reviewSpot: spot.id});
      if (action === 'relocate') query.set('move', positionKey(spot));
      body += '\n\n[Review this crown on the park map](https://austinblundell.github.io/orono-skatepark-3d/orono.html?' + query + ').';
    }
    return {title, body};
  }
  return {maxName, repo, valid, catalog, issueFields, samePosition, positionKey};
})();
