// Simulation control bar (WS2.5 transport controls + WS2.6 input panel).
// Rendered by App.tsx only while in simulation mode. Pure presentation:
// every action goes through the callbacks; the engine lives in engine.ts.

import React from 'react';
import type { DictKey, Lang } from '../domain/i18n';
import type { SimInputs, SimState } from './state';

export interface SimInputMeta {
  /** Input name, e.g. PP1 / X1. */
  name: string;
  /** Numeric (VARIABLE) vs boolean (Pulsador/Interruptor). */
  numeric: boolean;
}

interface Props {
  lang: Lang;
  tr: (k: DictKey) => string;
  state: SimState;
  inputs: SimInputs;
  inputMeta: SimInputMeta[];
  running: boolean;
  speed: number;
  onStart: () => void;
  onStop: () => void;
  onStep: () => void;
  onReset: () => void;
  onExit: () => void;
  onSpeed: (s: number) => void;
  onSetInput: (name: string, value: number) => void;
  onPulse: (name: string, down: boolean) => void;
}

const SPEEDS = [0.5, 1, 2, 5];

export default function SimulationPanel(props: Props) {
  const { tr, state, inputs, inputMeta, running, speed } = props;
  return (
    <div className="sim-bar" role="toolbar" aria-label={tr('simMode')}>
      <span className="sim-badge">{tr('simMode')}</span>

      <div className="sim-group">
        {!running ? (
          <button type="button" className="btn sim-btn" onClick={props.onStart} title={tr('simHint')}>
            ▶ {tr('simStart')}
          </button>
        ) : (
          <button type="button" className="btn sim-btn" onClick={props.onStop}>
            ⏸ {tr('simStop')}
          </button>
        )}
        <button type="button" className="btn sim-btn" onClick={props.onStep} disabled={running}>
          → {tr('simStep')}
        </button>
        <button type="button" className="btn sim-btn" onClick={props.onReset}>
          ↺ {tr('simReset')}
        </button>
        <button type="button" className="btn sim-btn sim-exit" onClick={props.onExit}>
          ✕ {tr('simExit')}
        </button>
      </div>

      <div className="sim-group">
        <span className="sim-label">{tr('simSpeed')}</span>
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            className={`btn sim-speed${speed === s ? ' active' : ''}`}
            onClick={() => props.onSpeed(s)}
          >
            {s}×
          </button>
        ))}
      </div>

      <span className="sim-stat">
        {tr('simActive')}: <strong>{state.activeSteps.size}</strong>
      </span>
      {state.conflicts.length > 0 && (
        <span className="sim-conflict">
          ⚠ {tr('simConflict')} ({state.conflicts.length})
        </span>
      )}

      <span style={{ flex: 1 }} />

      <div className="sim-group sim-inputs">
        <span className="sim-label">{tr('simInputs')}</span>
        {inputMeta.length === 0 && <span className="sim-muted">{tr('simNoInputs')}</span>}
        {inputMeta.map((m) =>
          m.numeric ? (
            <label key={m.name} className="sim-input sim-input-num">
              <span>{m.name}</span>
              <input
                type="number"
                value={inputs[m.name] ?? 0}
                onChange={(e) => props.onSetInput(m.name, Number(e.target.value) || 0)}
              />
            </label>
          ) : (
            <span key={m.name} className="sim-input">
              <span className="sim-input-name">{m.name}</span>
              <button
                type="button"
                className={`btn sim-toggle${inputs[m.name] ? ' active' : ''}`}
                onClick={() => props.onSetInput(m.name, inputs[m.name] ? 0 : 1)}
                title={m.name}
              >
                {(inputs[m.name] ?? 0) !== 0 ? '1' : '0'}
              </button>
              <button
                type="button"
                className="btn sim-pulse"
                title={tr('simPulsador')}
                onPointerDown={() => props.onPulse(m.name, true)}
                onPointerUp={() => props.onPulse(m.name, false)}
                onPointerLeave={() => props.onPulse(m.name, false)}
              >
                ⎋
              </button>
            </span>
          ),
        )}
      </div>
    </div>
  );
}