// Shared by the map and the anonymous submission Worker. Approval is derived
// from the authenticated GitHub author and the exact snapshot they published.
globalThis.OronoSpotRecords = (() => {
  const maxName = 60;
  const repo = 'austinblundell/orono-skatepark-3d';
  const ownerId = 45920306;
  const marker = '<!-- orono-crown-v1 -->';
  function valid(data) {
    return !!data && typeof data.id === 'string' && /^suggested-[0-9]+(?:-[0-9]+){3}$/.test(data.id) &&
      typeof data.name === 'string' && !!data.name.trim() && data.name.length <= maxName &&
      typeof data.mesh === 'string' && !!data.mesh && data.mesh.length <= 512 &&
      Array.isArray(data.point) && data.point.length === 3 &&
      data.point.every(n => Number.isFinite(n) && Math.abs(n) < 1000);
  }
  function catalog(issues) {
    const result = new Map();
    for (const issue of issues.sort((a, b) => a.number - b.number)) {
      const body = issue.body?.replace(/\r\n/g, '\n');
      if (issue.pull_request || !body?.startsWith(marker + '\n')) continue;
      const json = body.match(/\n```json\n([^\n]+)\n```/);
      if (!json) continue;
      let data;
      try { data = JSON.parse(json[1]); } catch (_) { continue; }
      if (!valid(data)) continue;
      const prior = result.get(data.id);
      if (prior?.confirmed) continue;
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
    return result;
  }

  function issueFields(spot, action) {
    const data = {action, id: spot.id, name: spot.name, mesh: spot.mesh, point: spot.point};
    if (spot.issue) data.issue = spot.issue;
    const title = ({suggest: 'Suggest spot', move: 'Move spot', approve: 'Approve spot'})[action] + ' · ' + spot.name;
    let body = marker + '\n\n```json\n' + JSON.stringify(data) + '\n```';
    if (action !== 'approve') body += '\n\n[Review this crown on the park map](https://austinblundell.github.io/orono-skatepark-3d/?reviewSpot=' + encodeURIComponent(spot.id) + ').';
    return {title, body};
  }
  return {maxName, repo, valid, catalog, issueFields};
})();
