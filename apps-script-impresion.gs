/*
 * Taller Gary — "puente" del módulo Impresión / Sublimación.
 * Hace dos cosas:
 *  1) Guarda en tu Google Drive los listados de impresión y el Stock taller (archivo taller_gary_impresion.json),
 *     para verlos igual en el iPhone, el iPad y el Mac.
 *  2) Entiende lo que dictas, usando la IA gratis de Google (Gemini). La clave de Gemini
 *     queda guardada SOLO aquí, en las propiedades de este script (nunca en la página).
 *
 * CÓMO INSTALARLO (una sola vez, en el computador):
 *  1) Abre https://script.google.com y crea un proyecto nuevo. Borra lo que trae y pega este archivo completo.
 *  2) Arriba elige la función "instalar" y aprieta ▶ Ejecutar. Acepta los permisos
 *     (si dice "app no verificada": Configuración avanzada → Ir al proyecto).
 *  3) ⚙️ Configuración del proyecto → al final "Propiedades del script" → Agregar propiedad:
 *       Propiedad: GEMINI_API_KEY     Valor: tu clave de Gemini (aistudio.google.com/apikey)
 *  4) Implementar → Nueva implementación → ⚙️ Aplicación web.
 *       Ejecutar como: Yo   ·   Quién tiene acceso: Cualquier usuario   →  Implementar.
 *  5) Copia la URL que termina en /exec y pégala en la app del taller, en Impresión → ⚙️ Conexión.
 *
 * PARA ACTUALIZAR (mismo link, no se pierde nada): pega el código nuevo encima, guarda, y en
 * Implementar → Administrar implementaciones → ✏️ → Versión: "Nueva versión" → Implementar.
 */
const VERSION = 4;   // 4: también guarda el Stock taller

const ARCHIVO = 'taller_gary_impresion.json';
const MODELOS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite'];

function instalar() {
  archivo_();
  Logger.log('Listo. Ahora agrega GEMINI_API_KEY en Propiedades del script e implementa como Aplicación web.');
}

function archivo_() {
  const it = DriveApp.getFilesByName(ARCHIVO);
  if (it.hasNext()) return it.next();
  return DriveApp.createFile(ARCHIVO, JSON.stringify({ listados: {}, tiempos: {}, stock: {} }), 'application/json');
}

function leer_() {
  try {
    const d = JSON.parse(archivo_().getBlob().getDataAsString() || '{}');
    d.listados = d.listados || {}; d.tiempos = d.tiempos || {}; d.stock = d.stock || {};
    return d;
  } catch (e) {
    return { listados: {}, tiempos: {}, stock: {} };
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const d = leer_();
  d.ia = !!PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  d.version = VERSION;
  return json_(d);
}

function doPost(e) {
  let b = {};
  try { b = JSON.parse((e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ error: 'json' }); }
  if (b.accion === 'ia') return json_(ia_(b));
  if (b.accion === 'guardar') {
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const d = leer_();
      fusionar_(d, b.datos || {});
      archivo_().setContent(JSON.stringify(d));
      d.ia = !!PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
      return json_(d);
    } finally {
      lock.releaseLock();
    }
  }
  return json_({ error: 'accion' });
}

// Cada listado (y cada medición de tiempo) se queda con su versión más nueva (campo t).
function fusionar_(d, n) {
  ['listados', 'tiempos', 'stock'].forEach(function (k) {
    const src = n[k] || {};
    Object.keys(src).forEach(function (id) {
      const a = d[k][id], x = src[id];
      if (!x) return;
      if (!a || (x.t || 0) >= (a.t || 0)) d[k][id] = x;
    });
  });
}

function ia_(b) {
  const clave = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!clave) return { error: 'falta_clave' };
  // La página manda el texto y, si hablaste, el audio grabado (la IA lo escucha y lo transcribe ella misma).
  const partes = [{ text: String(b.texto || '') }];
  if (b.audio && b.audio.data) partes.push({ inlineData: { mimeType: String(b.audio.mime || 'audio/mp4'), data: String(b.audio.data) } });
  const cuerpo = {
    systemInstruction: { parts: [{ text: String(b.sistema || '') }] },
    contents: [{ role: 'user', parts: partes }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
  };
  let ultimo = '';
  const props = PropertiesService.getScriptProperties();
  const guardado = props.getProperty('MODELO_OK');
  const lista = (guardado ? [guardado] : []).concat(MODELOS);
  // Si Google retiró esos modelos, busca solo los que tu clave tiene disponibles hoy.
  try {
    const lm = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + clave, { muteHttpExceptions: true });
    if (lm.getResponseCode() === 200) {
      (JSON.parse(lm.getContentText()).models || []).forEach(function (m) {
        const n = String(m.name || '').replace('models/', '');
        if (/flash/.test(n) && !/image|tts|live|audio|thinking|exp/.test(n) && (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0 && lista.indexOf(n) < 0) lista.push(n);
      });
    }
  } catch (err) {}
  for (let i = 0; i < lista.length && i < 10; i++) {
    const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + lista[i] + ':generateContent?key=' + clave, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(cuerpo), muteHttpExceptions: true
    });
    if (r.getResponseCode() === 200) {
      try {
        const j = JSON.parse(r.getContentText());
        const partes = (((j.candidates || [])[0] || {}).content || {}).parts || [];
        if (lista[i] !== guardado) props.setProperty('MODELO_OK', lista[i]);
        return { texto: partes.map(function (p) { return p.text || ''; }).join(''), modelo: lista[i] };
      } catch (err) { ultimo = 'respuesta rara'; }
    } else {
      ultimo = 'HTTP ' + r.getResponseCode() + ' (' + lista[i] + '): ' + r.getContentText().slice(0, 160);
    }
  }
  return { error: 'ia', detalle: ultimo };
}
