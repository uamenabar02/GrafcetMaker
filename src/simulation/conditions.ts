// GRAFCET transition-condition parser + evaluator (pure, no DOM).
//
// Grammars accepted (case-insensitive keywords):
//   I1                      identifier (truthy when its input != 0)
//   NO PP1 / NOT PP1        negation (PP1 == 0 → true)
//   I1 AND I2              logical AND
//   I1 OR I2               logical OR
//   I1 XOR I2              logical XOR
//   (NOT PP1) AND PP2      parentheses
//   X1 > 50 / X2 == 10 / X1 >= 5 / X1 <> 3   numeric comparisons
//   1                      bare number → truthy (transition numbers scan as true)
//   YES/TRUE/VRAI          literal true; NO ALONE/FALSE/FAUX literal false
//
// Unknown identifiers evaluate to 0 (false), so natural-language phrases like
// "C2 - VERTICAL IS UP" simply never fire instead of throwing — exactly what
// the user's real diagrams mix formal/natural conditions expect. Empty text
// means "always true".

export type Cond =
  | { t: 'lit'; v: boolean }
  | { t: 'ident'; name: string }
  | { t: 'not'; a: Cond }
  | { t: 'and'; a: Cond; b: Cond }
  | { t: 'or'; a: Cond; b: Cond }
  | { t: 'xor'; a: Cond; b: Cond }
  | { t: 'cmp'; name: string; op: '>' | '>=' | '<' | '<=' | '==' | '!='; value: number };

const KEYWORDS = new Set(['AND', 'OR', 'XOR', 'NOT', 'NO', 'YES', 'TRUE', 'FALSE', 'VRAI', 'FAUX']);

/** True when an identifier looks like a PLC tag / input (C1, PD1, X1, B2_1) —
 *  it gates the evolution. Pure words (AT, HOME, UP, MOVE…) are descriptive
 *  text inside a natural-language receptivity, not inputs: they are neutral. */
export const isTagIdent = (name: string) => /[0-9_]/.test(name);

type Tok =
  | { k: 'ident'; s: string }
  | { k: 'num'; v: number }
  | { k: 'op'; s: string }
  | { k: '('; }
  | { k: ')'; };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  const re = /\s*(>=|<=|==|!=|<>|>|<|=|\(|\)|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const s = m[1];
    if (/^\d/.test(s)) toks.push({ k: 'num', v: parseFloat(s) });
    else if (s === '(') toks.push({ k: '(' });
    else if (s === ')') toks.push({ k: ')' });
    else if (/^[<>=]/.test(s)) toks.push({ k: 'op', s });
    else toks.push({ k: 'ident', s: s.toUpperCase() });
  }
  return toks;
}

class Parser {
  private i = 0;
  constructor(private toks: Tok[]) {}

  private peek(): Tok | undefined {
    return this.toks[this.i];
  }
  private next(): Tok | undefined {
    return this.toks[this.i++];
  }

  parse(): Cond {
    const c = this.parseOr();
    return c;
  }

  private parseOr(): Cond {
    let a = this.parseXor();
    while (this.peek()?.k === 'ident' && (this.peek() as any).s === 'OR') {
      this.next();
      a = { t: 'or', a, b: this.parseXor() };
    }
    return a;
  }

  private parseXor(): Cond {
    let a = this.parseAnd();
    while (this.peek()?.k === 'ident' && (this.peek() as any).s === 'XOR') {
      this.next();
      a = { t: 'xor', a, b: this.parseAnd() };
    }
    return a;
  }

  private parseAnd(): Cond {
    let a = this.parseNot();
    for (;;) {
      const p = this.peek();
      // explicit AND
      if (p?.k === 'ident' && p.s === 'AND') {
        this.next();
        a = { t: 'and', a, b: this.parseNot() };
        continue;
      }
      // implicit AND by juxtaposition: "C2 VERTICAL IS UP", "C1 C3 AT HOME".
      // An operand starts on ident / number / '(' — everything except the
      // non-operand keywords (OR/XOR/YES/TRUE/…). NOT/NO count as operands
      // (negated factors), so "C1 NO PP2" reads as C1 AND NOT PP2.
      const operand =
        p != null &&
        (p.k === 'num' ||
          p.k === '(' ||
          (p.k === 'ident' && (!KEYWORDS.has(p.s) || p.s === 'NOT' || p.s === 'NO')));
      if (operand) {
        a = { t: 'and', a, b: this.parseNot() };
        continue;
      }
      break;
    }
    return a;
  }

  private parseNot(): Cond {
    const p = this.peek();
    if (p?.k === 'ident' && (p.s === 'NOT' || p.s === 'NO')) {
      this.next();
      // "NO" alone (no operand) is the literal false keyword in ES diagrams;
      // "NO <ident>" is a negation. Only treat NO as literal when it is the
      // last token or followed by another keyword/paren-less operator.
      const nxt = this.peek();
      const negation = nxt && (nxt.k === 'ident' || nxt.k === '(');
      if (negation) return { t: 'not', a: this.parseNot() };
      return { t: 'lit', v: false };
    }
    return this.parseAtom();
  }

  private parseAtom(): Cond {
    const t = this.next();
    if (!t) return { t: 'lit', v: true }; // trailing garbage — treat as true, never throw
    if (t.k === '(') {
      const c = this.parseOr();
      if (this.peek()?.k === ')') this.next();
      return c;
    }
    if (t.k === 'num') return { t: 'lit', v: t.v !== 0 };
    if (t.k === 'ident') {
      if (t.s === 'YES' || t.s === 'TRUE' || t.s === 'VRAI') return { t: 'lit', v: true };
      if (t.s === 'FALSE' || t.s === 'FAUX') return { t: 'lit', v: false };
      // comparison?
      if (this.peek()?.k === 'op') {
        const op = (this.next() as any).s;
        const v = this.peek();
        if (v?.k === 'num') {
          this.next();
          const norm: any = op === '<>' || op === '!=' ? '!=' : op === '=' ? '==' : op;
          return { t: 'cmp', name: t.s, op: norm, value: (v as any).v };
        }
      }
      return { t: 'ident', name: t.s };
    }
    return { t: 'lit', v: true };
  }
}

/** Parse a condition string. Always returns a valid AST (never throws). */
export function parseCondition(text: string): Cond | null {
  const src = String(text ?? '').trim();
  if (!src) return null; // null = unconditional
  // Unbalanced parentheses: the diagram validator already flags this
  // (badCondition) — the engine treats it as "never fires" instead of
  // splicing a wrong-but-plausible reading.
  let depth = 0;
  for (const ch of src) {
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth < 0) return { t: 'lit', v: false };
    }
  }
  if (depth !== 0) return { t: 'lit', v: false };
  try {
    return new Parser(tokenize(src)).parse();
  } catch {
    return { t: 'lit', v: false }; // malformed → never fires (safe)
  }
}

/** Collect the input names a condition references (WS2.6 input panel).
 *  Only tag-like identifiers (C1, PD1…) are listed — descriptive words of a
 *  natural-language receptivity are not driveable inputs.
 *  `numeric` is true when the name appears inside a numeric comparison. */
export function collectInputs(c: Cond | null, acc = new Map<string, boolean>()): Map<string, boolean> {
  if (!c) return acc;
  switch (c.t) {
    case 'ident':
      if (isTagIdent(c.name) && !acc.has(c.name)) acc.set(c.name, false);
      break;
    case 'cmp':
      acc.set(c.name, true);
      break;
    case 'not':
      collectInputs(c.a, acc);
      break;
    case 'and':
    case 'or':
    case 'xor':
      collectInputs(c.a, acc);
      collectInputs(c.b, acc);
      break;
  }
  return acc;
}

/** Evaluate an AST against input values.
 *  Tag-like identifiers (C1, PD1, X1) read their input value (missing = 0).
 *  Pure descriptive words (AT, HOME, UP…) are neutral — true — so a
 *  natural-language receptivity like "C1 AND C3 AT HOME" evaluates as C1 AND C3. */
export function evalCond(c: Cond | null, inputs: Record<string, number>): boolean {
  if (!c) return true;
  switch (c.t) {
    case 'lit':
      return c.v;
    case 'ident': {
      if (!isTagIdent(c.name)) return true; // descriptive word — neutral
      const v = inputs[c.name.toUpperCase()];
      return (typeof v === 'number' ? v : 0) !== 0;
    }
    case 'not':
      return !evalCond(c.a, inputs);
    case 'and':
      return evalCond(c.a, inputs) && evalCond(c.b, inputs);
    case 'or':
      return evalCond(c.a, inputs) || evalCond(c.b, inputs);
    case 'xor':
      return evalCond(c.a, inputs) !== evalCond(c.b, inputs);
    case 'cmp': {
      const v = inputs[c.name.toUpperCase()];
      const x = typeof v === 'number' ? v : 0;
      switch (c.op) {
        case '>':
          return x > c.value;
        case '>=':
          return x >= c.value;
        case '<':
          return x < c.value;
        case '<=':
          return x <= c.value;
        case '==':
          return x === c.value;
        case '!=':
          return x !== c.value;
      }
    }
  }
}