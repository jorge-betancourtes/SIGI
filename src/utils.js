// Utilidades compartidas por los módulos

// '' / espacios -> null (para guardar en la base)
export const limpiar = (v) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};

// Minúsculas y sin acentos, para búsquedas
export const normalizar = (s) =>
  String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

// '1,500.5' o '1500,5' -> número (NaN si no es válido)
export const aNumero = (v) => Number(String(v).trim().replace(',', '.'));

// Cada módulo define solo los códigos de Postgres que le importan
export const crearMensajeError = (mensajes = {}) => (error) =>
  mensajes[error?.code] ?? 'No se pudo guardar. Intenta de nuevo.';

// Estado y método del toast; se usa como `...conAviso()` dentro de Alpine.data
export const conAviso = (ms = 3000) => ({
  aviso: '',
  _avisoTimer: null,
  avisar(mensaje) {
    this.aviso = mensaje;
    clearTimeout(this._avisoTimer);
    this._avisoTimer = setTimeout(() => { this.aviso = ''; }, ms);
  },
});

// ---------- Fechas (siempre hora local, formato 'YYYY-MM-DD') ----------

export const aISO = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const deISO = (s) => {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const hoyISO = () => aISO(new Date());

export const sumarDias = (iso, n) => {
  const d = deISO(iso);
  d.setDate(d.getDate() + n);
  return aISO(d);
};

// '2026-12-17' -> '17/12/2026' (o con opciones de toLocaleDateString)
export const formatoFecha = (iso, opciones) =>
  iso ? deISO(iso).toLocaleDateString('es-MX', opciones) : '';

// 1500 -> '$1,500.00'
export const formatoMoneda = (v) =>
  Number(v).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

// ---------- Monto en letras (para recibos) ----------

const UNIDADES = [
  'cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete',
  'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés',
  'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const DECENAS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const CENTENAS = [
  '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos',
  'seiscientos', 'setecientos', 'ochocientos', 'novecientos',
];

// 1..999
function menorAMil(n) {
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100);
  const r = n % 100;
  const partes = [];
  if (c) partes.push(CENTENAS[c]);
  if (r) {
    if (r < 30) partes.push(UNIDADES[r]);
    else {
      const d = Math.floor(r / 10);
      const u = r % 10;
      partes.push(u ? `${DECENAS[d]} y ${UNIDADES[u]}` : DECENAS[d]);
    }
  }
  return partes.join(' ');
}

// 'uno' -> 'un', 'veintiuno' -> 'veintiún' (antes de "mil", "millones" y "pesos")
const apocope = (t) => t.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un');

// 0..999,999,999
function enteroALetras(n) {
  if (n === 0) return 'cero';
  const millones = Math.floor(n / 1e6);
  const miles = Math.floor((n % 1e6) / 1e3);
  const resto = n % 1e3;
  const partes = [];
  if (millones) partes.push(millones === 1 ? 'un millón' : `${apocope(menorAMil(millones))} millones`);
  if (miles) partes.push(miles === 1 ? 'mil' : `${apocope(menorAMil(miles))} mil`);
  if (resto) partes.push(menorAMil(resto));
  return partes.join(' ');
}

// 1500.5 -> '(MIL QUINIENTOS PESOS 50/100 M.N.)'
export function montoEnLetras(monto) {
  const centavosTotales = Math.round(Number(monto) * 100);
  if (!Number.isFinite(centavosTotales) || centavosTotales < 0 || centavosTotales >= 1e11) return '';
  const entero = Math.floor(centavosTotales / 100);
  const centavos = String(centavosTotales % 100).padStart(2, '0');
  let texto = apocope(enteroALetras(entero));
  const redondo = entero >= 1e6 && entero % 1e6 === 0;
  texto += redondo ? ' de pesos' : entero === 1 ? ' peso' : ' pesos';
  return `(${texto.toUpperCase()} ${centavos}/100 M.N.)`;
}

// ---------- Periodos y fechas ----------

export const inicioDeMes = (iso) => `${String(iso).slice(0, 7)}-01`;

export const finDeMes = (iso) => {
  const d = deISO(iso);
  return aISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};

// Primer día del mes que queda `n` meses antes o después
export const sumarMeses = (iso, n) => {
  const d = deISO(iso);
  return aISO(new Date(d.getFullYear(), d.getMonth() + n, 1));
};

// Días entre dos fechas, contando ambos extremos
export const diasEntre = (desde, hasta) => Math.round((deISO(hasta) - deISO(desde)) / 86400000) + 1;

// Último día que cubre un pago que empieza en `inicio`, según la frecuencia del contrato
// Cuántos periodos de renta ya empezaron y siguen sin pagar, a partir de "cubierto hasta".
// Los periodos que ya tienen un pago (aunque sea posterior a un hueco) no se cuentan.
export function periodosAdeudados(cubiertoHasta, hoy, frecuencia, pagados = []) {
  let inicio = sumarDias(cubiertoHasta, 1);
  let adeudados = 0;
  for (let i = 0; inicio <= hoy && i < 400; i += 1) {
    const pagado = pagados.some((p) => p.periodo_inicio <= inicio && p.periodo_fin >= inicio);
    if (!pagado) adeudados += 1;
    inicio = sumarDias(finDePeriodo(inicio, frecuencia), 1);
  }
  return adeudados;
}

// Texto de una unidad: la clave y, si tiene, su nivel escrito con claridad ("P-2 · Nivel 2", "L-1 · Planta baja")
export function etiquetaUnidad(identificador, nivel) {
  const n = String(nivel ?? '').trim();
  if (!n) return String(identificador ?? '');
  const norm = n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let texto = n;
  if (norm === 'pb' || norm.includes('planta baja')) texto = 'Planta baja';
  else if (/^-?\d+$/.test(n)) texto = `Nivel ${n}`;
  return `${identificador} · ${texto}`;
}

export function finDePeriodo(inicio, frecuencia) {
  const d = deISO(inicio);
  switch (frecuencia) {
    case 'diario':
      return inicio;
    case 'semanal':
      return sumarDias(inicio, 6);
    case 'quincenal':
      // Quincenas fijas: del 1 al 15 y del 16 al último día del mes
      return d.getDate() <= 15
        ? aISO(new Date(d.getFullYear(), d.getMonth(), 15))
        : aISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    default: {
      // Mensual: hasta el día anterior al mismo día del mes siguiente
      const ultimoDiaSig = new Date(d.getFullYear(), d.getMonth() + 2, 0).getDate();
      const sig = new Date(d.getFullYear(), d.getMonth() + 1, Math.min(d.getDate(), ultimoDiaSig));
      sig.setDate(sig.getDate() - 1);
      return aISO(sig);
    }
  }
}

// ---------- Exportar ----------

// Descarga un CSV que Excel abre bien en español (UTF-8 con BOM). `filas` es un arreglo de arreglos.
export function descargarCSV(nombre, filas) {
  const celda = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const texto = '\ufeff' + filas.map((f) => f.map(celda).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}