import { useState } from 'react';
import TagSetting from './TagSetting.jsx';
import Preferences from './Preferences.jsx';

/**
 * 首次设置：教程第一步
 *
 * 两步：
 *   1. 选标签（嵌入式复用 TagSetting，不重复写一套表单）
 *   2. 把这一版的新入口一次说清：标签、偏好、找同学、雷达与私聊
 *
 * 完成标记写在 tags.js 的 state.onboarded，刷新后不会再弹。
 */
export default function Onboard({ onDone, onSkip, onToast }) {
  const [step, setStep] = useState(0);

  return (
    <div className="onboard" role="dialog" aria-modal="true" aria-label="设置兴趣标签">
      <div className="onboard__veil" aria-hidden="true" />

      <section className="onboard__card">
        <header className="onboard__head">
          <span className="onboard__step">
            {step === 0 ? '设置 · 第 1 步 / 共 2 步' : '设置 · 第 2 步 / 共 2 步'}
          </span>
          <button className="btn btn--quiet btn--sm" type="button" onClick={onSkip}>
            先跳过
          </button>
        </header>

        {step === 0 ? (
          <>
            <div className="onboard__body">
              <h2 className="onboard__title">先说说你在研究什么</h2>
              <p className="onboard__desc">
                写几个你最近真正在学的词就够了，不用想得很系统。
                同义词（比如「高数」和「微积分」）由系统在后台自动归并，你不用挑标准写法。
              </p>
              <TagSetting embedded onBack={() => {}} onToast={onToast} onOpenRadar={() => {}} />
            </div>
            <footer className="onboard__foot">
              <span className="onboard__hint">至少加一条标签，雷达才有东西可算。</span>
              <button className="btn btn--primary btn--sm" type="button" onClick={() => setStep(1)}>
                下一步
                <span className="arrow" aria-hidden="true">
                  →
                </span>
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="onboard__body">
              <h2 className="onboard__title">这一版的四个入口</h2>
              <p className="onboard__desc">
                标签不是一次性设置，偏好开关也不会设完就藏起来。记住这四个位置就够了。
              </p>

              <ol className="onboard__where">
                <li>
                  <b>顶栏 · ◇ 兴趣标签</b>
                  <span>
                    任何页面都能一步进来改标签。雷达的坐标轴与匹配度都从这里来。
                  </span>
                </li>
                <li>
                  <b>顶栏 · ⚙ 偏好开关</b>
                  <span>
                    蓝牙靠近提醒、是否公开兴趣资料、匹配阈值。关掉之后随时能回来开，
                    不会再出现「找不到入口」。
                  </span>
                </li>
                <li>
                  <b>好友页 · 找同学</b>
                  <span>
                    输入对方的用户名、邮箱或手机号就能搜到人；结果里的联系方式是脱敏的。
                    对方同意后即可一对一私聊。
                  </span>
                </li>
                <li>
                  <b>兴趣雷达 · 匹配与申请</b>
                  <span>
                    按标签重合度从高到低排列，点开某人能看到共同方向，直接发好友申请。
                  </span>
                </li>
              </ol>

              <h3 className="onboard__sub">偏好开关</h3>
              <p className="onboard__desc">
                两个总开关：蓝牙靠近提醒与公开资料。现在就可以设，之后从顶栏改。
              </p>
              <Preferences onToast={onToast} />
            </div>
            <footer className="onboard__foot">
              <span className="onboard__hint">这些设置都会自动保存。</span>
              <button className="btn btn--primary btn--sm" type="button" onClick={onDone}>
                开始使用
                <span className="arrow" aria-hidden="true">
                  →
                </span>
              </button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
