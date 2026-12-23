const test = require('node:test');
const assert = require('node:assert');
const { analizar, comparar, nombreNota } = require('../analisis.js');

const SR = 48000;
let semilla = 1;
const azar = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647 * 2 - 1;

// Melodía sintética: lista de [midi, pulsos]. pulso en segundos.
function cantar(notas, { amp = 0.3, pulso = 0.4, arm = [1, .6, .4, .25], vib = 0, legato = false,
  trans = 0, ruido = 0.0003, antes = 0.3, jitter = 0 } = {}) {
  const largo = notas.reduce((s, n) => s + n[1] * pulso * (1 + jitter), 0);
  const x = new Float32Array(Math.round((antes + largo + 0.4) * SR));
  for (let i = 0; i < x.length; i++) x[i] = ruido * azar();
  let t0 = antes, fase = 0;
  notas.forEach(([midi, pulsos], idx) => {
    const d = pulsos * pulso * (1 + (idx % 2 ? jitter : -jitter));
    const f = 440 * Math.pow(2, (midi + trans - 69) / 12);
    const suena = legato ? d : d * 0.85;
    for (let i = 0; i < Math.round(suena * SR); i++) {
      const t = i / SR;
      fase += 2 * Math.PI * f * (1 + vib * Math.sin(2 * Math.PI * 5.5 * t)) / SR;
      const env = legato ? 1 : Math.min(1, t / 0.03, (suena - t) / 0.04);
      let s = 0;
      arm.forEach((a, k) => { s += a * Math.sin((k + 1) * fase); });
      x[Math.round(t0 * SR) + i] += amp * env * s / 2.3;
    }
    t0 += d;
  });
  return x;
}

// Cumpleaños feliz (primera frase) y escala.
const cumple = [[60, .75], [60, .25], [62, 1], [60, 1], [65, 1], [64, 2]];
const cmp = (a, b, o) => comparar(analizar(a, SR), analizar(b, SR), o);
const tipo = cantar(cumple);
const con = (i, midi, pulsos) => cumple.map((n, j) => j === i ? [midi ?? n[0], pulsos ?? n[1]] : n);
const dice = r => JSON.stringify({ t: r.total, a: r.altura, r: r.ritmo });

test('separa las notas', () => {
  const n = analizar(tipo, SR).notas;
  assert.deepStrictEqual(n.map(x => nombreNota(x.midi)), ['Do4', 'Do4', 'Re4', 'Do4', 'Fa4', 'Mi4']);
});
test('separa notas ligadas y con vibrato', () => {
  const escala = [[60, 1], [62, 1], [64, 1], [65, 1], [67, 2]];
  const n = analizar(cantar(escala, { legato: true, vib: 0.02 }), SR).notas;
  assert.deepStrictEqual(n.map(x => Math.round(x.midi)), [60, 62, 64, 65, 67]);
});
test('más floja, otro timbre, pequeñas imprecisiones: 100 %', () => {
  const r = cmp(tipo, cantar(cumple, { amp: 0.03, arm: [1, .2], vib: 0.012, trans: 0.2, pulso: 0.42, jitter: 0.06, antes: 1 }));
  assert.strictEqual(r.total, 100, dice(r));
});
test('una nota mal: alrededor del 80-90 %', () => {
  const r = cmp(tipo, cantar(con(4, 67)));
  assert.ok(r.total >= 75 && r.total < 92, dice(r));
});
test('falta una nota', () => {
  const r = cmp(tipo, cantar(cumple.slice(0, 5)));
  assert.ok(r.total >= 70 && r.total < 92, dice(r));
});
test('todo más lento o más rápido con las mismas proporciones: 100 %', () => {
  for (const pulso of [0.55, 0.8, 0.32]) {
    const r = cmp(tipo, cantar(cumple, { pulso }), { exigencia: 'estricta' });
    assert.strictEqual(r.total, 100, pulso + ' ' + dice(r));
  }
});
test('ritmo cambiado', () => {
  const r = cmp(tipo, cantar(con(2, null, 2.5)));
  assert.ok(r.altura === 100 && r.ritmo < 90, dice(r));
});
test('en otro tono: penaliza salvo que se acepte', () => {
  const otra = cantar(cumple, { trans: 3 });
  assert.ok(cmp(tipo, otra).total < 30);
  assert.strictEqual(cmp(tipo, otra, { otroTono: true }).total, 100);
});
test('otra melodía', () => {
  const r = cmp(tipo, cantar([[67, 1], [64, 1], [60, 1], [59, 2]]));
  assert.ok(r.total < 30, dice(r));
});
test('el mismo si bemol, una nota sola y más flojo: 100 %', () => {
  const r = cmp(cantar([[58, 4]]), cantar([[58, 3]], { amp: 0.09 }));
  assert.strictEqual(r.total, 100, dice(r));
});
test('silencio y ruido dan errores claros', () => {
  assert.throws(() => analizar(new Float32Array(SR), SR), /No se oye/);
  assert.throws(() => analizar(Float32Array.from({ length: SR }, () => 0.2 * azar()), SR), /ninguna nota/);
});
