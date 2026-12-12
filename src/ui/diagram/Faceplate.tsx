import { memo } from 'react';
import { CAGE_SIZE, EAR_WIDTH, catalogModel, layoutCatalogModel, type CatalogLayout, type CatalogModel } from '../../catalog/devices';
import { RU_HEIGHT, type PortDef } from '../../model/types';

const layoutCache = new Map<string, CatalogLayout>();
function layoutOf(m: CatalogModel): CatalogLayout {
  let l = layoutCache.get(m.id);
  if (!l) {
    l = layoutCatalogModel(m);
    layoutCache.set(m.id, l);
  }
  return l;
}

function Ears({ w, h }: { w: number; h: number }) {
  const holes = (x: number) =>
    Array.from({ length: Math.max(1, Math.round(h / RU_HEIGHT)) }, (_, i) => {
      const cy = i * RU_HEIGHT + RU_HEIGHT / 2;
      return (
        <g key={`${x}-${i}`}>
          <rect x={x - 16} y={cy - 70} width={32} height={22} rx={11} fill="#14171c" />
          <rect x={x - 16} y={cy + 48} width={32} height={22} rx={11} fill="#14171c" />
        </g>
      );
    });
  return (
    <g>
      <rect x={0} y={0} width={EAR_WIDTH} height={h} fill="#3a3f47" />
      <rect x={w - EAR_WIDTH} y={0} width={EAR_WIDTH} height={h} fill="#3a3f47" />
      {holes(EAR_WIDTH / 2)}
      {holes(w - EAR_WIDTH / 2)}
    </g>
  );
}

function Cage({ p }: { p: PortDef }) {
  const { w, h } = CAGE_SIZE[p.cage];
  const x = p.x - w / 2;
  const y = p.y - h / 2;
  const flip = p.row === 'bottom';
  switch (p.cage) {
    case 'rj45': {
      const tabW = w * 0.38;
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={3} fill="#c9ced6" />
          <rect x={x + 5} y={y + 5} width={w - 10} height={h - 10} rx={2} fill="#121418" />
          <rect x={p.x - tabW / 2} y={flip ? y + h - 5 - 12 : y + 5} width={tabW} height={12} fill="#c9ced6" />
          <rect x={x + 8} y={flip ? y + 8 : y + h - 14} width={10} height={6} fill="#3bd16f" opacity={0.85} />
          <rect x={x + w - 18} y={flip ? y + 8 : y + h - 14} width={10} height={6} fill="#f0b429" opacity={0.85} />
        </g>
      );
    }
    case 'sfp':
    case 'qsfp':
    case 'qsfpdd':
    case 'osfp':
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={2} fill="#aeb6c1" />
          <rect x={x + 5} y={y + 6} width={w - 10} height={h - 12} rx={1.5} fill="#16191e" />
          {(p.cage === 'qsfpdd' || p.cage === 'osfp') && <rect x={x + 5} y={p.y - 1.5} width={w - 10} height={3} fill="#454c57" />}
          <rect x={p.x - 5} y={flip ? y + h - 4 : y} width={10} height={4} fill={p.protocol === 'fc' ? '#2f6fdb' : '#3bd16f'} opacity={0.8} />
        </g>
      );
    case 'lc':
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={4} fill="#26a0b8" />
          <rect x={x + 8} y={y + 10} width={w / 2 - 12} height={h - 20} rx={3} fill="#0e2a31" />
          <rect x={p.x + 4} y={y + 10} width={w / 2 - 12} height={h - 20} rx={3} fill="#0e2a31" />
        </g>
      );
    case 'mpo':
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={3} fill="#3d7bd9" />
          <rect x={x + 10} y={y + 9} width={w - 20} height={h - 18} rx={2} fill="#0c1b33" />
          <rect x={p.x - 6} y={y + 2} width={12} height={6} fill="#0c1b33" />
        </g>
      );
    default:
      return <rect x={x} y={y} width={w} height={h} rx={3} fill="#6b7280" />;
  }
}

function PortNumbers({ layout }: { layout: CatalogLayout }) {
  const out: React.ReactNode[] = [];
  for (const s of layout.sections) {
    const rows = s.section.rows;
    s.ports.forEach((p, i) => {
      const row = i % rows;
      const { h } = CAGE_SIZE[p.cage];
      if (row !== 0 && row !== rows - 1) return;
      const top = row === 0;
      const n = i + 1;
      if (s.ports.length > 24 && n % 2 === (top ? 0 : 1) && rows === 1) return;
      out.push(
        <text key={p.id} x={p.x} y={top ? p.y - h / 2 - 7 : p.y + h / 2 + 19} fontSize={17} fill="#c5cbd4" textAnchor="middle" fontFamily="Arial, sans-serif">
          {p.name.replace(/^.*\//, '').replace(/^P0?/, '')}
        </text>,
      );
    });
    if (s.section.label) {
      out.push(
        <text
          key={`${s.x0}-label`}
          x={(s.x0 + s.x1) / 2}
          y={layout.height - 12}
          fontSize={16}
          fill="#8f98a6"
          textAnchor="middle"
          fontFamily="Arial, sans-serif"
          letterSpacing={2}
        >
          {s.section.label.toUpperCase()}
        </text>,
      );
    }
  }
  return <g>{out}</g>;
}

function PortFace({ m, layout }: { m: CatalogModel; layout: CatalogLayout }) {
  const { width: w, height: h } = layout;
  const isPanel = m.roles.includes('patch');
  return (
    <g>
      <rect x={0} y={0} width={w} height={h} rx={6} fill={isPanel ? '#2a2e35' : '#23272e'} />
      <rect x={EAR_WIDTH} y={4} width={w - 2 * EAR_WIDTH} height={h - 8} rx={3} fill={isPanel ? '#30353d' : '#2b3038'} />
      <Ears w={w} h={h} />
      {layout.oob && (
        <g>
          <text x={layout.oob.x} y={20} fontSize={15} fill="#8f98a6" fontFamily="Arial, sans-serif" letterSpacing={1}>
            MGMT
          </text>
          <rect x={layout.oob.console.x - 36} y={layout.oob.console.y - 26} width={72} height={52} rx={3} fill="#c9ced6" />
          <rect x={layout.oob.console.x - 30} y={layout.oob.console.y - 20} width={60} height={40} rx={2} fill="#1d3557" />
          <text x={layout.oob.console.x + 44} y={layout.oob.console.y + 6} fontSize={14} fill="#8f98a6" fontFamily="Arial, sans-serif">
            CON
          </text>
          {[0, 1, 2].map((i) => (
            <circle key={i} cx={layout.oob!.x + 112} cy={h / 2 - 40 + i * 30} r={6} fill={i === 0 ? '#3bd16f' : '#4a525e'} />
          ))}
        </g>
      )}
      <PortNumbers layout={layout} />
      {layout.ports.map((p) => (
        <Cage key={p.id} p={p} />
      ))}
    </g>
  );
}

function BackFace({ m, layout }: { m: CatalogModel; layout: CatalogLayout }) {
  const { width: w, height: h } = layout;
  if (m.roles.includes('patch')) {
    // Rear of a patch panel: cable management bar.
    return (
      <g>
        <rect x={0} y={0} width={w} height={h} rx={6} fill="#2a2e35" />
        <Ears w={w} h={h} />
        {Array.from({ length: 5 }, (_, i) => (
          <rect key={i} x={EAR_WIDTH + 30} y={30 + i * ((h - 60) / 5)} width={w - 2 * EAR_WIDTH - 60} height={14} rx={7} fill="#3b414b" />
        ))}
      </g>
    );
  }
  const inner = w - 2 * EAR_WIDTH;
  const psuW = 330;
  const fanW = 200;
  const fans = Array.from({ length: m.fans }, (_, i) => EAR_WIDTH + 40 + i * (fanW + 24));
  const psus = Array.from({ length: m.psus }, (_, i) => w - EAR_WIDTH - 40 - (i + 1) * psuW - i * 24);
  const ph = Math.min(h - 40, 200);
  return (
    <g>
      <rect x={0} y={0} width={w} height={h} rx={6} fill="#23272e" />
      <rect x={EAR_WIDTH} y={4} width={inner} height={h - 8} rx={3} fill="#2b3038" />
      <Ears w={w} h={h} />
      {fans.map((x, i) => (
        <g key={`f${i}`}>
          <rect x={x} y={(h - ph) / 2} width={fanW} height={ph} rx={6} fill="#1b1e23" stroke="#4a525e" strokeWidth={3} />
          <circle cx={x + fanW / 2} cy={h / 2} r={ph * 0.36} fill="none" stroke="#4a525e" strokeWidth={4} />
          <circle cx={x + fanW / 2} cy={h / 2} r={ph * 0.2} fill="none" stroke="#4a525e" strokeWidth={4} />
          <circle cx={x + fanW - 18} cy={(h - ph) / 2 + 16} r={5} fill="#3bd16f" />
        </g>
      ))}
      {psus.map((x, i) => (
        <g key={`p${i}`}>
          <rect x={x} y={(h - ph) / 2} width={psuW} height={ph} rx={6} fill="#1b1e23" stroke="#4a525e" strokeWidth={3} />
          {Array.from({ length: 8 }, (_, k) => (
            <rect key={k} x={x + 20 + k * 22} y={(h - ph) / 2 + 20} width={10} height={ph - 40} rx={4} fill="#30353d" />
          ))}
          <rect x={x + psuW - 90} y={h / 2 - 28} width={56} height={56} rx={6} fill="#0f1114" stroke="#555d69" strokeWidth={3} />
          <circle cx={x + psuW - 22} cy={(h - ph) / 2 + 16} r={5} fill="#3bd16f" />
        </g>
      ))}
      <text x={w / 2} y={h - 14} fontSize={16} fill="#8f98a6" textAnchor="middle" fontFamily="Arial, sans-serif" letterSpacing={2}>
        REAR (PSU / FANS)
      </text>
    </g>
  );
}

/** Front of a generic server: a row of 2.5-inch drive bays per U, and a control panel at the right. */
function ServerFront({ layout }: { layout: CatalogLayout }) {
  const { width: w, height: h } = layout;
  const rows = Math.round(h / RU_HEIGHT);
  const panelW = 220;
  const bayW = 118;
  const gap = 10;
  const x0 = EAR_WIDTH + 24;
  const n = Math.floor((w - 2 * EAR_WIDTH - 48 - panelW + gap) / (bayW + gap));
  const bayH = RU_HEIGHT - 50;
  return (
    <g>
      <rect x={0} y={0} width={w} height={h} rx={6} fill="#23272e" />
      <rect x={EAR_WIDTH} y={4} width={w - 2 * EAR_WIDTH} height={h - 8} rx={3} fill="#2b3038" />
      <Ears w={w} h={h} />
      {Array.from({ length: rows }, (_, r) =>
        Array.from({ length: n }, (_, i) => {
          const x = x0 + i * (bayW + gap);
          const y = r * RU_HEIGHT + 25;
          return (
            <g key={`${r}-${i}`}>
              <rect x={x} y={y} width={bayW} height={bayH} rx={4} fill="#1b1e23" stroke="#4a525e" strokeWidth={2} />
              <rect x={x + 10} y={y + bayH - 26} width={bayW - 20} height={12} rx={4} fill="#3b414b" />
              <circle cx={x + bayW - 14} cy={y + 14} r={4} fill="#3bd16f" />
            </g>
          );
        }),
      )}
      <rect x={w - EAR_WIDTH - 24 - panelW} y={25} width={panelW} height={h - 50} rx={6} fill="#1b1e23" />
      <circle cx={w - EAR_WIDTH - 24 - 40} cy={h / 2} r={16} fill="none" stroke="#3bd16f" strokeWidth={4} />
      <text x={w - EAR_WIDTH - 24 - panelW + 20} y={h / 2 + 8} fontSize={22} fill="#8f98a6" fontFamily="Arial, sans-serif" letterSpacing={2}>
        SERVER
      </text>
    </g>
  );
}

/** A finger-duct horizontal cable manager, the same from both faces. */
function ManagerFace({ layout }: { layout: CatalogLayout }) {
  const { width: w, height: h } = layout;
  const pitch = 78;
  const fingerW = 30;
  const n = Math.floor((w - 2 * EAR_WIDTH - 40) / pitch);
  const x0 = (w - (n - 1) * pitch - fingerW) / 2;
  return (
    <g>
      <rect x={0} y={0} width={w} height={h} rx={6} fill="#1d2025" />
      <Ears w={w} h={h} />
      {/* The duct floor shows between the fingers. */}
      <rect x={EAR_WIDTH + 6} y={h / 2 - 10} width={w - 2 * EAR_WIDTH - 12} height={20} rx={4} fill="#2b3038" />
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={x0 + i * pitch} y={14} width={fingerW} height={h - 28} rx={10} fill="#3b414b" stroke="#4a525e" strokeWidth={2} />
      ))}
    </g>
  );
}

/** Procedural faceplate for a catalog device in device-local coordinates. */
export const Faceplate = memo(function Faceplate({ modelId, showPorts }: { modelId: string; showPorts: boolean }) {
  const m = catalogModel(modelId);
  if (!m) return null;
  if (m.cableManager) return <ManagerFace layout={layoutOf(m)} />;
  if (m.roles.includes('server') && !showPorts) return <ServerFront layout={layoutOf(m)} />;
  const layout = layoutOf(m);
  return showPorts ? <PortFace m={m} layout={layout} /> : <BackFace m={m} layout={layout} />;
});
