// Simulation control bar (WS2.5 transport controls + WS2.6 input panel).
// Rendered by App.tsx only while in simulation mode. Pure presentation:
// every action goes through the callbacks; the engine lives in engine.ts.

import React from 'react';
import type { DictKey, Lang } from '../domain/i18n';
import type { SimState } from './state';

interface Props {
  lang: Lang;
  tr: (k: DictKey) => string;
  state: SimState;
  running: boolean;
  speed: number;
  onStart: () => void;
  onStop: () => void;
  onStep: () => void;
  onReset: () => void;
  onExit: () => void;
  onSpeed: (s: number) => void;
}

const SPEEDS = [0.5, 1, 2, 5];

export default function SimulationPanel(props: Props) {
  const { tr, state, running, speed } = props;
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
    </div>
  );
}