// Uses the same login/session as auth-api.js. Never consumes device notifications.
export function radarRadius(score, minimum = 20, maximum = 200) {
  if (!Number.isFinite(score) || score < 0 || score > 100
      || !Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum < 0 || maximum < minimum) {
    throw new RangeError('雷达分数或半径不合法');
  }
  return maximum - (maximum - minimum) * score / 100;
}

export function createMatchingClient(auth) {
  const get = path => auth.workspaceRequest(path);
  const put = (path, body) => auth.workspaceRequest(path, {method: 'PUT', body});
  const post = (path, body) => auth.workspaceRequest(path, {method: 'POST', body});
  return {
    tags: () => auth.matchingTags(),
    profile: () => get('/me/matching-profile'),
    saveProfile: body => put('/me/matching-profile', body),
    question: id => get(`/questions/${Number(id)}/matching`),
    saveQuestion: (id, body) => put(`/questions/${Number(id)}/matching`, body),
    projects: () => get('/research-projects'),
    project: id => get(`/research-projects/${Number(id)}`),
    createProject: body => post('/research-projects', body),
    saveProject: (id, body) => put(`/research-projects/${Number(id)}`, body),
    nearby: () => get('/nearby-matches'),
    feedback: (target_uid, action) => post('/matching-feedback', {target_uid, action}),
  };
}
