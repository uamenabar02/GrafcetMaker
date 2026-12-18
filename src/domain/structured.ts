// Structured condition/action rows for transitions and actions.
//
// A transition can carry `conditions: ConditionRow[]` and an action can carry
// `actions: ActionRow[]`. The editor renders them as Symbol + State rows in
// their own section; Comment (`data.comment`) and action name (`data.label`)
// stay independent fields. The simulator evaluates transition rows directly
// and actions drive live values from their rows. Legacy files are untouched.

export type ConditionOp = 'AND' | 'OR';

export interface ConditionRow {
  symbol: string;
  state: string;
  /** Connector to the previous row (defaults to AND). Ignored on the first row. */
  op?: ConditionOp;
}

export interface ActionRow {
  symbol: string;
  state: string;
}

const COMPARATOR_RE = /^(>=|<=|==|!=|<>|=|>|<)/;

/** One transition condition term, e.g. `PD1 = 1`, `X1 > 50`, `B1 ↑`. */
export function conditionRowTerm(row: ConditionRow): string {
  const sym = String(row?.symbol ?? '').trim();
  if (!sym) return '';
  const state = String(row?.state ?? '').trim();
  if (!state) return sym;
  if (state === '↑' || state === '↓' || COMPARATOR_RE.test(state)) return `${sym} ${state}`;
  return `${sym} = ${state}`;
}

/** Transition rows → readable condition expression for `data.comment`. */
export function conditionsToText(rows: ConditionRow[] | null | undefined): string {
  const usable = (rows || []).filter((r) => String(r?.symbol ?? '').trim());
  return usable
    .map((r, i) => {
      const term = conditionRowTerm(r);
      if (i === 0) return term;
      return `${r.op === 'OR' ? 'OR' : 'AND'} ${term}`;
    })
    .join(' ');
}

/** Common state hints offered in the Symbol/State datalist inputs. */
export const STATE_SUGGESTIONS = ['1', '0', '↑', '↓', '> 0', '< 0'];
