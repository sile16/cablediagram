import { memo } from 'react';
import type { DeviceBox } from '../../layout/geometry';
import { RU_HEIGHT, type Device, type Face } from '../../model/types';
import type { ImageEntry } from '../../state/store';
import { Faceplate } from './Faceplate';

function PurePlaceholder({ device, box, entry, face }: { device: Device; box: DeviceBox; entry?: ImageEntry; face: Face }) {
  const msg =
    entry?.status === 'error' ? `${device.model.toUpperCase()} — image unavailable (${face})` : `Loading ${device.model.toUpperCase()} ${face} image…`;
  return (
    <g>
      <rect x={0} y={0} width={box.w} height={box.h} rx={8} fill="#2b2f36" />
      <rect x={10} y={10} width={box.w - 20} height={box.h - 20} rx={6} fill="none" stroke="#4a515d" strokeWidth={4} strokeDasharray="20 14" />
      <text x={box.w / 2} y={box.h / 2 + 18} fontSize={54} textAnchor="middle" fill="#c5cbd4" fontFamily="Arial, sans-serif">
        {msg}
      </text>
    </g>
  );
}

export const DeviceView = memo(function DeviceView({
  device,
  box,
  face,
  entry,
  selected,
  dragging,
}: {
  device: Device;
  box: DeviceBox;
  face: Face;
  entry?: ImageEntry;
  selected: boolean;
  dragging: boolean;
}) {
  const showPorts = device.portsFace === face;
  let body: React.ReactNode;
  if (device.kind === 'pure') {
    const img = face === 'rear' ? entry?.rear : entry?.front;
    if (img) {
      // Fit the face image inside the faceplate (front images include bezel ears and run wider than the rear).
      const scale = Math.min((device.heightRu * RU_HEIGHT) / img.height, box.w / img.width);
      const w = img.width * scale;
      const h = img.height * scale;
      body = <image href={img.href} x={(box.w - w) / 2} y={(box.h - h) / 2} width={w} height={h} preserveAspectRatio="none" />;
    } else {
      body = <PurePlaceholder device={device} box={box} entry={entry} face={face} />;
    }
  } else {
    body = <Faceplate modelId={device.model} showPorts={showPorts} />;
  }
  return (
    <g transform={`translate(${box.x},${box.y})`} data-device-id={device.id} style={{ cursor: 'grab' }} opacity={dragging ? 0.45 : 1}>
      {body}
      {/* invisible full-body hit target so clicks between ports select the device */}
      <rect x={0} y={0} width={box.w} height={box.h} fill="transparent" />
      {selected && (
        <rect
          className="no-export"
          x={-12}
          y={-12}
          width={box.w + 24}
          height={box.h + 24}
          rx={12}
          fill="none"
          stroke="#fe5000"
          strokeWidth={3}
          vectorEffect="non-scaling-stroke"
          strokeDasharray="8 5"
        />
      )}
    </g>
  );
});
