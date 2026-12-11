import { memo } from 'react';
import { RAIL_WIDTH, type RackGeometry } from '../../layout/geometry';
import { RU_HEIGHT } from '../../model/types';

/** Rack rails with U numbers, empty-space shading and collapsed-run breaks. */
export const RackFrame = memo(function RackFrame({
  rackId,
  geo,
  rackName,
  face,
  heightRu,
}: {
  rackId: string;
  geo: RackGeometry;
  rackName: string;
  face: string;
  heightRu: number;
}) {
  const left = geo.rackLeft - RAIL_WIDTH;
  const right = geo.rackRight;
  const top = geo.top;
  const bottom = geo.bottom;
  return (
    <g>
      <g data-rack-id={rackId} style={{ cursor: 'pointer' }}>
        <text
          x={(geo.rackLeft + geo.rackRight) / 2}
          y={top - 70}
          fontSize={78}
          fontWeight={700}
          textAnchor="middle"
          fill="#1b2230"
          fontFamily="Arial, sans-serif"
        >
          {rackName}
        </text>
        <text
          x={(geo.rackLeft + geo.rackRight) / 2}
          y={top - 18}
          fontSize={44}
          textAnchor="middle"
          fill="#5f6b7d"
          fontFamily="Arial, sans-serif"
          letterSpacing={6}
        >
          {face === 'rear' ? 'REAR VIEW' : 'FRONT VIEW'} · {heightRu}U
        </text>
      </g>
      {/* rack opening background */}
      <rect x={geo.rackLeft} y={top} width={geo.rackRight - geo.rackLeft} height={bottom - top} fill="#e4e7ec" />
      {geo.slots.map((s, i) =>
        s.kind === 'empty' ? (
          <g key={i}>
            {Array.from({ length: s.topRu - s.bottomRu + 1 }, (_, k) => (
              <rect
                key={k}
                x={geo.rackLeft + 8}
                y={s.y + k * RU_HEIGHT + 6}
                width={geo.rackRight - geo.rackLeft - 16}
                height={RU_HEIGHT - 12}
                rx={6}
                fill="#f6f7f9"
                stroke="#d5d9e0"
                strokeWidth={3}
                strokeDasharray="14 10"
              />
            ))}
          </g>
        ) : s.kind === 'break' ? (
          <g key={i}>
            <rect
              x={geo.rackLeft + 8}
              y={s.y + 6}
              width={geo.rackRight - geo.rackLeft - 16}
              height={s.h - 12}
              rx={6}
              fill="#f6f7f9"
              stroke="#d5d9e0"
              strokeWidth={3}
              strokeDasharray="14 10"
            />
            <path
              d={`M${geo.rackLeft - RAIL_WIDTH - 20},${s.y + s.h * 0.38} l60,-24 l60,48 l60,-24 M${geo.rackLeft - RAIL_WIDTH - 20},${s.y + s.h * 0.62} l60,-24 l60,48 l60,-24`}
              stroke="#9aa3b2"
              strokeWidth={6}
              fill="none"
            />
            <text x={(geo.rackLeft + geo.rackRight) / 2} y={s.y + s.h / 2 + 16} fontSize={46} textAnchor="middle" fill="#8a94a6" fontFamily="Arial, sans-serif">
              U{s.bottomRu}–U{s.topRu} empty ({s.topRu - s.bottomRu + 1}U)
            </text>
          </g>
        ) : null,
      )}
      {/* rails */}
      {[left, right].map((x) => (
        <g key={x}>
          <rect x={x} y={top} width={RAIL_WIDTH} height={bottom - top} fill="#3b414b" />
          <rect x={x + 18} y={top} width={RAIL_WIDTH - 36} height={bottom - top} fill="#4a515d" />
        </g>
      ))}
      {geo.ruMarks.map((m) => (
        <g key={m.ru}>
          <line x1={left} x2={left + RAIL_WIDTH} y1={m.y + RU_HEIGHT / 2} y2={m.y + RU_HEIGHT / 2} stroke="#2a2f37" strokeWidth={2} />
          <line x1={right} x2={right + RAIL_WIDTH} y1={m.y + RU_HEIGHT / 2} y2={m.y + RU_HEIGHT / 2} stroke="#2a2f37" strokeWidth={2} />
          <text x={left + RAIL_WIDTH / 2} y={m.y + 15} fontSize={46} textAnchor="middle" fill="#e8ebf0" fontFamily="Arial, sans-serif" fontWeight={600}>
            {m.ru}
          </text>
          <text x={right + RAIL_WIDTH / 2} y={m.y + 15} fontSize={46} textAnchor="middle" fill="#e8ebf0" fontFamily="Arial, sans-serif" fontWeight={600}>
            {m.ru}
          </text>
        </g>
      ))}
    </g>
  );
});
