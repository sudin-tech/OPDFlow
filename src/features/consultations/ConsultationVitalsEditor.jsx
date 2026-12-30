// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { VITAL_PRESETS, newCustomVitalRow, vitalKeyLabel } from './consultation-utils.js';

const CUSTOM_TYPE_OPTIONS = [
  { value: 'number', label: 'Number' },
  { value: 'text', label: 'Text' },
  { value: 'boolean', label: 'Yes / No' },
];

function CustomValueControl({ row, disabled, onChange }) {
  if (row.type === 'boolean') {
    return (
      <NativeSelect
        id={`vital-${row.id}-value`}
        value={row.value === 'true' ? 'true' : row.value === 'false' ? 'false' : ''}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        <option value="">Choose…</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </NativeSelect>
    );
  }
  return (
    <Input
      id={`vital-${row.id}-value`}
      type={row.type === 'number' ? 'number' : 'text'}
      inputMode={row.type === 'number' ? 'decimal' : undefined}
      step={row.type === 'number' ? 'any' : undefined}
      value={row.value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={row.type === 'number' ? undefined : 120}
      disabled={disabled}
      placeholder={row.type === 'number' ? 'Value' : 'Value'}
    />
  );
}

/**
 * Structured vitals editor: fixed clinical presets plus up to 40 total entries
 * using custom keys accepted by the consultation API.
 */
export function ConsultationVitalsEditor({ vitalsForm, errors = {}, onChange, disabled = false }) {
  const customRows = vitalsForm.custom || [];

  function updatePreset(key, value) {
    onChange({
      ...vitalsForm,
      presets: { ...vitalsForm.presets, [key]: value },
    });
  }

  function updateCustomRow(id, field, value) {
    onChange({
      ...vitalsForm,
      custom: customRows.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    });
  }

  function addCustomRow() {
    if (customRows.length >= 40) return;
    onChange({ ...vitalsForm, custom: [...customRows, newCustomVitalRow()] });
  }

  function removeCustomRow(id) {
    onChange({ ...vitalsForm, custom: customRows.filter((row) => row.id !== id) });
  }

  return (
    <fieldset className="flex flex-col gap-4" disabled={disabled}>
      <legend className="text-body-sm font-semibold text-text">Vitals</legend>
      {errors.vitals ? (
        <p role="alert" className="text-body-sm font-medium text-danger-strong">
          {errors.vitals}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {VITAL_PRESETS.map((preset) => (
          <Field
            key={preset.key}
            id={`vital-${preset.key}`}
            label={preset.label}
            helper={preset.unit ? `Unit: ${preset.unit}` : undefined}
            error={errors[`vitals.${preset.key}`]}
          >
            <Input
              id={`vital-${preset.key}`}
              type="number"
              inputMode="decimal"
              step="any"
              value={vitalsForm.presets?.[preset.key] ?? ''}
              onChange={(event) => updatePreset(preset.key, event.target.value)}
              disabled={disabled}
            />
          </Field>
        ))}
      </div>

      {customRows.length > 0 ? (
        <div className="flex flex-col gap-3 rounded-md border border-border px-4 py-3">
          <p className="text-label font-semibold text-text-muted">Custom vitals</p>
          <ol className="flex flex-col gap-4">
            {customRows.map((row, index) => (
              <li key={row.id} className="grid gap-4 sm:grid-cols-[1fr_10rem_1fr_auto] sm:items-start">
                <Field
                  id={`vital-${row.id}-key`}
                  label={`Custom vital ${index + 1} name`}
                  error={errors[`vitals.${row.id}.key`]}
                >
                  <Input
                    id={`vital-${row.id}-key`}
                    value={row.key}
                    onChange={(event) => updateCustomRow(row.id, 'key', event.target.value)}
                    maxLength={40}
                    placeholder="e.g. bloodGlucose"
                    disabled={disabled}
                  />
                </Field>
                <Field id={`vital-${row.id}-type`} label={`Custom vital ${index + 1} type`}>
                  <NativeSelect
                    id={`vital-${row.id}-type`}
                    value={row.type}
                    onChange={(event) => updateCustomRow(row.id, 'type', event.target.value)}
                    disabled={disabled}
                  >
                    {CUSTOM_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field
                  id={`vital-${row.id}-value`}
                  label={`Custom vital ${index + 1} value`}
                  error={errors[`vitals.${row.id}.value`]}
                >
                  <CustomValueControl
                    row={row}
                    disabled={disabled}
                    onChange={(value) => updateCustomRow(row.id, 'value', value)}
                  />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="sm:mt-6"
                  onClick={() => removeCustomRow(row.id)}
                  disabled={disabled}
                  aria-label={`Remove custom vital ${index + 1}${row.key ? `, ${vitalKeyLabel(row.key)}` : ''}`}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={addCustomRow}
          disabled={disabled || customRows.length >= 40}
        >
          <Plus aria-hidden="true" className="size-4" />
          Add custom vital
        </Button>
        {customRows.length === 0 ? (
          <span className="text-label text-text-muted">
            Preset fields cover common vitals; add a custom vital for any other measurement.
          </span>
        ) : null}
      </div>
    </fieldset>
  );
}
