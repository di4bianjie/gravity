/**
 * 兴趣雷达图（SVG，坐标轴 = 归一后的标准标签）
 *
 * 为什么不用三维：这个图要「读数值」，不是「看效果」。
 * 平面 SVG 能精确对齐网格、标签与数值，也方便键盘和读屏。
 *
 * 布局：4–8 条轴。轴数不是 3/6/9 时，用均分角度，不追求正多边形好看。
 */

const SIZE = 320;
const CX = SIZE / 2;
const CY = SIZE / 2;
const R = 118;
const RINGS = [0.25, 0.5, 0.75, 1];

function pointAt(index, total, radius) {
  // 从正上方开始顺时针：cos 用 -90° 起点，读起来和常见的雷达图一致
  const angle = (Math.PI * 2 * index) / total - Math.PI / 2;
  return [CX + Math.cos(angle) * radius, CY + Math.sin(angle) * radius];
}

export default function TagRadar({ dims = [], compare = null, height = 320 }) {
  if (!dims.length) {
    return (
      <div className="tagradar tagradar--empty" style={{ height }}>
        <p>还没有归一后的标签。先去「兴趣标签」页添加几条。</p>
      </div>
    );
  }

  const total = dims.length;
  const polygon = (values) =>
    values
      .map((v, i) => pointAt(i, total, Math.max(0.02, v) * R).join(','))
      .join(' ');

  const mine = dims.map((d) => d.value);
  const theirs = compare ? dims.map((d) => compare[d.id] || 0) : null;

  return (
    <div className="tagradar" style={{ height }}>
      {/* 高度必须写成像素：父级是 grid + center，百分比高度在这里解析不出确定值，
          SVG 就会按宽度撑成正方形，一路压到下面的文字上。 */}
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="img"
        aria-label="标准化标签分布"
        style={{ height, width: 'auto', maxWidth: '100%' }}
      >
        {/* 网格：四层同心多边形 */}
        {RINGS.map((ring) => (
          <polygon
            key={ring}
            points={polygon(dims.map(() => ring))}
            className="tagradar__ring"
          />
        ))}

        {/* 轴线 */}
        {dims.map((d, i) => {
          const [x, y] = pointAt(i, total, R);
          return <line key={d.id} x1={CX} y1={CY} x2={x} y2={y} className="tagradar__axis" />;
        })}

        {/* 对比用户（匹配列表里选中谁就叠谁） */}
        {theirs ? (
          <polygon points={polygon(theirs)} className="tagradar__other" fill="none" />
        ) : null}

        {/* 自己 */}
        <polygon points={polygon(mine)} className="tagradar__area" />

        {dims.map((d, i) => {
          const [x, y] = pointAt(i, total, d.value * R);
          return <circle key={d.id} cx={x} cy={y} r={2.6} className="tagradar__dot" />;
        })}

        {/* 轴标签 + 数值 */}
        {dims.map((d, i) => {
          const [x, y] = pointAt(i, total, R + 26);
          const anchor = Math.abs(x - CX) < 8 ? 'middle' : x > CX ? 'start' : 'end';
          return (
            <g key={d.id}>
              <text x={x} y={y} textAnchor={anchor} className="tagradar__label">
                {d.label}
              </text>
              <text x={x} y={y + 13} textAnchor={anchor} className="tagradar__value">
                {d.value.toFixed(2)}
              </text>
            </g>
          );
        })}
      </svg>

      {theirs ? (
        <p className="tagradar__legend">
          <span className="tagradar__key tagradar__key--mine" /> 我
          <span className="tagradar__key tagradar__key--other" /> 对方
        </p>
      ) : null}
    </div>
  );
}
