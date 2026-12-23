/* Análisis y comparación de melodías. Sin dependencias; vale en navegador y en Node.
   Una melodía es una sucesión de notas, cada una con su altura y su duración.
   Cuentan la altura y el reparto de duraciones: ni el volumen, ni el timbre, ni la velocidad. */
(function (global) {
  'use strict';

  const PASO = 0.01; // segundos entre medidas
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - vr; im[b] = im[a] - vi;
          re[a] += vr; im[a] += vi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
  }

  const mediana = a => {
    if (!a.length) return NaN;
    const s = Array.from(a).sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  // Tono por autocorrelación normalizada (método McLeod).
  function detectarTono(x, sr, tam) {
    const n = x.length, re = new Float64Array(tam), im = new Float64Array(tam);
    for (let i = 0; i < n; i++) re[i] = x[i];
    fft(re, im);
    for (let i = 0; i < tam; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
    fft(re, im); // la potencia es real y par: la FFT directa sirve de inversa
    const tauMax = Math.min(n >> 1, Math.ceil(sr / 60)), tauMin = Math.floor(sr / 2000);
    const nsdf = new Float64Array(tauMax + 2);
    let m = 0;
    for (let i = 0; i < n; i++) m += 2 * x[i] * x[i];
    for (let t = 0; t <= tauMax + 1; t++) {
      if (t > 0) m -= x[t - 1] * x[t - 1] + x[n - t] * x[n - t];
      nsdf[t] = m > 0 ? 2 * (re[t] / tam) / m : 0;
    }
    const picos = [];
    let t = 1;
    while (t <= tauMax && nsdf[t] > 0) t++;
    while (t <= tauMax) {
      while (t <= tauMax && nsdf[t] <= 0) t++;
      let mejor = -1;
      while (t <= tauMax && nsdf[t] > 0) {
        if (nsdf[t] >= nsdf[t - 1] && nsdf[t] >= nsdf[t + 1] && (mejor < 0 || nsdf[t] > nsdf[mejor])) mejor = t;
        t++;
      }
      if (mejor >= tauMin) picos.push(mejor);
    }
    if (!picos.length) return null;
    const max = Math.max(...picos.map(p => nsdf[p]));
    if (max < 0.6) return null; // ruido, susurro, palmada...
    const p = picos.find(q => nsdf[q] >= 0.9 * max);
    const a = nsdf[p - 1], b = nsdf[p], c = nsdf[p + 1], den = a - 2 * b + c;
    return sr / (p + (den ? 0.5 * (a - c) / den : 0));
  }

  // Tono y nivel cada 10 ms.
  function medir(muestras, sr) {
    const tam = sr > 30000 ? 2048 : 1024; // ~43 ms: corto para no emborronar notas rápidas
    const salto = Math.round(sr * PASO), corto = Math.round(sr * 0.02);
    let media = 0;
    for (const v of muestras) media += v;
    media /= muestras.length;
    const x = Float32Array.from(muestras, v => v - media);

    const niveles = [];
    for (let i = 0; i + corto <= x.length; i += salto) {
      let e = 0;
      for (let j = i; j < i + corto; j++) e += x[j] * x[j];
      niveles.push(10 * Math.log10(e / corto + 1e-12));
    }
    const orden = [...niveles].sort((a, b) => a - b);
    const pico = orden[Math.floor(orden.length * 0.98)];
    const suelo = orden[Math.floor(orden.length * 0.05)];
    if (pico < -70) throw new Error('No se oye nada. Revisa el micrófono.');
    // Umbral relativo a la propia grabación, así el volumen absoluto da igual.
    const umbral = Math.max(pico - 30, Math.min(suelo + 8, pico - 12));

    const trozo = new Float64Array(tam);
    const tonos = niveles.map((nivel, f) => {
      if (nivel <= umbral) return NaN;
      const ini = f * salto + (corto >> 1) - (tam >> 1);
      for (let i = 0; i < tam; i++) trozo[i] = x[ini + i] || 0;
      const hz = detectarTono(trozo, sr, tam * 2);
      return hz ? 69 + 12 * Math.log2(hz / 440) : NaN;
    });
    return { niveles, tonos };
  }

  // Corta la grabación en notas: por silencios, por nuevas articulaciones y por saltos de altura.
  function segmentar(niveles, tonos) {
    const n = tonos.length;
    // Bache de volumen: la misma nota repetida ("ta-ta-ta").
    const bache = niveles.map((v, i) => {
      const antes = Math.max(...niveles.slice(Math.max(0, i - 12), i + 1));
      const despues = Math.max(...niveles.slice(i, i + 13));
      return Math.min(antes, despues) - v > 7 && v <= Math.min(...niveles.slice(Math.max(0, i - 2), i + 3));
    });

    // La mediana quita vibrato y fallos sueltos sin redondear los saltos entre notas.
    // No cruza silencios, para no borrar las notas muy cortas.
    const corte = i => isNaN(tonos[i]) || bache[i];
    const suave = tonos.map((v, i) => {
      if (isNaN(v)) return NaN;
      const vecinos = [v];
      for (const paso of [-1, 1])
        for (let j = i + paso, k = 0; k < 7 && j >= 0 && j < n && !corte(j); j += paso, k++) vecinos.push(tonos[j]);
      return mediana(vecinos);
    });

    const tramos = [];
    let actual = null, hueco = 0, fuera = [];
    const cerrar = () => {
      if (actual) tramos.push(actual);
      actual = null; fuera = [];
    };
    const abrir = (i, separada) => { actual = { ini: i, fin: i, valores: [suave[i]], separada }; };
    let separada = true;
    for (let i = 0; i < n; i++) {
      if (isNaN(suave[i]) || bache[i]) {
        if (++hueco >= 3 || bache[i]) { cerrar(); separada = true; }
        continue;
      }
      hueco = 0;
      if (!actual) { abrir(i, separada); separada = false; continue; }
      const centro = mediana(actual.valores.slice(-40));
      if (Math.abs(suave[i] - centro) > 0.65) {
        fuera.push(i);
        if (fuera.length >= 5) {
          const primero = fuera[0];
          cerrar();
          abrir(primero, false);
          for (let j = primero + 1; j <= i; j++) actual.valores.push(suave[j]);
          actual.fin = i;
        }
      } else {
        fuera = [];
        actual.fin = i;
        actual.valores.push(suave[i]);
      }
    }
    cerrar();

    // Descartar deslizamientos y chasquidos, y unir trozos de una misma nota.
    const notas = [];
    for (const t of tramos) {
      if (t.fin - t.ini + 1 < 6) continue;
      // La altura se toma del centro de la nota: los ataques suelen entrar desafinados.
      const q = Math.floor(t.valores.length * 0.15);
      const midi = mediana(t.valores.slice(q, t.valores.length - q));
      const prev = notas[notas.length - 1];
      if (prev && !t.separada && Math.abs(prev.midi - midi) < 0.5) prev.fin = t.fin;
      else notas.push({ ini: t.ini, fin: t.fin, midi });
    }
    return notas;
  }

  function analizar(muestras, sr) {
    if (muestras.length < sr * 0.25) throw new Error('La grabación es demasiado corta.');
    const { niveles, tonos } = medir(muestras, sr);
    const tramos = segmentar(niveles, tonos);
    if (!tramos.length) throw new Error('No distingo ninguna nota. Canta, tararea, silba o toca un instrumento, sin mucho ruido alrededor.');
    const origen = tramos[0].ini;
    const notas = tramos.map((t, i) => {
      const inicio = (t.ini - origen) * PASO, duracion = (t.fin - t.ini + 1) * PASO;
      const siguiente = tramos[i + 1];
      // "Paso" = tiempo hasta la nota siguiente: mide el ritmo mejor que la duración (ligado o picado).
      return { midi: t.midi, inicio, duracion, paso: siguiente ? (siguiente.ini - t.ini) * PASO : duracion };
    });
    const ultima = notas[notas.length - 1];
    let energia = 0, n = 0;
    for (const t of tramos) for (let i = t.ini; i <= t.fin; i++) { energia += niveles[i]; n++; }
    return { notas, duracion: ultima.inicio + ultima.duracion, nivel: energia / n };
  }

  // Dentro del margen de tolerancia: 100. Fuera, cae suavemente.
  const nota = (d, margen, caida) => d <= margen ? 100 : 100 * Math.exp(-Math.pow((d - margen) / caida, 2));

  const EXIGENCIA = { flexible: 1.6, normal: 1, estricta: 0.5 };

  // Empareja las notas de las dos melodías, admitiendo que falten o sobren.
  function emparejar(a, b, desfase) {
    const total = l => l.reduce((s, x) => s + x.paso, 0);
    const ta = total(a), tb = total(b);
    const coste = (p, q) => Math.min(1, Math.abs(q.midi - desfase - p.midi) / 2) +
      0.4 * Math.min(1, Math.abs(Math.log2((q.paso / tb) / (p.paso / ta))));
    const HUECO = 0.8;
    const D = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++) D[i][0] = i * HUECO;
    for (let j = 0; j <= b.length; j++) D[0][j] = j * HUECO;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        D[i][j] = Math.min(D[i - 1][j - 1] + coste(a[i - 1], b[j - 1]), D[i - 1][j] + HUECO, D[i][j - 1] + HUECO);
    const pares = [];
    let i = a.length, j = b.length;
    while (i || j) {
      if (i && j && D[i][j] === D[i - 1][j - 1] + coste(a[i - 1], b[j - 1])) pares.unshift([--i, --j]);
      else if (i && D[i][j] === D[i - 1][j] + HUECO) pares.unshift([--i, null]);
      else pares.unshift([null, --j]);
    }
    return { pares, coste: D[a.length][b.length] };
  }

  function comparar(A, B, opciones) {
    opciones = opciones || {};
    const e = EXIGENCIA[opciones.exigencia || 'normal'];
    const a = A.notas, b = B.notas;

    // Si se admite otro tono, se busca el desplazamiento que mejor encaja.
    let desfase = 0, mejor = emparejar(a, b, 0);
    if (opciones.otroTono) {
      const candidatos = new Set();
      for (const p of a) for (const q of b) candidatos.add(Math.round((q.midi - p.midi) * 10) / 10);
      for (const d of candidatos) {
        const r = emparejar(a, b, d);
        if (r.coste < mejor.coste) { mejor = r; desfase = d; }
      }
      desfase = mediana(mejor.pares.filter(([i, j]) => i !== null && j !== null).map(([i, j]) => b[j].midi - a[i].midi)
        .filter(d => Math.abs(d - desfase) < 1)) || desfase;
    }

    const juntas = mejor.pares.filter(([i, j]) => i !== null && j !== null);
    const unaSola = a.length === 1 && b.length === 1; // una nota suelta no tiene ritmo
    // Cada duración es un porcentaje de su propia melodía (contando las notas emparejadas),
    // así que ir más deprisa o más despacio en todo no es un error.
    const totalA = juntas.reduce((s, [i]) => s + a[i].paso, 0);
    const totalB = juntas.reduce((s, [, j]) => s + b[j].paso, 0);
    const factor = juntas.length ? totalB / totalA : B.duracion / A.duracion; // solo informativo

    let sumaAltura = 0, sumaRitmo = 0;
    const detalle = mejor.pares.map(([i, j]) => {
      const p = i === null ? null : a[i], q = j === null ? null : b[j];
      if (!p || !q) return { p, q, altura: 0, ritmo: null };
      const centesimas = 100 * (q.midi - desfase - p.midi);
      const altura = nota(Math.abs(centesimas), 45 * e, 50);
      const parteA = p.paso / totalA, parteB = q.paso / totalB;
      const ritmo = nota(Math.abs(Math.log2(parteB / parteA)), 0.25 * e, 0.5);
      sumaAltura += altura; sumaRitmo += ritmo;
      return { p, q, altura, ritmo, centesimas, parteA, parteB };
    });
    const altura = sumaAltura / detalle.length; // notas que faltan o sobran cuentan como 0
    const ritmo = juntas.length ? sumaRitmo / juntas.length : 0;
    const total = altura * Math.pow(ritmo / 100, 0.5);
    return {
      total: Math.round(total), altura: Math.round(altura), ritmo: Math.round(ritmo),
      factor, desfase, unaSola, detalle, diferenciaNivel: B.nivel - A.nivel
    };
  }

  const NOMBRES = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
  function nombreNota(midi) {
    const m = Math.round(midi);
    return NOMBRES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  }

  const api = { analizar, comparar, nombreNota };
  if (typeof module !== 'undefined') module.exports = api; else global.Melodias = api;
})(this);
