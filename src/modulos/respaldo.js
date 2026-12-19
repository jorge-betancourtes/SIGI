import { zipSync, strToU8 } from 'fflate';
import { supabase } from '../supabase.js';
import { hoyISO, formatoFecha } from '../utils.js';

// Tablas que entran al respaldo, en el orden en que se restaurarían
export const TABLAS_RESPALDO = [
  ['propietarios', 'Propietarios'],
  ['propiedades', 'Propiedades'],
  ['propiedad_propietarios', 'Copropiedad'],
  ['unidades', 'Unidades'],
  ['arrendatarios', 'Arrendatarios'],
  ['contratos', 'Contratos'],
  ['pagos', 'Pagos'],
  ['recibos', 'Recibos'],
  ['mantenimientos', 'Mantenimientos'],
  ['bitacora', 'Bitácora'],
];

// Cada cuántos días se recomienda respaldar
export const DIAS_RESPALDO = 7;

// Trae todas las filas de una tabla aunque pasen de 1000 (límite de la API)
async function traerTabla(tabla) {
  for (const ordenar of [true, false]) {
    const filas = [];
    let fallo = null;
    for (let i = 0; ; i += 1000) {
      let q = supabase.from(tabla).select('*');
      if (ordenar) q = q.order('id');
      const { data, error } = await q.range(i, i + 999);
      if (error) { fallo = error; break; }
      filas.push(...data);
      if (data.length < 1000) break;
    }
    if (!fallo) return filas;
    if (!ordenar) throw fallo;
  }
  return [];
}

// CSV que Excel abre bien en español (UTF-8 con BOM); los campos JSON se guardan como texto
function aCSV(filas) {
  if (!filas.length) return '\ufeff';
  const columnas = Object.keys(filas[0]);
  const celda = (v) => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lineas = [columnas.join(','), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(','))];
  return '\ufeff' + lineas.join('\r\n');
}

export default function registrarRespaldo(Alpine) {
  Alpine.data('respaldo', () => ({
    tablas: TABLAS_RESPALDO,
    dias: DIAS_RESPALDO,
    cargando: true,
    generando: false,
    progreso: '',
    error: '',
    exito: '',
    historial: [],

    init() {
      this.cargarHistorial();
    },

    async cargarHistorial() {
      this.cargando = true;
      const { data, error } = await supabase
        .from('respaldos')
        .select('id, fecha, tablas, filas')
        .order('fecha', { ascending: false })
        .limit(10);
      this.cargando = false;
      if (error) {
        console.error(error);
        this.error = 'No se pudo consultar el historial de respaldos.';
        return;
      }
      this.historial = data;
    },

    get ultimo() {
      return this.historial[0] ?? null;
    },

    diasDesde(iso) {
      return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    },

    get vencido() {
      return !this.ultimo || this.diasDesde(this.ultimo.fecha) >= this.dias;
    },

    get estadoTexto() {
      if (!this.ultimo) return 'Todavía no hay ningún respaldo.';
      const d = this.diasDesde(this.ultimo.fecha);
      return d === 0 ? 'El último respaldo fue hoy.' : d === 1 ? 'El último respaldo fue ayer.' : `El último respaldo fue hace ${d} días.`;
    },

    fechaHora(iso) {
      return new Date(iso).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' });
    },

    async generar() {
      if (this.generando) return;
      this.generando = true;
      this.error = '';
      this.exito = '';

      try {
        const archivos = {};
        let total = 0;
        const resumen = [];

        for (const [tabla, etiqueta] of this.tablas) {
          this.progreso = `Leyendo ${etiqueta.toLowerCase()}…`;
          const filas = await traerTabla(tabla);
          archivos[`${tabla}.csv`] = strToU8(aCSV(filas));
          total += filas.length;
          resumen.push(`${tabla}.csv: ${filas.length} filas`);
        }

        const ahora = new Date();
        archivos['LEEME.txt'] = strToU8(
          `Respaldo de SIGI\r\nGenerado: ${ahora.toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' })}\r\n\r\n` +
          `${resumen.join('\r\n')}\r\n\r\n` +
          'Cada archivo .csv se abre con Excel. Contiene datos personales de arrendatarios y propietarios: guárdalo en una carpeta privada.\r\n',
        );

        this.progreso = 'Preparando archivo…';
        const zip = zipSync(archivos, { level: 6 });
        const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `SIGI-respaldo-${hoyISO()}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);

        // Se anota en el historial solo si la descarga se armó completa
        const { error } = await supabase.from('respaldos').insert({ tablas: this.tablas.length, filas: total });
        if (error) console.error(error);

        this.exito = `Respaldo listo: ${this.tablas.length} tablas y ${total} registros. Guárdalo en tu nube o carpeta privada.`;
        await this.cargarHistorial();
      } catch (e) {
        console.error(e);
        this.error = 'No se pudo generar el respaldo. Revisa tu conexión e inténtalo de nuevo.';
      } finally {
        this.generando = false;
        this.progreso = '';
      }
    },

    fecha: (iso) => formatoFecha(iso, { day: 'numeric', month: 'long', year: 'numeric' }),
  }));
}