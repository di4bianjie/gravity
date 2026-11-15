export function Brand({ meta }) {
  return (
    <div className="brand">
      <span className="brand__mark" aria-hidden="true" />
      <span className="brand__text">
        <span className="brand__name">GRAVITY</span>
        <span className="brand__sub">学术引力 · 虚拟实验室</span>
      </span>
      {meta}
    </div>
  );
}

export function PageHead({ crumb, onBack, aside }) {
  return (
    <header className="page__head">
      <button className="back" onClick={onBack} type="button">
        <span className="back__key" aria-hidden="true">
          ←
        </span>
        返回实验室
      </button>

      <div className="page__crumb" aria-label="当前位置">
        <span>GRAVITY</span>
        <span aria-hidden="true">/</span>
        {crumb.map((item, i) => (
          <span key={item}>
            {i === crumb.length - 1 ? <b>{item}</b> : item}
            {i < crumb.length - 1 && <span aria-hidden="true"> / </span>}
          </span>
        ))}
      </div>

      <div className="page__aside">{aside}</div>
    </header>
  );
}

export function PageTitle({ eyebrow, title, desc, aside }) {
  return (
    <div className="page-title">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
        <h1>{title}</h1>
      </div>
      <div className="page-title__aside">
        {desc ? <p className="page-title__desc">{desc}</p> : null}
        {aside}
      </div>
    </div>
  );
}

export function LoadState({ phase, message, onRetry }) {
  if (phase === 'loading') {
    return (
      <div className="skeleton" role="status" aria-label="正在读取">
        <span style={{ width: '46%' }} />
        <span style={{ width: '82%' }} />
        <span style={{ width: '64%' }} />
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div className="state state--error" role="alert">
        <span className="state__icon" aria-hidden="true">
          ！
        </span>
        <h3>这次扫描没有拿到结果</h3>
        <p>{message || '无法确认服务状态。页面不会用上一帧的数据冒充当前附近。'}</p>
        {onRetry ? (
          <button className="btn btn--ghost" onClick={onRetry} type="button">
            重新尝试
          </button>
        ) : null}
      </div>
    );
  }

  if (phase === 'expired') {
    return (
      <div className="state state--error" role="status">
        <span className="state__icon" aria-hidden="true">
          ×
        </span>
        <h3>会话已失效</h3>
        <p>
          服务返回 401，本轮扫描已停止。账号接入在阶段 3 完成，当前原型不提供登录入口。
        </p>
      </div>
    );
  }

  return null;
}

export function EmptyState({ title, desc, action }) {
  return (
    <div className="state">
      <span className="state__icon" aria-hidden="true">
        ○
      </span>
      <h3>{title}</h3>
      <p>{desc}</p>
      {action}
    </div>
  );
}

export function ModeChip({ mode }) {
  return mode === 'live' ? (
    <span className="chip chip--moss">
      <i className="dot" aria-hidden="true" />
      正式接口<span className="chip__tail"> · /api/v1</span>
    </span>
  ) : (
    <span className="chip chip--amber">
      <i className="dot" aria-hidden="true" />
      模拟数据<span className="chip__tail"> · 未接入实体雷达</span>
    </span>
  );
}
