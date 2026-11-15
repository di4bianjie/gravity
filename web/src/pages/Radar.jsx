import { useEffect, useRef, useState } from 'react';
import { mountRadar } from '../three/radarScene.js';
import { useRadar } from '../useRadar.js';
import { PageHead, PageTitle, LoadState, EmptyState, ModeChip } from '../Common.jsx';
import { clockText, relTime, scoreText } from '../utils.js';
import { setScenario } from '../api/mockApi.js';

const SCENARIOS = [
  ['normal', '有节点'],
  ['empty', '空结果'],
  ['error', '断网'],
  ['expired', '401 失效']
];

export default function Radar({ api, mode, onBack, onNodeSelect }) {
  const radar = useRadar(api);
  const stage = useRef(null);
  const handle = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const [scenario, setLocalScenario] = useState('normal');
  const [notice, setNotice] = useState('');

  const selectCb = useRef(onNodeSelect);
  selectCb.current = onNodeSelect;

  useEffect(() => {
    if (!stage.current) return undefined;
    handle.current = mountRadar({
      container: stage.current,
      onSelect: (id) => {
        setSelectedId(id);
        setNotice('');
        selectCb.current?.(id);
      }
    });
    return () => {
      handle.current?.dispose();
      handle.current = null;
    };
  }, []);

  useEffect(() => {
    handle.current?.setNodes(radar.nodes);
  }, [radar.nodes]);

  useEffect(() => {
    handle.current?.setSelected(selectedId);
  }, [selectedId]);

  const selected = radar.nodes.find((node) => node.user_id === selectedId) || null;

  // 节点从最新一次成功响应里消失时，不能继续显示上一帧的详情
  useEffect(() => {
    if (
      selectedId &&
      radar.phase !== 'loading' &&
      !radar.nodes.some((n) => n.user_id === selectedId)
    ) {
      setSelectedId(null);
    }
  }, [radar.nodes, radar.phase, selectedId]);

  function switchScenario(next) {
    setLocalScenario(next);
    setScenario(next);
    setNotice('');
    radar.rescan();
  }

  const phaseLabel =
    radar.phase === 'ready'
      ? `LOCKED · ${radar.nodes.length}`
      : radar.phase === 'empty'
        ? 'CLEAR'
        : radar.phase === 'error'
          ? 'LOST'
          : radar.phase === 'expired'
            ? 'EXPIRED'
            : 'SCANNING';

  const listHint =
    radar.phase === 'ready'
      ? '按匹配分排序'
      : radar.phase === 'empty'
        ? '空结果 · 不是故障'
        : radar.phase === 'error'
          ? '本轮无数据'
          : radar.phase === 'expired'
            ? '扫描已停止'
            : '正在扫描';

  return (
    <div className="page">
      <PageHead
        crumb={['实验室', '学术雷达']}
        onBack={onBack}
        aside={<ModeChip mode={mode} />}
      />

      <main className="page__body">
        <PageTitle
          eyebrow="Academic Radar / 04"
          title={
            <>
              学术<span>雷达</span>
            </>
          }
          desc="它不替你决定认识谁。它只是把附近主动参与的人、匹配理由与分数一起摆上桌，让你自己判断要不要开口。"
          aside={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <span className="chip">扫描周期 2.0s</span>
              <span className="chip">实体主机 · 未连接</span>
            </div>
          }
        />

        <div className="radar-layout">
          <div className="radar-main">
            <section className="instrument" aria-label="学术雷达视图">
              <div className="instrument__head">
                <div className="instrument__title">
                  <i className="dot dot--live" aria-hidden="true" />
                  Scan / 学术雷达
                </div>
                <div className="instrument__meta">
                  <span>
                    节点 <b>{radar.nodes.length}</b>
                  </span>
                  <span>
                    上次 <b>{clockText(radar.checkedAt)}</b>
                  </span>
                  <span>
                    周期 <b>2.0s</b>
                  </span>
                </div>
              </div>

              <div className="radar-stage" ref={stage}>
                <div className="radar-stage__overlay">
                  <div className="row">
                    <span>R 2.0 / 360°</span>
                    <span>BLE · RSSI</span>
                  </div>
                  <div className="row">
                    <span>{phaseLabel}</span>
                    <span>{radar.phase === 'ready' ? 'SCORE 0–1' : 'STANDBY'}</span>
                  </div>
                </div>

                {radar.phase === 'empty' ? (
                  <div className="radar-stage__empty">
                    <p>扫描完成 · 最近 60 秒内没有主动参与的设备 · 空结果不是故障</p>
                  </div>
                ) : null}
              </div>

              <div className="radar-foot">
                <span>2s 节拍 · 请求未结束时跳过本轮</span>
                <span>{radar.phase === 'ready' ? '只显示服务返回的分数' : '—'}</span>
                <span className="beat" key={radar.checkedAt || 'idle'} aria-hidden="true" />
              </div>
            </section>
          </div>

          <div className="panel-stack">
            {selected ? (
              <NodeDetail node={selected} notice={notice} onNotify={setNotice} />
            ) : radar.phase === 'ready' ? (
              <div className="state state--hint">
                <span className="state__icon" aria-hidden="true">
                  ◇
                </span>
                <h3>选一个光点</h3>
                <p>
                  点击雷达上的光点，或下面列表中的任意一位，查看匹配理由与
                  服务返回的原始字段。光点大小与亮度只由 score 决定。
                </p>
              </div>
            ) : null}

            <div className="panel-bar">
              <span>
                候选 <b>{radar.nodes.length}</b> 位
              </span>
              <span>{listHint}</span>
            </div>

            {radar.phase === 'loading' ? (
              <>
                <div className="skeleton" role="status" aria-label="正在读取">
                  <span style={{ width: '52%' }} />
                  <span style={{ width: '88%' }} />
                  <span style={{ width: '70%' }} />
                </div>
                <div className="skeleton" role="status" aria-label="正在读取">
                  <span style={{ width: '44%' }} />
                  <span style={{ width: '76%' }} />
                </div>
              </>
            ) : null}

            {(radar.phase === 'error' || radar.phase === 'expired') && (
              <LoadState phase={radar.phase} message={radar.message} onRetry={radar.rescan} />
            )}

            {radar.phase === 'empty' ? (
              <EmptyState
                title="没有可见节点"
                desc="服务成功返回了空数组。页面不会用上一帧的结果冒充当前附近，也不会自动填充假节点。"
                action={
                  <button className="btn btn--ghost" type="button" onClick={radar.rescan}>
                    再扫一次
                  </button>
                }
              />
            ) : null}

            {radar.phase === 'ready' ? (
              <ul className="node-list" aria-label="候选节点" data-guide="node-list">
                {radar.nodes.map((node, i) => (
                  <li key={node.user_id}>
                    <button
                      type="button"
                      className={`node${node.user_id === selectedId ? ' node--active' : ''}`}
                      onClick={() => {
                        setSelectedId(node.user_id);
                        setNotice('');
                        selectCb.current?.(node.user_id);
                      }}
                      aria-pressed={node.user_id === selectedId}
                    >
                      <span className="node__rank">{String(i + 1).padStart(2, '0')}</span>
                      <span>
                        <span className="node__name">
                          {node.nickname}
                          {node.tags?.slice(0, 1).map((t) => (
                            <span className="chip" key={t}>
                              {t}
                            </span>
                          ))}
                        </span>
                        <span className="node__reason">{node.reason}</span>
                      </span>
                      <span className="node__score">
                        {scoreText(node.score)}
                        <small>SCORE</small>
                      </span>
                      <span className="score-bar">
                        <span style={{ width: `${Math.round(node.score * 100)}%` }} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            <p style={{ fontSize: 12, color: 'var(--muted-2)', lineHeight: 1.8 }}>
              分数由服务计算，前端只做四位小数展示；RSSI 不换算为距离，
              last_seen 也不代表此刻仍在附近。
            </p>

            <div className="card" style={{ padding: '14px 16px' }}>
              <p className="section-label" style={{ marginBottom: 10 }}>
                字段对照 · 基线 1.0
              </p>
              <dl className="field-legend">
                <dt>user_id</dt>
                <dd>稳定识别对象，不用昵称做 key</dd>
                <dt>nickname</dt>
                <dd>显示用，随时可能改变</dd>
                <dt>score</dt>
                <dd>0–1，只在本次候选集内排序</dd>
                <dt>reason</dt>
                <dd>共同兴趣的人话解释</dd>
                <dt>method</dt>
                <dd>计算方法标识，前端不重算</dd>
                <dt>last_seen</dt>
                <dd>服务选用的最近观察时刻</dd>
                <dt>signal / rssi</dt>
                <dd>信号来源与强度，不换算距离</dd>
              </dl>
            </div>
          </div>
        </div>

        {mode === 'mock' ? (
          <div className="demo-bar">
            <span className="demo-bar__label">演示开关 · 仅模拟模式</span>
            {SCENARIOS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={scenario === key}
                onClick={() => switchScenario(key)}
              >
                {label}
              </button>
            ))}
            <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted-2)' }}>
              用于走通「有节点 / 空结果 / 断网 / 401」四条分支，切换后立即重新扫描
            </span>
          </div>
        ) : null}
      </main>
    </div>
  );
}

function NodeDetail({ node, notice, onNotify }) {
  return (
    <article className="detail" aria-label="节点详情" data-guide="detail">
      <div className="detail__top">
        <div>
          <h2 className="detail__name">{node.nickname}</h2>
          <p className="detail__sub">{node.department || '未公开院系'}</p>
        </div>
        <div className="detail__score">
          {scoreText(node.score)}
          <small>MATCH / 0–1</small>
        </div>
      </div>

      <p className="detail__reason" style={{ marginTop: 14 }}>
        {node.reason}
      </p>

      <dl className="field-table">
        <dt>user_id</dt>
        <dd className="mono">{node.user_id}</dd>
        <dt>method</dt>
        <dd className="mono">{node.method}</dd>
        <dt>signal</dt>
        <dd className="mono">
          {node.signal || '—'}
          {node.rssi !== null ? ` · ${node.rssi} dBm` : ''}
        </dd>
        <dt>last_seen</dt>
        <dd>
          {clockText(node.last_seen)} · {relTime(node.last_seen)}
        </dd>
        <dt>bearing</dt>
        <dd className="mono">
          {node.bearing !== undefined ? `${node.bearing.toFixed(0)}°` : '前端布局生成'}
        </dd>
      </dl>

      {node.tags?.length ? (
        <div className="tags">
          {node.tags.map((tag) => (
            <span className="chip" key={tag}>
              {tag}
            </span>
          ))}
        </div>
      ) : null}

      <div className="detail__actions">
        <button
          className="btn btn--primary"
          type="button"
          onClick={() => onNotify('交流申请接口在阶段 5 接入，本次点击没有创建任何记录。')}
        >
          发起交流
          <span className="arrow" aria-hidden="true">
            →
          </span>
        </button>
        <button
          className="btn btn--ghost"
          type="button"
          onClick={() => onNotify('公开资料读取需要 /users/{uid} 的授权规则，待 B/E 确认。')}
        >
          查看公开资料
        </button>
      </div>

      {notice ? (
        <p className="detail__note" role="status">
          {notice}
        </p>
      ) : null}

      <p className="detail__note">
        方位与半径用于展示排布；「附近」指最近 60 秒的观察窗口，由服务决定。
        设备与匹配算法的真实链路由 A / B 提供，前端不参与计算。
      </p>
    </article>
  );
}
