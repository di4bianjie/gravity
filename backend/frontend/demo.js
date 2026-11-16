import { createAuthClient, radarPollDelay } from './auth-api.js';

const api = createAuthClient();
const $ = id => document.getElementById(id);
let mode = 'login';
let currentUser = null;
let radarTimer = null;
let radarEpoch = 0;
let checkEpoch = 0;

function busy(value) {
  document.querySelectorAll('button, input, select').forEach(element => { element.disabled = value; });
  if (!value && mode === 'login') { $('email').disabled = true; $('phone').disabled = true; }
}
function stopRadar() { clearTimeout(radarTimer); radarEpoch += 1; }
function showForm() {
  stopRadar();
  currentUser = null;
  checkEpoch += 1;
  $('profile').hidden = true;
  $('account-form').hidden = false;
  $('retry').hidden = true;
  const registering = mode === 'register';
  $('title').textContent = registering ? '注册' : '登录';
  $('subtitle').textContent = registering ? '注册成功后自动登录。' : '可用用户名、邮箱或手机号登录。';
  $('submit').textContent = registering ? '注册并登录' : '登录';
  $('switch-mode').textContent = registering ? '已有账号？返回登录' : '没有账号？注册一个';
  $('register-fields').hidden = !registering;
  $('email').disabled = !registering;
  $('phone').disabled = !registering;
  $('legacy-option').hidden = registering;
  $('login-label').textContent = registering ? '用户名（3～20 位）' : '用户名、邮箱或手机号';
  $('login').minLength = registering ? 3 : 1;
  $('login').maxLength = registering ? 20 : 254;
  $('login').pattern = registering ? '[\\u4e00-\\u9fa5A-Za-z0-9_\\-]{3,20}' : '.*';
  $('password').minLength = registering ? 6 : 1;
  $('password-label').textContent = registering ? '密码（6～128 个字符）' : '密码';
  $('password').autocomplete = registering ? 'new-password' : 'current-password';
}
function showUser(user) {
  currentUser = user;
  checkEpoch += 1;
  $('account-form').hidden = true;
  $('profile').hidden = false;
  $('retry').hidden = true;
  $('title').textContent = '个人空间';
  $('subtitle').textContent = '标签与开关由后端保存。';
  $('welcome').textContent = `你好，${user.nickname}`;
  $('uid').textContent = `用户编号：${user.uid}`;
  const email = user.email ? user.email.replace(/^(.{1,2})[^@]*@/, '$1***@') : '未设置邮箱';
  const phone = user.phone ? `${user.phone.slice(0, 3)}****${user.phone.slice(-4)}` : '未设置手机号';
  $('identifiers').textContent = `${email} · ${phone}`;
  for (const option of $('tags').options) option.selected = user.tags.includes(option.value);
  $('public').checked = user.public;
  $('discover').checked = user.discover;
  $('password').value = '';
  refreshRadar();
}
async function refreshRadar() {
  stopRadar();
  const epoch = radarEpoch;
  if (!currentUser || document.hidden) return;
  let delay = 5000;
  try {
    const result = await api.radar();
    if (epoch !== radarEpoch || !currentUser) return;
    $('radar-nodes').replaceChildren();
    $('demo-badge').hidden = !(result.demo || result.nodes.some(node => node.demo));
    $('radar-status').textContent = result.demo_notice || (
      !currentUser.discover ? '请开启蓝牙靠近匹配。' : result.nodes.length ? `当前 ${result.nodes.length} 个节点` : '暂未观察到可见节点。'
    );
    for (const node of result.nodes) {
      const item = document.createElement('li');
      const age = Math.max(0, Math.floor((Date.now() - node.last_seen) / 1000));
      item.textContent = `${node.nickname} · 相似度 ${node.score.toFixed(2)} · ${age} 秒前 · ${node.rssi} dBm\n${node.reason} · ${node.method}${node.demo ? ' · 模拟' : ''}`;
      $('radar-nodes').append(item);
    }
    delay = radarPollDelay(result);
  } catch (error) {
    if (epoch !== radarEpoch) return;
    $('radar-nodes').replaceChildren();
    $('demo-badge').hidden = true;
    $('radar-status').textContent = error.message;
    if (error.status === 401) { showForm(); $('message').textContent = error.message; }
  } finally {
    if (currentUser && epoch === radarEpoch && !document.hidden) radarTimer = setTimeout(refreshRadar, delay);
  }
}
async function restore() {
  busy(true);
  $('message').textContent = '正在检查登录状态……';
  try {
    const user = await api.restore();
    user ? showUser(user) : showForm();
    $('message').textContent = '';
  } catch (error) {
    $('message').textContent = error.message;
    if (error.status === 401) showForm();
    else $('retry').hidden = false;
  } finally { busy(false); }
}
$('switch-mode').addEventListener('click', () => {
  mode = mode === 'login' ? 'register' : 'login';
  $('message').textContent = '';
  $('availability').textContent = '';
  $('password').value = '';
  showForm();
});
for (const id of ['login', 'email', 'phone']) {
  $(id).addEventListener('blur', async () => {
    if (mode !== 'register' || !$(id).value || !$(id).checkValidity()) return;
    const epoch = ++checkEpoch;
    const field = id === 'login' ? 'username' : id;
    try {
      const result = await api.checkAvailability({ [field]: $(id).value });
      if (epoch === checkEpoch && mode === 'register' && !currentUser) $('availability').textContent = `${field}：${result[field] ? '可用' : '已被使用'}`;
    } catch (error) {
      if (epoch === checkEpoch && mode === 'register' && !currentUser) $('availability').textContent = error.message;
    }
  });
}
$('account-form').addEventListener('submit', async event => {
  event.preventDefault();
  checkEpoch += 1;
  busy(true);
  $('message').textContent = '正在处理……';
  const account = $('login').value;
  const password = $('password').value;
  let registered = false;
  let signedIn = false;
  try {
    if (mode === 'register') {
      await api.register({ username: account, email: $('email').value, phone: $('phone').value, password });
      registered = true;
      mode = 'login';
    }
    await api.login(account, password, { legacy: !registered && $('legacy-login').checked });
    signedIn = true;
    showUser(await api.me());
    $('message').textContent = '';
  } catch (error) {
    if (signedIn && error.status !== 401) {
      $('account-form').hidden = true;
      $('retry').hidden = false;
      $('message').textContent = `登录凭证已保存，读取个人信息失败：${error.message}`;
    } else {
      showForm();
      $('message').textContent = `${registered ? '注册已成功，请直接登录，无需重新注册。' : ''}${error.message}`;
    }
  } finally { $('password').value = ''; busy(false); }
});
async function saveProfile(operation) {
  busy(true);
  stopRadar();
  try {
    await operation();
    showUser(await api.me());
    $('message').textContent = '已保存到后端。';
  } catch (error) {
    if (error.status === 401) showForm();
    else if (currentUser) {
      $('public').checked = currentUser.public;
      $('discover').checked = currentUser.discover;
      refreshRadar();
    }
    $('message').textContent = error.message;
  } finally { busy(false); }
}
$('save-tags').addEventListener('click', () => {
  const tags = [...$('tags').selectedOptions].map(option => option.value);
  if (tags.length > 8) { $('message').textContent = '请选择最多 8 个标签。'; return; }
  saveProfile(() => api.updateProfile({ tags }));
});
$('public').addEventListener('change', () => {
  const value = $('public').checked;
  $('radar-nodes').replaceChildren();
  saveProfile(() => api.updateProfile({ public: value }));
});
$('discover').addEventListener('change', () => {
  const value = $('discover').checked;
  $('radar-nodes').replaceChildren();
  saveProfile(() => api.consent(value));
});
$('refresh-radar').addEventListener('click', refreshRadar);
$('logout').addEventListener('click', async () => {
  busy(true);
  stopRadar();
  try {
    await api.logout();
    mode = 'login';
    showForm();
    $('message').textContent = '已退出登录。';
  } catch (error) { $('message').textContent = `${error.message}退出未完成，请重试。`; refreshRadar(); }
  finally { busy(false); }
});
$('retry').addEventListener('click', restore);
document.addEventListener('visibilitychange', () => { document.hidden ? stopRadar() : refreshRadar(); });
window.addEventListener('pagehide', stopRadar);
restore();
