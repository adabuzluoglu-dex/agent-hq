// A small, safe calculator for agents: exact arithmetic without running code.
//   "1250 * 12 * 1.18"            numbers, + - * / ^ ( )
//   "price = 1499; price * 15%"   variables, % means "per cent" (15% = 0.15)
//   "round(sqrt(2), 4)"           functions: see FUNCTIONS
// Statements are separated by ";" or new lines; each result is reported.

const FUNCTIONS = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc,
  exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10, log2: Math.log2,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  pow: (a, b) => a ** b,
  mod: (a, b) => a % b,
  round: (x, digits = 0) => {
    const f = 10 ** Math.max(0, Math.min(12, Math.trunc(digits)));
    return Math.round(x * f) / f;
  },
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  sum: (...a) => a.reduce((s, v) => s + v, 0),
  avg: (...a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN),
  mean: (...a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN),
};
const CONSTANTS = { pi: Math.PI, e: Math.E };
const MAX_INPUT = 4000;

function tokenize(src) {
  const tokens = [];
  const re = /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[-+*/^%(),=!;\n]))/gy;
  let m;
  let at = 0;
  while (at < src.length) {
    re.lastIndex = at;
    m = re.exec(src);
    if (!m || m.index !== at) {
      if (/^\s+$/.test(src.slice(at))) break;
      throw new Error(`Unexpected "${src.slice(at).trim()[0]}"`);
    }
    at = re.lastIndex;
    if (m[1] !== undefined) tokens.push({ type: 'num', value: Number(m[1]) });
    else if (m[2] !== undefined) tokens.push({ type: 'id', value: m[2].toLowerCase() });
    else tokens.push({ type: 'op', value: m[3] === '**' ? '^' : m[3] });
  }
  return tokens;
}

function factorial(n) {
  if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error('Factorial needs a whole number from 0 to 170');
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function parse(tokens, vars) {
  let i = 0;
  const peek = () => tokens[i];
  const isOp = (v) => tokens[i]?.type === 'op' && tokens[i].value === v;
  const expect = (v) => {
    if (!isOp(v)) throw new Error(`Expected "${v}"`);
    i++;
  };

  function primary() {
    const t = peek();
    if (!t) throw new Error('The expression ends too early');
    if (t.type === 'num') {
      i++;
      return t.value;
    }
    if (t.type === 'id') {
      i++;
      if (isOp('(')) {
        const fn = FUNCTIONS[t.value];
        if (!fn) throw new Error(`Unknown function "${t.value}"`);
        i++;
        const args = [];
        if (!isOp(')')) {
          args.push(expr());
          while (isOp(',')) {
            i++;
            args.push(expr());
          }
        }
        expect(')');
        return fn(...args);
      }
      if (t.value in vars) return vars[t.value];
      if (t.value in CONSTANTS) return CONSTANTS[t.value];
      throw new Error(`Unknown name "${t.value}"`);
    }
    if (isOp('(')) {
      i++;
      const v = expr();
      expect(')');
      return v;
    }
    throw new Error(`Unexpected "${t.value}"`);
  }

  function postfix() {
    let v = primary();
    for (;;) {
      if (isOp('%')) {
        i++;
        v /= 100;
      } else if (isOp('!')) {
        i++;
        v = factorial(v);
      } else return v;
    }
  }

  function power() {
    const base = postfix();
    if (isOp('^')) {
      i++;
      return base ** unary(); // right-associative: 2^3^2 = 2^9
    }
    return base;
  }

  function unary() {
    if (isOp('-')) {
      i++;
      return -unary();
    }
    if (isOp('+')) {
      i++;
      return unary();
    }
    return power();
  }

  function term() {
    let v = unary();
    while (isOp('*') || isOp('/')) {
      const op = tokens[i++].value;
      const r = unary();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }

  function expr() {
    let v = term();
    while (isOp('+') || isOp('-')) {
      const op = tokens[i++].value;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }

  const v = expr();
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i].value}"`);
  return v;
}

function format(n) {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? 'not a number' : n > 0 ? 'infinity' : '-infinity';
  const clean = Number(n.toPrecision(12)); // hides float noise like 0.30000000000000004
  return Math.abs(clean) >= 1e21 || (clean !== 0 && Math.abs(clean) < 1e-9) ? clean.toExponential(8) : String(clean);
}

export function calculate(src) {
  const text = String(src || '');
  if (text.length > MAX_INPUT) throw new Error(`The input is too long (max ${MAX_INPUT} characters)`);
  const vars = {};
  const lines = [];
  for (const raw of text.split(/[;\n]/)) {
    const stmt = raw.trim();
    if (!stmt) continue;
    const assign = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*(.+)$/);
    const name = assign?.[1].toLowerCase();
    if (name && (name in FUNCTIONS || name in CONSTANTS)) throw new Error(`"${name}" is a built-in name; pick another variable name`);
    const value = parse(tokenize(assign ? assign[2] : stmt), vars);
    if (name) vars[name] = value;
    lines.push(`${stmt} = ${format(value)}`);
    if (lines.length > 60) throw new Error('Too many statements (max 60)');
  }
  if (!lines.length) throw new Error('Nothing to calculate');
  return lines.join('\n');
}
