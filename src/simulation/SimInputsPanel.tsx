// Live variable view for the I/O dock (simulation inputs with their live
// state). Rendered inside the left symbols column while simulating, instead
// of in the simulation transport bar.

import React from 'react';
import type { DictKey, Lang } from '../domain/i18n';
import type { SimInputs } from './state';

export interface SimInputMeta {
  /** Input name, e.g. PP1 / C1 / X1. */
  name: string;
  /** Numeric (VARIABLE) vs boolean (Pulsador/Interruptor). */
  numeric: boolean;
}

interface Props {
  lang: Lang;
  tr: (k: DictKey) => string;
  inputs: SimInputs;
  inputMeta: SimInputMeta[];
  onSetInput: (name: string, value: number) => void;
  onPulse: (name: string, down: boolean) => void;
}

export default function SimInputsPanel({ tr, inputs, inputMeta, onSetInput, onPulse }: Props) {
  return (
    <div className="sim-inputs-panel">
      <div className="sim-inputs-head">
        <span className="sim-label">{tr('simInputs')}</span>
        <span className="sim-muted" style={{ fontSize: 11 }}>
          {tr('simMode')}
        </span>
      </div>
      <div className="sim-inputs-body">
        {inputMeta.length === 0 && <p className="sim-muted sim-inputs-empty">{tr('simNoInputs')}</p>}
        {inputMeta.map((m) =>
          m.numeric ? (
            <label key={m.name} className="sim-input-row">
              <span className="sim-input-name">{m.name}</span>
              <input
                className="sim-input-num"
                type="number"
                value={inputs[m.name] ?? 0}
                onChange={(e) => onSetInput(m.name, Number(e.target.value) || 0)}
              />
            </label>
          ) : (
            <div key={m.name} className="sim-input-row">
              <span className="sim-input-name">{m.name}</span>
              <button
                type="button"
                className={`btn sim-toggle${inputs[m.name] ? ' active' : ''}`}
                onClick={() => onSetInput(m.name, inputs[m.name] ? 0 : 1)}
                title={m.name}
              >
                {(inputs[m.name] ?? 0) !== 0 ? '1' : '0'}
              </button>
              <button
                type="button"
                className="btn sim-pulse"
                title={tr('simPulsador')}
                onPointerDown={() => onPulse(m.name, true)}
                onPointerUp={() => onPulse(m.name, false)}
                onPointerLeave={() => onPulse(m.name, false)}
              >
                ⎋
              </button>
            </div>
          ),
        )}
      </div>
    </div>
  );
}