(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const MAXIMO = 30; // segundos
  const ondas = [null, null];
  const secciones = [...document.querySelectorAll('.melodia')];
  const barra = $('#barra');
  let ctx = null, grabacion = null, sonando = null;

  const color = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const reloj = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

  function avisar(texto) {
    const a = $('#aviso');
    a.textContent = texto || '';
    a.hidden = !texto;
    if (texto) a.scrollIntoView({ block: 'nearest' });
  }

  function audio() {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function preparar(canvas) {
    const d = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = w * d; canvas.height = h * d;
    const g = canvas.getContext('2d');
    g.scale(d, d);
    return [g, w, h];
  }

  /* ---------- tarjetas ---------- */

  function pintarSeccion(n) {
    const hueco = secciones[n].querySelector('.hueco'), o = ondas[n];
    hueco.textContent = '';
    if (!o) {
      const nodo = $('#t-boton').content.cloneNode(true);
      nodo.querySelector('span').textContent = n === 0 ? 'Introducir melodía tipo' : 'Introducir melodía a comparar';
      prepararBoton(nodo.querySelector('button'), n);
      nodo.querySelector('input').onchange = e => {
        const archivo = e.target.files[0];
        if (!archivo || grabacion) return;
        avisar('');
        audio();
        procesar(n, archivo);
      };
      hueco.append(nodo);
      return;
    }
    hueco.innerHTML = '<div class="mensaje"><button type="button" class="play" aria-label="Escuchar">▶</button><canvas></canvas></div>' +
      '<div class="pie"><span></span><button type="button">Grabar otra vez</button></div>';
    hueco.querySelector('.play').onclick = e => reproducir(o, e.currentTarget);
    hueco.querySelector('.pie button').onclick = () => {
      parar();
      ondas[n] = null;
      pintarSeccion(n);
      mostrarResultado();
    };
    const r = o.analisis;
    const notas = o.analisis.notas;
    hueco.querySelector('.pie span').textContent = reloj(Math.max(1, o.analisis.duracion)) + ' · ' +
      (notas.length === 1 ? '1 nota: ' : notas.length + ' notas: ') +
      notas.slice(0, 12).map(x => Melodias.nombreNota(x.midi)).join(' ') + (notas.length > 12 ? ' …' : '') +
      (o.saturada ? ' · ⚠ saturada: aléjate del micro' : '') +
      (o.recortada ? ' · solo se usa el primer minuto' : '');
    dibujarMensaje(hueco.querySelector('canvas'), o.buffer.getChannelData(0), color(n ? '--b' : '--a'));
  }

  function dibujarMensaje(canvas, datos, tinta) {
    const [g, w, h] = preparar(canvas);
    const n = Math.max(1, Math.floor(w / 4)), paso = Math.max(1, Math.floor(datos.length / n));
    const alturas = [];
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let j = i * paso; j < (i + 1) * paso && j < datos.length; j++) m = Math.max(m, Math.abs(datos[j]));
      alturas.push(m);
    }
    const tope = Math.max(...alturas) || 1;
    g.fillStyle = tinta;
    alturas.forEach((a, i) => {
      const alto = Math.max(2, a / tope * h);
      g.fillRect(i * 4, (h - alto) / 2, 2, alto);
    });
  }

  function parar() {
    if (sonando) { sonando.onended(); sonando.stop(); }
  }

  function reproducir(o, boton) {
    const era = sonando && sonando.boton === boton;
    parar();
    if (era) return;
    const fuente = audio().createBufferSource();
    fuente.buffer = o.buffer;
    fuente.connect(ctx.destination);
    fuente.boton = boton;
    fuente.onended = () => { boton.textContent = '▶'; if (sonando === fuente) sonando = null; };
    sonando = fuente;
    boton.textContent = '■';
    fuente.start();
  }

  /* ---------- grabación al estilo mensaje de voz ---------- */

  function prepararBoton(boton, n) {
    let origen = null;
    boton.addEventListener('contextmenu', e => e.preventDefault());
    boton.addEventListener('pointerdown', e => {
      if (e.button !== 0 || grabacion) return;
      boton.setPointerCapture(e.pointerId);
      origen = { x: e.clientX, y: e.clientY };
      empezar(n);
    });
    boton.addEventListener('pointermove', e => {
      const g = grabacion;
      if (!g || !origen || g.fija) return;
      if (e.clientX - origen.x < -90) { origen = null; terminar(false); }
      else if (e.clientY - origen.y < -70) fijar();
    });
    const soltar = () => {
      const g = grabacion;
      origen = null;
      if (!g || g.fija) return;
      // Un toque corto (o soltar mientras se pide permiso) deja la grabación fija.
      if (!g.grabador || performance.now() - g.t0 < 500) fijar(); else terminar(true);
    };
    boton.addEventListener('pointerup', soltar);
    boton.addEventListener('pointercancel', soltar);
    // Teclado.
    boton.addEventListener('click', e => { if (e.detail === 0 && !grabacion) { empezar(n); fijar(); } });
  }

  function fijar() {
    if (!grabacion) return;
    grabacion.fija = true;
    barra.classList.add('fija');
  }

  async function empezar(n) {
    avisar('');
    parar();
    const g = grabacion = { n, fija: false, trozos: [] };
    barra.classList.remove('fija');
    barra.hidden = false;
    $('#tiempo').textContent = '0:00';
    preparar($('#vivo'));
    try {
      if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('sin-soporte');
      audio();
      // Sin filtros del sistema: deforman el sonido e igualan volúmenes.
      g.flujo = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      if (grabacion !== g) return soltarMicro(g);
      g.grabador = new MediaRecorder(g.flujo, { audioBitsPerSecond: 128000 });
      g.grabador.ondataavailable = e => g.trozos.push(e.data);
      g.grabador.start();
      g.t0 = performance.now();
      g.entrada = ctx.createMediaStreamSource(g.flujo);
      const medidor = ctx.createAnalyser();
      medidor.fftSize = 2048;
      g.entrada.connect(medidor);
      animar(g, medidor);
    } catch (e) {
      if (grabacion !== g) return;
      grabacion = null;
      barra.hidden = true;
      soltarMicro(g);
      avisar(e.message === 'sin-soporte' ? 'Este navegador no permite grabar. Prueba con Chrome, Safari o Firefox actualizados.'
        : e.name === 'NotAllowedError' ? 'Has denegado el micrófono. Actívalo en los permisos de la página y vuelve a intentarlo.'
        : 'No se ha podido usar el micrófono: ' + e.message);
    }
  }

  function animar(g, medidor) {
    const datos = new Float32Array(medidor.fftSize), barras = [];
    const [lienzo, w, h] = preparar($('#vivo'));
    let ultima = 0;
    (function paso(ahora) {
      if (grabacion !== g) return;
      const s = (performance.now() - g.t0) / 1000;
      $('#tiempo').textContent = reloj(s);
      if (ahora - ultima > 60 || !ultima) {
        ultima = ahora || 0;
        medidor.getFloatTimeDomainData(datos);
        let m = 0;
        for (const v of datos) m = Math.max(m, Math.abs(v));
        barras.push(Math.sqrt(m));
        lienzo.clearRect(0, 0, w, h);
        lienzo.fillStyle = color('--suave');
        barras.slice(-Math.floor(w / 4)).forEach((a, i) => {
          const alto = Math.max(2, Math.min(1, a) * h);
          lienzo.fillRect(i * 4, (h - alto) / 2, 2, alto);
        });
      }
      if (s >= MAXIMO) terminar(true); else requestAnimationFrame(paso);
    })(0);
  }

  function soltarMicro(g) {
    if (g.entrada) g.entrada.disconnect();
    if (g.flujo) g.flujo.getTracks().forEach(t => t.stop());
  }

  function terminar(enviar) {
    const g = grabacion;
    if (!g) return;
    grabacion = null;
    barra.hidden = true;
    if (!g.grabador) return soltarMicro(g);
    g.grabador.onstop = async () => {
      soltarMicro(g);
      if (enviar) procesar(g.n, new Blob(g.trozos, { type: g.grabador.mimeType }));
    };
    g.grabador.stop();
  }

  // Vale para lo grabado y para lo subido.
  async function procesar(n, blob) {
    parar();
    const hueco = secciones[n].querySelector('.hueco');
    hueco.innerHTML = '<p class="nota">Analizando…</p>';
    try {
      let buffer;
      try {
        buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      } catch (e) {
        throw new Error('Este navegador no sabe leer ese audio. Prueba con un MP3, M4A o WAV.');
      }
      const tope = 60 * buffer.sampleRate, recortada = buffer.length > tope;
      if (recortada) {
        const corto = ctx.createBuffer(1, tope, buffer.sampleRate);
        corto.getChannelData(0).set(buffer.getChannelData(0).subarray(0, tope));
        buffer = corto;
      }
      await new Promise(r => setTimeout(r, 30));
      const datos = buffer.getChannelData(0);
      let recortadas = 0;
      for (const v of datos) if (Math.abs(v) > 0.985) recortadas++;
      ondas[n] = { buffer, recortada, analisis: Melodias.analizar(datos, buffer.sampleRate), saturada: recortadas > datos.length * 0.001 };
    } catch (e) {
      avisar(e.message);
    }
    pintarSeccion(n);
    mostrarResultado();
  }

  $('#enviar').onclick = () => terminar(true);
  $('#borrar').onclick = () => terminar(false);
  document.addEventListener('visibilitychange', () => { if (document.hidden) terminar(false); });

  /* ---------- resultado ---------- */

  function mostrarResultado() {
    const [a, b] = ondas.map(o => o && o.analisis);
    secciones[1].hidden = !a && !b;
    $('#resultado').hidden = !(a && b);
    if (!a || !b) return;
    const r = Melodias.comparar(a, b, { exigencia: $('#exigencia').value, otroTono: $('#otro-tono').checked });
    $('#total').textContent = r.total;
    $('#veredicto').textContent = r.total >= 97 ? 'Es la misma melodía.' : r.total >= 80 ? 'Muy parecida a la melodía tipo.'
      : r.total >= 50 ? 'Se parece, con diferencias claras.' : r.total >= 20 ? 'Bastante distinta.' : 'No se parece.';

    const semitonos = Math.round(r.desfase * 10) / 10;
    const rapidez = Math.round((1 / r.factor - 1) * 100);
    const partes = [
      ['Altura', r.altura, Math.abs(semitonos) >= 0.5
        ? 'Cantada ' + Math.abs(semitonos).toLocaleString('es') + ' semitonos más ' + (semitonos > 0 ? 'aguda' : 'grave') + '; no se penaliza.'
        : 'Si cada nota es la que toca. Las que faltan o sobran cuentan como fallo.'],
      ['Ritmo', r.ritmo, r.unaSola ? 'Con una sola nota no hay ritmo que comparar.' : 'Si las notas largas y cortas guardan la misma proporción.'],
      ['Tempo', r.tempo, r.unaSola ? 'Con una sola nota no hay tempo que comparar.'
        : Math.abs(rapidez) < 5 ? 'Prácticamente la misma velocidad.'
        : 'Un ' + Math.abs(rapidez) + ' % más ' + (rapidez > 0 ? 'rápida' : 'lenta') + ' que la melodía tipo.']
    ];
    const lista = $('#partes');
    lista.textContent = '';
    for (const [nombre, valor, texto] of partes) {
      const li = document.createElement('li');
      li.innerHTML = '<div class="cab"><span></span><span></span></div><div class="pista"><i></i></div><small></small>';
      const [t, v] = li.querySelectorAll('.cab span');
      t.textContent = nombre; v.textContent = valor + ' %';
      li.querySelector('i').style.width = valor + '%';
      li.querySelector('small').textContent = texto;
      lista.append(li);
    }

    const d = Math.round(r.diferenciaNivel);
    $('#nivel').textContent = (Math.abs(d) < 1 ? '' : 'La segunda suena ' + Math.abs(d) + ' dB más ' + (d > 0 ? 'fuerte' : 'floja') + '. ') +
      'El volumen no cuenta en la nota.';

    dibujarPartitura($('#g-notas'), a, b, r);
    const cuerpo = $('#tabla tbody');
    cuerpo.textContent = '';
    r.detalle.forEach((x, i) => {
      const celdas = [i + 1,
        x.p ? Melodias.nombreNota(x.p.midi) : '—',
        x.q ? Melodias.nombreNota(x.q.midi) : '—',
        !x.p ? 'sobra' : !x.q ? 'falta' : x.altura >= 90 ? '✓' : Math.round(Math.abs(x.centesimas)) / 100 + (x.centesimas > 0 ? ' semit. alta' : ' semit. baja'),
        !x.p || !x.q ? '' : x.ritmo >= 90 ? '✓' : x.duracion > 1 ? 'larga' : 'corta'];
      const tr = document.createElement('tr');
      for (const c of celdas) {
        const td = document.createElement('td');
        td.textContent = String(c).replace('.', ',');
        tr.append(td);
      }
      cuerpo.append(tr);
    });
  }

  // Cada nota es una barra: a lo ancho el tiempo, a lo alto la altura.
  function dibujarPartitura(canvas, a, b, r) {
    const [g, w, h] = preparar(canvas);
    const bNotas = b.notas.map(x => ({ midi: x.midi - r.desfase, inicio: x.inicio, duracion: x.duracion }));
    const todas = a.notas.concat(bNotas);
    const min = Math.min(...todas.map(x => x.midi)) - 1.5, max = Math.max(...todas.map(x => x.midi)) + 1.5;
    const largo = Math.max(a.duracion, b.duracion);
    const y = m => h - (m - min) / (max - min) * h;
    g.font = '11px system-ui';
    const cada = Math.max(1, Math.ceil((max - min) / 10));
    for (let m = Math.ceil(min); m < max; m += cada) {
      g.fillStyle = color('--linea');
      g.fillRect(34, y(m), w - 34, 1);
      g.fillStyle = color('--suave');
      g.fillText(Melodias.nombreNota(m), 0, y(m) + 4);
    }
    [a.notas, bNotas].forEach((notas, n) => {
      g.fillStyle = color(n ? '--b' : '--a');
      const alto = n ? 6 : 12; // la tipo, más gruesa, para que se vea debajo
      for (const x of notas)
        g.fillRect(34 + x.inicio / largo * (w - 34), y(x.midi) - alto / 2, Math.max(2, x.duracion / largo * (w - 34)), alto);
    });
  }

  $('#exigencia').onchange = $('#otro-tono').onchange = mostrarResultado;
  let ancho = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === ancho || grabacion) return;
    ancho = innerWidth;
    ondas.forEach((o, n) => { if (o) pintarSeccion(n); });
    mostrarResultado();
  });

  pintarSeccion(0);
  pintarSeccion(1);
})();
