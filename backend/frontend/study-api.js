// Framework-free adapter. Share the same auth client used for login and radar.
export function createStudyClient(auth) {
  if (!auth || typeof auth.workspaceRequest !== 'function') throw new Error('请传入当前版本 createAuthClient() 的实例。');
  const id = value => {
    const text = String(value);
    if (!/^[1-9][0-9]*$/.test(text)) throw new Error('资源编号须为正整数。');
    return text;
  };
  const call = (method, path, body, responseType) => auth.workspaceRequest(path, { method, body, responseType });
  const query = params => {
    const value = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null));
    return value.size ? '?' + value : '';
  };
  const resource = kind => {
    if (!['tasks', 'topics', 'notes', 'resources', 'mistakes'].includes(kind)) throw new Error('不支持的学习资源类型。');
    return {
      list: (groupId, params) => call('GET', '/study-groups/' + id(groupId) + '/' + kind + query(params)),
      create: (groupId, fields) => call('POST', '/study-groups/' + id(groupId) + '/' + kind, fields),
      get: itemId => call('GET', '/' + kind + '/' + id(itemId)),
      update: (itemId, fields) => call('PUT', '/' + kind + '/' + id(itemId), fields),
      remove: (itemId, revision) => call('DELETE', '/' + kind + '/' + id(itemId), { revision }),
      restore: (itemId, revision) => call('POST', '/' + kind + '/' + id(itemId) + '/restore', { revision }),
    };
  };
  return {
    resource,
    tags: () => call('GET', '/interest-tags'),
    groups: {
      list: params => call('GET', '/study-groups' + query(params)),
      create: fields => call('POST', '/study-groups', fields),
      get: groupId => call('GET', '/study-groups/' + id(groupId)),
      update: (groupId, fields) => call('PUT', '/study-groups/' + id(groupId), fields),
      remove: (groupId, revision) => call('DELETE', '/study-groups/' + id(groupId), { revision }),
      restore: (groupId, revision) => call('POST', '/study-groups/' + id(groupId) + '/restore', { revision }),
    },
    preferences: () => call('GET', '/me/preferences'),
    savePreferences: fields => call('PUT', '/me/preferences', fields),
    summary: () => call('GET', '/me/study-summary'),
    reviews: params => call('GET', '/me/daily-reviews' + query(params)),
    saveReview: (day, fields) => call('PUT', '/me/daily-reviews/' + encodeURIComponent(day), fields),
    deleteReview: (day, revision) => call('DELETE', '/me/daily-reviews/' + encodeURIComponent(day), { revision }),
    restoreReview: (day, revision) => call('POST', '/me/daily-reviews/' + encodeURIComponent(day) + '/restore', { revision }),
    visits: params => call('GET', '/me/recent-visits' + query(params)),
    visit: fields => call('POST', '/me/recent-visits', fields),
    upload: file => { const data = new FormData(); data.append('file', file); return call('POST', '/attachments', data); },
    attachment: fileId => call('GET', '/attachments/' + id(fileId)),
    download: fileId => call('GET', '/attachments/' + id(fileId) + '/content', undefined, 'blob'),
    deleteAttachment: (fileId, revision) => call('DELETE', '/attachments/' + id(fileId), { revision }),
    restoreAttachment: (fileId, revision) => call('POST', '/attachments/' + id(fileId) + '/restore', { revision }),
    previewImport: data => call('POST', '/me/study-imports/preview', data),
    importData: (data, expectedPayloadHash) => call('POST', '/me/study-imports', { data, expected_payload_hash: expectedPayloadHash }),
    importResult: batchId => call('GET', '/me/study-imports/' + id(batchId)),
    publicProfile: userId => call('GET', '/users/' + id(userId)),
    contacts: params => call('GET', '/contact-requests' + query(params)),
    contact: fields => call('POST', '/contact-requests', fields),
    handleContact: (requestId, fields) => call('PUT', '/contact-requests/' + id(requestId), fields),
    questions: params => call('GET', '/questions' + query(params)),
    question: questionId => call('GET', '/questions/' + id(questionId)),
    publishQuestion: fields => call('POST', '/questions', fields),
    updateQuestion: (questionId, fields) => call('PUT', '/questions/' + id(questionId), fields),
    deleteQuestion: (questionId, revision) => call('DELETE', '/questions/' + id(questionId), { revision }),
    answers: (questionId, params) => call('GET', '/questions/' + id(questionId) + '/answers' + query(params)),
    answer: (questionId, fields) => call('POST', '/questions/' + id(questionId) + '/answers', fields),
    updateAnswer: (answerId, fields) => call('PUT', '/answers/' + id(answerId), fields),
    deleteAnswer: (answerId, revision) => call('DELETE', '/answers/' + id(answerId), { revision }),
  };
}
