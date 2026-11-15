import { useCallback, useEffect, useRef, useState } from 'react';
import {
  validate,
  AuthError,
  maskEmail,
  maskPhone,
  normalizeEmail,
  normalizePhone,
  normalizeUsername
} from '../auth/auth.js';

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
      hint: '唯一。好友搜索时输入它就能找到你。'
    },
    {
      key: 'email',
      label: '邮箱',
      type: 'email',
      autoComplete: 'email',
      placeholder: 'name@example.com'
    },
    {
      key: 'phone',
      label: '手机号',
      type: 'tel',
      autoComplete: 'tel',
      placeholder: '11 位手机号',
      hint: '用于登录与好友查找，只在你的账号里保存。'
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

      setChecking(key);
      try {
        const result = await auth.check({
          username: key === 'username' ? value : undefined,
          email: key === 'email' ? value : undefined,
          phone: key === 'phone' ? value : undefined
        });
        if (result && result[key] === false) {
          const label = key === 'username' ? '用户名' : key === 'email' ? '邮箱' : '手机号';
          const shown =
            key === 'email' ? maskEmail(value) : key === 'phone' ? maskPhone(value) : value;
          setErrors((prev) => ({ ...prev, [key]: `这个${label}已被占用（${shown}），换一个` }));
        }
      } catch {
        /* 查重失败不挡提交，后端仍会兜底校验 */
      } finally {
        setChecking('');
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
        if (error instanceof AuthError && error.field) {
          setErrors({ [error.field]: error.message });
          document.getElementById(`auth-${error.field}`)?.focus();
        } else {
          setNotice(error?.message || '操作失败，请稍后重试');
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
        ) : null}
      </div>
    </main>
  );
}
