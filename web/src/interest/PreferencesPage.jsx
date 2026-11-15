import { PageHead, ModeChip } from '../Common.jsx';
import Preferences from './Preferences.jsx';

/**
 * 偏好设置页 /preferences
 *
 * 为什么单独开一页：
 *   Preferences 原来只出现在「首次设置标签」的引导浮层第二步里 ——
 *   用户点过「开始使用」之后，那两个开关就再也没有入口，关掉蓝牙就找不回来了。
 *   这里给它一个常驻页面，顶栏、名片、雷达页都能一步进来。
 *
 * 组件本身不改：Preferences 管自己的读写盘与蓝牙句柄，这页只负责外壳。
 */
export default function PreferencesPage({
  onBack,
  onToast,
  onGotoRadar,
  onGotoTags,
  onGotoFriends
}) {
  return (
    <div className="page prefspage">
      <PageHead crumb={['实验室', '偏好设置']} onBack={onBack} aside={<ModeChip mode="mock" />} />

      <main className="page__body prefspage__body">
        <div className="tagpage__top prefspage__top">
          <div>
            <span className="eyebrow">Preferences / 08</span>
            <h1 className="tagpage__title">
              偏好<span>设置</span>
            </h1>
            <p className="tagpage__desc">
              蓝牙靠近匹配、公开兴趣资料、匹配阈值三个开关都在这里。
              改动立刻生效、立刻写进本机，不需要点保存。
            </p>
          </div>
          <div className="prefspage__acts">
            <button className="btn btn--ghost btn--sm" type="button" onClick={onGotoFriends}>
              好友
            </button>
            <button className="btn btn--ghost btn--sm" type="button" onClick={onGotoTags}>
              兴趣标签
            </button>
            <button className="btn btn--primary btn--sm" type="button" onClick={onGotoRadar}>
              去看雷达
              <span className="arrow" aria-hidden="true">
                →
              </span>
            </button>
          </div>
        </div>

        <section className="tcard prefspage__card" aria-label="偏好开关">
          <Preferences onToast={onToast} />
        </section>

        <p className="tagflash tagflash--quiet" role="note">
          这些设置只存这台电脑的浏览器（localStorage）。换设备或清站点数据会回到默认值。
        </p>
      </main>
    </div>
  );
}
