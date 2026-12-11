import { useId } from 'react';
import { catalogModel, familiesForRole, familyOf, type CatalogFamily } from '../catalog/devices';
import type { DeviceRole } from '../model/types';
import { Field, Select } from './common';

/**
 * Two-step catalog picker: a generic port layout ("48× SFP + QSFP uplinks"),
 * then its variant (speed, cage or port count) when the family has more than one.
 * Real vendor models with that layout are shown as a hint.
 */
export function ModelPicker({
  role,
  value,
  onChange,
  ariaLabel,
  label = 'Model',
}: {
  role: DeviceRole;
  value: string;
  onChange: (modelId: string) => void;
  /** Accessible name of the family select, e.g. "Data switch model". The variant select appends " option". */
  ariaLabel: string;
  label?: string;
}) {
  const id = useId();
  const current = catalogModel(value);
  const families: CatalogFamily[] = familiesForRole(role);
  const own = familyOf(value);
  // A device on a legacy or other-role model still shows its own family.
  if (own && !families.some((f) => f.family === own.family)) families.unshift(own);
  const family = families.find((f) => f.models.some((m) => m.id === value)) ?? own;
  const heights = (f: CatalogFamily) => [...new Set(f.models.map((m) => m.heightRu))];
  const familyLabel = (f: CatalogFamily) => (/\(\d+U\)$/.test(f.family) || heights(f).length > 1 ? f.family : `${f.family} (${heights(f)[0]}U)`);

  return (
    <>
      <Field label={label} htmlFor={`${id}-family`}>
        <Select
          id={`${id}-family`}
          ariaLabel={ariaLabel}
          value={family?.family ?? ''}
          onChange={(name) => {
            const f = families.find((x) => x.family === name);
            if (f && !f.models.some((m) => m.id === value)) onChange(f.models[0]!.id);
          }}
          options={families.map((f) => ({ value: f.family, label: familyLabel(f) }))}
        />
      </Field>
      {family && family.models.length > 1 && (
        <Field label="Option" htmlFor={`${id}-variant`}>
          <Select
            id={`${id}-variant`}
            ariaLabel={`${ariaLabel} option`}
            value={value}
            onChange={onChange}
            options={family.models.map((m) => ({ value: m.id, label: m.variant }))}
          />
        </Field>
      )}
      {current?.examples && <div className="hint model-examples">e.g. {current.examples}</div>}
    </>
  );
}
