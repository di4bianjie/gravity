import { useCallback, useEffect, useRef, useState } from 'react';
import {
  validate,
  maskEmail,
  maskPhone,
  normalizeEmail,
  normalizePhone,
  normalizeUsername
} from '../auth/auth.js';

/**
 * 后端错误码 → 表单字段。后端只保证 code 稳定，中文文案由前端写，
 * 这样改文案不用发后端。
 */
const CODE_FIELD = {
  LOGIN_UNAVAILABLE: 'username',
  EMAIL_UNAVAILABLE: 'email',
  PHONE_UNAVAILABLE: 'phone',
  USER_UNAUTHORIZED: 'password'
};

function fieldForError(error) {
  if (!error) return '';
  if (error.field) return error.field;
  if (CODE_FIELD[error.code]) return CODE_FIELD[error.code];
  if (error.code === 'USER_INVALID_FIELD') {
    const text = String(error.message || '');
    if (text.includes('邮箱')) return 'email';
    if (text.includes('手机')) return 'phone';
    if (text.includes('用户名')) return 'username';
    if (text.includes('密码')) return 'password';
  }
  return '';
}

/** 后端 409 的中文提示，避免把英文 code 直接摊给用户 */
function messageForError(error) {
  switch (error?.code) {
    case 'LOGIN_UNAVAILABLE':
      return '这个用户名已被占用，换一个';
    case 'EMAIL_UNAVAILABLE':
      return '这个邮箱已经注册过';
    case 'PHONE_UNAVAILABLE':
      return '这个手机号已经注册过';
    case 'USER_UNAUTHORIZED':
      return '账号或密码不正确';
    case 'RATE_LIMITED':
      return '尝试太频繁，请一分钟后再试';
    case 'NETWORK_ERROR':
      return '连不上后端。检查地址、端口与跨域白名单后重试。';
    default:
      return error?.message || '操作失败，请稍后重试';
  }
}

const FIELDS = {
  login: [
    {
      key: 'account',
      label: '用户名 / 邮箱 / 手机号',
      type: 'text',
      autoComplete: 'username',
      placeholder: '三者任填其一'
    },
    { key: 'password', label: '密码', type: 'password', autoComplete: 'current-password' }
  ],
  register: [
    {
      key: 'username',
      label: '用户名',
      type: 'text',
      autoComplete: 'username',
      placeholder: '3–20 位，中文 / 字母 / 数字 / _ -',
      hint: '必填且唯一，登录与好友搜索都用它。不能是 11 位纯数字。'
    },
    {
      key: 'email',
      label: '邮箱（可选）',
      type: 'email',
      autoComplete: 'email',
      placeholder: 'name@example.com',
      hint: '填了就能用邮箱登录。'
    },
    {
      key: 'phone',
      label: '手机号（可选）',
      type: 'tel',
      autoComplete: 'tel',
      placeholder: '11 位手机号',
      hint: '填了就能用手机号登录。'
    },
    { key: 'password', label: '密码', type: 'password', autoComplete: 'new-password' },
    { key: 'confirm', label: '确认密码', type: 'password', autoComplete: 'new-password' }
  ]
};

const EMPTY = {
  username: '',
  email: '',
  phone: '',
  account: '',
  password: '',
  confirm: ''
};

/**
 * 登录 / 注册
 *
 * 同一个组件两种模式，字段表在 FIELDS 里；切模式不卸载组件，
 * 只重置密码相关字段，用户名留着，注册完不必从头敲。
 *
 * 注册要三样唯一标识：用户名、邮箱、手机号。
 * 用户名在失焦时就去后端（现在是本机账号表）查一次重，别等提交才报错。
 */
export default function Auth({ view = 'login', auth, onSwitch, onSuccess, onBack, notice: incoming }) {
  const isRegister = view === 'register';
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(incoming || '');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState('');
  const firstRef = useRef(null);
  /** 查重是异步的：用序号 + 当前输入值双重判断，迟到的结果不许盖掉新输入 */
  const checkSeq = useRef(0);
  const formRef = useRef(form);
  formRef.current = form;

  // 换页时清掉上一步的错误，并聚焦第一个输入框。
  // 提示文字由上层带过来（注册成功的「请登录」跨页保留），所以不在这里清。
  // 用户名跨页保留（注册完接着登录不必重敲），两个密码框一律清空。
  useEffect(() => {
    setForm((prev) => ({
      ...EMPTY,
      username: prev.username,
      account: prev.account || prev.username,
      email: isRegister ? prev.email : '',
      phone: isRegister ? prev.phone : ''
    }));
    setErrors({});
    setNotice(incoming || '');
    setBusy(false);
    setChecking('');
    firstRef.current?.focus();
  }, [view, incoming, isRegister]);

  const fields = FIELDS[isRegister ? 'register' : 'login'];

  const setField = useCallback((key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    // 用户开始改这一项就撤掉它的错误，别让红字一直挂着
    setErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev));
    setNotice('');
  }, []);

  /** 失焦查重：用户名 / 邮箱 / 手机号被占用时立刻说，不等到提交 */
  const checkField = useCallback(
    async (key) => {
      if (!isRegister || !auth?.check) return;
      if (!['username', 'email', 'phone'].includes(key)) return;
      const value = form[key].trim();
      if (!value) return;
      const basic = validate({
        mode: 'register',
        username: key === 'username' ? value : form.username,
        email: key === 'email' ? value : form.email,
        phone: key === 'phone' ? value : form.phone,
        password: form.password || 'placeholder',
        confirm: form.confirm || 'placeholder'
      });
      // 格式都不对就先不查重，红字已经足够说明问题
      if (basic[key]) return;

      const seq = ++checkSeq.current;
      setChecking(key);
      try {
        const result = await auth.check({
          username: key === 'username' ? value : undefined,
          email: key === 'email' ? value : undefined,
          phone: key === 'phone' ? value : undefined
        });
        // 期间又发起了新的查重，或用户已经把这一项改掉了：这次结果作废
        if (seq !== checkSeq.current) return;
        if ((formRef.current[key] || '').trim() !== value) return;
        if (result && result[key] === false) {
          const label = key === 'username' ? '用户名' : key === 'email' ? '邮箱' : '手机号';
          const shown =
            key === 'email' ? maskEmail(value) : key === 'phone' ? maskPhone(value) : value;
          setErrors((prev) => ({ ...prev, [key]: `这个${label}已被占用（${shown}），换一个` }));
        }
      } catch {
        /* 查重失败不挡提交，后端仍会兜底校验 */
      } finally {
        if (seq === checkSeq.current) setChecking('');
      }
    },
    [auth, form, isRegister]
  );

  const submit = useCallback(
    async (event) => {
      event.preventDefault();
      if (busy) return;

      const found = validate({
        mode: isRegister ? 'register' : 'login',
        username: form.username,
        account: form.account,
        password: form.password,
        confirm: form.confirm,
        email: form.email,
        phone: form.phone
      });
      if (Object.keys(found).length) {
        setErrors(found);
        setNotice('');
        // 落到第一个出错的输入框上
        const first = fields.find((f) => found[f.key]);
        document.getElementById(`auth-${first.key}`)?.focus();
        return;
      }

      setBusy(true);
      setErrors({});
      setNotice('');
      try {
        if (isRegister) {
          const session = await auth.register({
            username: normalizeUsername(form.username),
            email: normalizeEmail(form.email),
            phone: normalizePhone(form.phone),
            password: form.password
          });
          // 注册成功后不直接放行：清掉密码，切回登录表单让用户自己登一次。
          // 用户名带过去当登录账号，不必从头敲。
          const name = session?.user?.username || normalizeUsername(form.username);
          setForm((prev) => ({ ...prev, account: name, password: '', confirm: '' }));
          onSwitch('login', {
            notice: `账号「${name}」已创建，请用用户名、邮箱或手机号登录。`
          });
          return;
        }
        const session = await auth.login({
          account: form.account.trim(),
          password: form.password
        });
        onSuccess(session);
      } catch (error) {
        // 后端只给 code，字段定位与中文文案都在本文件里完成
        const field = fieldForError(error);
        const message = messageForError(error);
        if (field && fields.some((f) => f.key === field)) {
          setErrors({ [field]: message });
          document.getElementById(`auth-${field}`)?.focus();
        } else {
          setNotice(message);
        }
      } finally {
        setBusy(false);
      }
    },
    [auth, busy, fields, form, isRegister, onSuccess, onSwitch]
  );

  return (
    <main className="auth">
      <div className="auth__card">
        <button className="auth__back" type="button" onClick={onBack}>
          <span aria-hidden="true">←</span>
          返回入口
        </button>

        <header className="auth__head">
          <p className="auth__eyebrow">
            <span className="brand__mark" aria-hidden="true" />
            GRAVITY · 学术引力
          </p>
          <h1 className="auth__title">{isRegister ? '创建账号' : '登录'}</h1>
          <p className="auth__desc">
            {isRegister
              ? '用户名、邮箱、手机号三样都能登录；用户名唯一，好友靠它找到你。'
              : '用户名、邮箱或手机号任填其一，登录后回到你的储物柜与书桌。'}
          </p>
        </header>

        {notice ? (
          <p className={`auth__notice${/成功|已创建/.test(notice) ? ' is-good' : ''}`} role="status">
            {notice}
          </p>
        ) : null}

        <form className="auth__form" onSubmit={submit} noValidate>
          {fields.map((field, i) => {
            const error = errors[field.key];
            return (
              <label className="auth__field" key={field.key}>
                <span className="auth__label">
                  {field.label}
                  {checking === field.key ? <i className="auth__check">核对中…</i> : null}
                </span>
                <input
                  id={`auth-${field.key}`}
                  ref={i === 0 ? firstRef : undefined}
                  className={`auth__input${error ? ' is-bad' : ''}`}
                  type={field.type}
                  value={form[field.key]}
                  placeholder={field.placeholder}
                  autoComplete={field.autoComplete}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `auth-err-${field.key}` : undefined}
                  onChange={(e) => setField(field.key, e.target.value)}
                  onBlur={() => checkField(field.key)}
                />
                {error ? (
                  <span className="auth__error" id={`auth-err-${field.key}`} role="alert">
                    {error}
                  </span>
                ) : field.hint ? (
                  <span className="auth__hint">{field.hint}</span>
                ) : null}
              </label>
            );
          })}

          <button className="auth__submit" type="submit" disabled={busy}>
            {busy ? '处理中…' : isRegister ? '注册' : '登录'}
          </button>
        </form>

        <p className="auth__switch">
          {isRegister ? '已经有账号了？' : '还没有账号？'}
          <button type="button" onClick={() => onSwitch(isRegister ? 'login' : 'register')}>
            {isRegister ? '去登录' : '注册一个'}
          </button>
        </p>

        {auth?.mode === 'mock' ? (
          <p className="auth__mock">
            演示账号 <code>demo</code> / <code>gravity</code>，也可用 <code>demo@gravity.edu</code>{' '}
            或 <code>13800000000</code> 登录。账号只存在本机浏览器，未接入后端。
          </p>
        ) : (
          <p className="auth__mock">
            已接入后端 <code>{auth?.baseUrl || '同源'}</code>。登录态保存在本标签页，1 小时后需重新登录。
          </p>
        )}
      </div>
    </main>
  );
}
