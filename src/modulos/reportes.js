import { supabase } from '../supabase.js';
import { etiquetaUnidad } from '../utils.js';
import {
  hoyISO, sumarDias, inicioDeMes, finDeMes, sumarMeses, diasEntre, deISO,
  periodosAdeudados, formatoFecha, descargarCSV,
} from '../utils.js';
import { CATEGORIAS } from './mantenimientos.js';

const PRESETS = [
  { id: 'mes', etiqueta: 'Este mes' },
  { id: 'mes_anterior', etiqueta: 'Mes anterior' },
  { id: 'anio', etiqueta: 'Este año' },
  { id: '12m', etiqueta: '12 meses' },
  { id: 'personalizado', etiqueta: 'Personalizado' },
];

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const ESTADOS = { pendiente: 'Pendiente', en_proceso: 'En proceso', hecho: 'Hecho' };
const FRECUENCIAS = { diario: 'diario', semanal: 'semanal', quincenal: 'quincenal', mensual: 'mensual' };

// Secciones de la pantalla (para el índice "Ir a:")
const SECCIONES = [
  { id: 'rep-dinero', num: 1, corto: 'Dinero' },
  { id: 'rep-origen', num: 2, corto: 'De dónde viene' },
  { id: 'rep-gastos', num: 3, corto: 'Gastos' },
  { id: 'rep-cobranza', num: 4, corto: 'Por cobrar' },
  { id: 'rep-ocupacion', num: 5, corto: 'Ocupación' },
  { id: 'rep-abiertos', num: 6, corto: 'Trabajos abiertos' },
];

const moneda0 = (v) =>
  Number(v ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 });
const moneda2 = (v) => Number(v ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

function rangoDePreset(id) {
  const hoy = hoyISO();
  switch (id) {
    case 'mes_anterior': {
      const ini = sumarMeses(hoy, -1);
      return [ini, finDeMes(ini)];
    }
    case 'anio':
      return [`${hoy.slice(0, 4)}-01-01`, `${hoy.slice(0, 4)}-12-31`];
    case '12m':
      return [sumarMeses(hoy, -11), finDeMes(hoy)];
    default:
      return [inicioDeMes(hoy), finDeMes(hoy)];
  }
}

// Periodo inmediato anterior, de la misma duración (por meses completos si el rango son meses completos)
function periodoAnterior(desde, hasta) {
  if (desde.endsWith('-01') && hasta === finDeMes(hasta)) {
    const d = deISO(desde);
    const h = deISO(hasta);
    const meses = (h.getFullYear() - d.getFullYear()) * 12 + h.getMonth() - d.getMonth() + 1;
    return [sumarMeses(desde, -meses), finDeMes(sumarMeses(desde, -1))];
  }
  const n = diasEntre(desde, hasta);
  return [sumarDias(desde, -n), sumarDias(desde, -1)];
}

// Cubetas para la gráfica: semanas si el rango es corto, meses si es largo
function crearCubetas(desde, hasta) {
  const lista = [];
  if (diasEntre(desde, hasta) <= 62) {
    let ini = desde;
    while (ini <= hasta) {
      const fin = sumarDias(ini, 6) > hasta ? hasta : sumarDias(ini, 6);
      const d = deISO(ini);
      lista.push({ desde: ini, hasta: fin, etiqueta: `${d.getDate()}/${d.getMonth() + 1}` });
      ini = sumarDias(fin, 1);
    }
  } else {
    const variosAnios = desde.slice(0, 4) !== hasta.slice(0, 4);
    let ini = inicioDeMes(desde);
    while (ini <= hasta) {
      const d = deISO(ini);
      lista.push({
        desde: ini,
        hasta: finDeMes(ini),
        etiqueta: MESES[d.getMonth()] + (variosAnios ? ` ${String(d.getFullYear()).slice(2)}` : ''),
      });
      ini = sumarMeses(ini, 1);
    }
  }
  return lista.map((c) => ({ ...c, ingresos: 0, gastos: 0 }));
}

// Trae todas las filas aunque haya más de 1000 (límite de la API)
async function traerTodo(construir) {
  const filas = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await construir().range(i, i + 999);
    if (error) return { error };
    filas.push(...data);
    if (data.length < 1000) break;
  }
  return { data: filas };
}

const sumar = (lista, campo) => lista.reduce((s, x) => s + Number(x[campo] ?? 0), 0);

// Agrupa por una clave y suma un campo; devuelve [{ nombre, total, pct }] de mayor a menor
function agrupar(lista, claveFn, campo) {
  const mapa = new Map();
  for (const x of lista) {
    const k = claveFn(x);
    mapa.set(k, (mapa.get(k) ?? 0) + Number(x[campo] ?? 0));
  }
  const total = [...mapa.values()].reduce((s, v) => s + v, 0);
  return [...mapa.entries()]
    .map(([nombre, t]) => ({ nombre, total: t, pct: total ? (t / total) * 100 : 0 }))
    .sort((a, b) => b.total - a.total);
}

export default function registrarReportes(Alpine) {
  Alpine.data('reportes', () => ({
    presets: PRESETS,
    secciones: SECCIONES,
    preset: 'mes',
    desde: '',
    hasta: '',
    filtroPropiedad: '',

    cargando: true,
    cargandoPeriodo: false,
    errorCarga: '',

    propiedades: [],
    // datos del periodo
    pagosRaw: [],
    gastosRaw: [],
    // datos "de hoy" (no dependen del periodo)
    unidades: [],
    contratos: [],
    periodosPagados: new Map(), // contrato_id -> periodos pagados (solo de contratos atrasados)
    duenos: {},
    abiertosRaw: [],

    res: null,

    async init() {
      [this.desde, this.hasta] = rangoDePreset('mes');
      await Promise.all([this.cargarBase(), this.cargarPeriodo()]);
      this.cargando = false;
      this.recalcular();
    },

    // ---------- Carga ----------

    async cargarBase() {
      const [props, unis, contr, cob, duenos, abiertos] = await Promise.all([
        supabase.from('propiedades').select('id, nombre, activa').order('nombre'),
        supabase.from('unidades').select('id, propiedad_id, identificador, nivel, renta_referencia'),
        supabase
          .from('contratos')
          .select('id, unidad_id, monto_renta, frecuencia_pago, fecha_inicio, unidades(identificador, nivel, propiedad_id, propiedades(nombre)), arrendatarios(nombre)')
          .eq('estado', 'activo'),
        supabase.from('v_cobranza').select('contrato_id, cubierto_hasta, dias_atraso'),
        supabase.from('propiedad_propietarios').select('propiedad_id, porcentaje, propietarios(id, nombre)'),
        supabase.from('mantenimientos').select('id, propiedad_id, unidades(propiedad_id)').neq('estado', 'hecho'),
      ]);

      const error = props.error ?? unis.error ?? contr.error ?? cob.error ?? duenos.error ?? abiertos.error;
      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudieron cargar los datos del reporte.';
        return;
      }

      this.propiedades = props.data;
      this.unidades = unis.data;

      const cobMapa = new Map(cob.data.map((c) => [c.contrato_id, c]));
      this.contratos = contr.data.map((c) => ({
        ...c,
        propiedadId: c.unidades?.propiedad_id ?? null,
        propiedadNombre: c.unidades?.propiedades?.nombre ?? '—',
        unidadTexto: c.unidades ? etiquetaUnidad(c.unidades.identificador, c.unidades.nivel) : '—',
        arrendatario: c.arrendatarios?.nombre ?? '—',
        cubierto_hasta: cobMapa.get(c.id)?.cubierto_hasta ?? sumarDias(c.fecha_inicio, -1),
        dias_atraso: Number(cobMapa.get(c.id)?.dias_atraso ?? 0),
      }));

      // Periodos ya pagados de los contratos atrasados (un periodo pagado después de un hueco no es adeudo)
      this.periodosPagados = new Map();
      const atrasados = this.contratos.filter((c) => c.dias_atraso > 0);
      if (atrasados.length > 0) {
        const desde = atrasados.map((c) => c.cubierto_hasta).sort()[0];
        const { data: periodos } = await supabase
          .from('pagos')
          .select('contrato_id, periodo_inicio, periodo_fin')
          .is('anulado_en', null)
          .in('contrato_id', atrasados.map((c) => c.id))
          .gt('periodo_fin', desde);
        for (const p of periodos ?? []) {
          if (!this.periodosPagados.has(p.contrato_id)) this.periodosPagados.set(p.contrato_id, []);
          this.periodosPagados.get(p.contrato_id).push(p);
        }
      }

      this.duenos = {};
      for (const d of duenos.data) {
        if (d.propietarios) {
          (this.duenos[d.propiedad_id] ??= []).push({ nombre: d.propietarios.nombre, porcentaje: d.porcentaje });
        }
      }

      this.abiertosRaw = abiertos.data.map((m) => ({ propiedadId: m.propiedad_id ?? m.unidades?.propiedad_id ?? null }));
    },

    async cargarPeriodo() {
      this.cargandoPeriodo = true;
      const [pd] = periodoAnterior(this.desde, this.hasta);

      const [pagos, gastos] = await Promise.all([
        traerTodo(() =>
          supabase
            .from('pagos')
            .select(`
              id, fecha_pago, monto, periodo_inicio, periodo_fin, metodo_pago,
              recibos(folio),
              contratos(unidades(identificador, nivel, propiedad_id, propiedades(nombre)), arrendatarios(nombre))
            `)
            .is('anulado_en', null)
            .gte('fecha_pago', pd)
            .lte('fecha_pago', this.hasta)
            .order('fecha_pago')
            .order('id')),
        traerTodo(() =>
          supabase
            .from('mantenimientos')
            .select(`
              id, fecha, categoria, estado, descripcion, costo, proveedor, propiedad_id,
              propiedades(nombre),
              unidades(identificador, nivel, propiedad_id, propiedades(nombre)),
              pagador_propietario:propietarios!pagado_por_propietario_id(nombre),
              pagador_arrendatario:arrendatarios!pagado_por_arrendatario_id(nombre)
            `)
            .gte('fecha', pd)
            .lte('fecha', this.hasta)
            .order('fecha')
            .order('id')),
      ]);
      this.cargandoPeriodo = false;

      const error = pagos.error ?? gastos.error;
      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudieron cargar los datos del reporte.';
        return;
      }
      this.errorCarga = '';

      this.pagosRaw = pagos.data.map((p) => {
        const u = p.contratos?.unidades;
        return {
          fecha: p.fecha_pago,
          monto: Number(p.monto),
          folio: p.recibos?.folio ?? (Array.isArray(p.recibos) ? p.recibos[0]?.folio : '') ?? '',
          propiedadId: u?.propiedad_id ?? null,
          propiedadNombre: u?.propiedades?.nombre ?? '—',
          unidadTexto: u ? etiquetaUnidad(u.identificador, u.nivel) : '—',
          arrendatario: p.contratos?.arrendatarios?.nombre ?? '—',
          periodo_inicio: p.periodo_inicio,
          periodo_fin: p.periodo_fin,
          metodo: p.metodo_pago || 'Sin especificar',
        };
      });

      this.gastosRaw = gastos.data.map((m) => {
        const u = m.unidades;
        return {
          fecha: m.fecha,
          costo: Number(m.costo ?? 0),
          tieneCosto: m.costo !== null,
          categoria: m.categoria,
          categoriaEtiqueta: CATEGORIAS.find((c) => c.valor === m.categoria)?.etiqueta ?? m.categoria,
          estado: m.estado,
          descripcion: m.descripcion,
          proveedor: m.proveedor ?? '',
          propiedadId: m.propiedad_id ?? u?.propiedad_id ?? null,
          propiedadNombre: m.propiedades?.nombre ?? u?.propiedades?.nombre ?? '—',
          ubicacion: u ? etiquetaUnidad(u.identificador, u.nivel) : 'Todo el edificio',
          pagador: m.pagador_propietario?.nombre ?? m.pagador_arrendatario?.nombre ?? '',
        };
      });
    },

    // ---------- Controles ----------

    async elegirPreset(id) {
      this.preset = id;
      if (id !== 'personalizado') {
        [this.desde, this.hasta] = rangoDePreset(id);
        await this.recargar();
      }
    },

    async rangoPersonalizado() {
      if (!this.desde || !this.hasta || this.hasta < this.desde) return;
      if (diasEntre(this.desde, this.hasta) > 1830) return; // máximo ~5 años
      await this.recargar();
    },

    async recargar() {
      await this.cargarPeriodo();
      this.recalcular();
    },

    // ---------- Cálculo ----------

    recalcular() {
      const f = this.filtroPropiedad;
      const aplica = (propId) => !f || String(propId) === f;
      const [pd, ph] = periodoAnterior(this.desde, this.hasta);
      const enActual = (fecha) => fecha >= this.desde && fecha <= this.hasta;
      const enPrevio = (fecha) => fecha >= pd && fecha <= ph;

      const pagos = this.pagosRaw.filter((p) => aplica(p.propiedadId) && enActual(p.fecha));
      const pagosPrev = this.pagosRaw.filter((p) => aplica(p.propiedadId) && enPrevio(p.fecha));
      const gastos = this.gastosRaw.filter((g) => aplica(g.propiedadId) && enActual(g.fecha));
      const gastosPrev = this.gastosRaw.filter((g) => aplica(g.propiedadId) && enPrevio(g.fecha));

      const ingresos = sumar(pagos, 'monto');
      const egresos = sumar(gastos, 'costo');

      // Gráfica
      const serie = crearCubetas(this.desde, this.hasta);
      for (const p of pagos) {
        const c = serie.find((x) => p.fecha >= x.desde && p.fecha <= x.hasta);
        if (c) c.ingresos += p.monto;
      }
      for (const g of gastos) {
        const c = serie.find((x) => g.fecha >= x.desde && g.fecha <= x.hasta);
        if (c) c.gastos += g.costo;
      }
      const serieMax = Math.max(1, ...serie.map((c) => Math.max(c.ingresos, c.gastos)));

      // Ocupación
      const unidades = this.unidades.filter((u) => aplica(u.propiedad_id));
      const ocupadasIds = new Set(this.contratos.map((c) => c.unidad_id));
      const ocupadas = unidades.filter((u) => ocupadasIds.has(u.id));
      const vacantes = unidades.filter((u) => !ocupadasIds.has(u.id));
      const porPropiedadOcup = this.propiedades
        .filter((p) => aplica(p.id))
        .map((p) => {
          const us = unidades.filter((u) => u.propiedad_id === p.id);
          const oc = us.filter((u) => ocupadasIds.has(u.id)).length;
          return { nombre: p.nombre, ocupadas: oc, total: us.length, pct: us.length ? (oc / us.length) * 100 : 0 };
        })
        .filter((p) => p.total > 0);
      const nombrePropiedad = new Map(this.propiedades.map((p) => [p.id, p.nombre]));

      // Cobranza (adeudo estimado: periodos que ya empezaron y no están cubiertos)
      const hoy = hoyISO();
      const porCobrar = this.contratos
        .filter((c) => aplica(c.propiedadId) && c.dias_atraso > 0)
        .map((c) => {
          const periodos = periodosAdeudados(c.cubierto_hasta, hoy, c.frecuencia_pago, this.periodosPagados?.get(c.id));
          return { ...c, periodos, adeudo: periodos * Number(c.monto_renta) };
        })
        .sort((a, b) => b.dias_atraso - a.dias_atraso);

      // Ingresos y gastos por propiedad
      const ingPorProp = agrupar(pagos, (p) => p.propiedadNombre, 'monto');
      const gasPorProp = new Map(agrupar(gastos, (g) => g.propiedadNombre, 'costo').map((x) => [x.nombre, x.total]));
      const porPropiedad = ingPorProp.map((x) => ({
        ...x,
        gastos: gasPorProp.get(x.nombre) ?? 0,
        neto: x.total - (gasPorProp.get(x.nombre) ?? 0),
      }));
      for (const [nombre, total] of gasPorProp) {
        if (!porPropiedad.some((x) => x.nombre === nombre)) porPropiedad.push({ nombre, total: 0, pct: 0, gastos: total, neto: -total });
      }

      // Reparto de ingresos por propietario (por porcentaje; si no hay porcentajes, en partes iguales)
      const reparto = new Map();
      for (const p of pagos) {
        const links = this.duenos[p.propiedadId] ?? [];
        if (!links.length) {
          reparto.set('Sin propietario', (reparto.get('Sin propietario') ?? 0) + p.monto);
          continue;
        }
        const completos = links.every((l) => l.porcentaje !== null && l.porcentaje !== undefined && l.porcentaje !== '');
        for (const l of links) {
          const parte = completos ? (p.monto * Number(l.porcentaje)) / 100 : p.monto / links.length;
          reparto.set(l.nombre, (reparto.get(l.nombre) ?? 0) + parte);
        }
      }
      const repartoTotal = [...reparto.values()].reduce((s, v) => s + v, 0);
      const porPropietario = [...reparto.entries()]
        .map(([nombre, total]) => ({ nombre, total, pct: repartoTotal ? (total / repartoTotal) * 100 : 0 }))
        .sort((a, b) => b.total - a.total);

      this.res = {
        ingresos,
        ingresosPrev: sumar(pagosPrev, 'monto'),
        gastos: egresos,
        gastosPrev: sumar(gastosPrev, 'costo'),
        neto: ingresos - egresos,
        netoPrev: sumar(pagosPrev, 'monto') - sumar(gastosPrev, 'costo'),
        nPagos: pagos.length,
        nGastos: gastos.length,
        sinCosto: gastos.filter((g) => !g.tieneCosto).length,
        abiertos: this.abiertosRaw.filter((m) => aplica(m.propiedadId)).length,

        serie,
        serieMax,
        granularidad: diasEntre(this.desde, this.hasta) <= 62 ? 'semana' : 'mes',

        ocupacion: {
          ocupadas: ocupadas.length,
          total: unidades.length,
          pct: unidades.length ? (ocupadas.length / unidades.length) * 100 : 0,
          porPropiedad: porPropiedadOcup,
          vacantes: vacantes
            .map((u) => ({
              id: u.id,
              propiedad: nombrePropiedad.get(u.propiedad_id) ?? '—',
              unidad: etiquetaUnidad(u.identificador, u.nivel),
              renta: u.renta_referencia === null ? null : Number(u.renta_referencia),
            }))
            .sort((a, b) => a.propiedad.localeCompare(b.propiedad, 'es') || a.unidad.localeCompare(b.unidad, 'es', { numeric: true })),
          rentaPerdida: vacantes.reduce((s, u) => s + Number(u.renta_referencia ?? 0), 0),
          vacantesSinRenta: vacantes.filter((u) => u.renta_referencia === null).length,
        },

        cobranza: {
          lista: porCobrar,
          n: porCobrar.length,
          adeudo: porCobrar.reduce((s, c) => s + c.adeudo, 0),
        },

        porPropiedad,
        gastosPorCategoria: agrupar(gastos.filter((g) => g.tieneCosto), (g) => g.categoriaEtiqueta, 'costo'),
        metodos: agrupar(pagos, (p) => p.metodo, 'monto'),
        porPropietario,
        hayRepartoIgual: Object.values(this.duenos).some((l) => l.length > 1 && !l.every((x) => x.porcentaje !== null && x.porcentaje !== undefined && x.porcentaje !== '')),
      };
    },

    // ---------- Presentación ----------

    moneda0,
    moneda2,
    fecha: (iso) => formatoFecha(iso, { day: 'numeric', month: 'short', year: 'numeric' }),
    estadoEtiqueta: (v) => ESTADOS[v] ?? v,
    frecuenciaEtiqueta: (v) => FRECUENCIAS[v] ?? v,
    pct0: (v) => `${Math.round(v)}%`,
    compacto: (v) => Number(v).toLocaleString('es-MX', { notation: 'compact', maximumFractionDigits: 1 }),
    diasTexto: (n) => (n === 1 ? '1 día' : `${n} días`),

    delta(actual, previo) {
      if (!previo) return '—';
      const d = ((actual - previo) / Math.abs(previo)) * 100;
      if (Math.abs(d) < 0.5) return '= igual';
      return `${d > 0 ? '▲' : '▼'} ${Math.abs(Math.round(d))}%`;
    },

    alto(valor) {
      const pct = (valor / this.res.serieMax) * 100;
      return valor > 0 ? `height:${Math.max(pct, 1.5)}%` : 'height:0';
    },

    // ---------- Textos de apoyo para leer el reporte en pantalla ----------

    // Periodo con el que se compara (el inmediato anterior, de la misma duración)
    get periodoPrevioTexto() {
      const [pd, ph] = periodoAnterior(this.desde, this.hasta);
      const f = { day: 'numeric', month: 'short', year: 'numeric' };
      return `${formatoFecha(pd, f)} al ${formatoFecha(ph, f)}`;
    },

    // Lo más importante en frases sencillas (lo primero que se lee)
    get resumenFrases() {
      const r = this.res;
      if (!r) return [];
      const cuenta = (n, uno, varios) => (n === 1 ? `1 ${uno}` : `${n} ${varios}`);
      const filas = [
        {
          titulo: 'Ingresos',
          texto: r.nPagos
            ? `Se cobraron ${moneda0(r.ingresos)} de renta en ${cuenta(r.nPagos, 'pago', 'pagos')}.`
            : 'No se registraron pagos en este periodo.',
        },
        {
          titulo: 'Gastos',
          texto: r.gastos > 0
            ? `Se gastaron ${moneda0(r.gastos)} en mantenimiento (${cuenta(r.nGastos, 'trabajo', 'trabajos')}).`
            : 'No hubo gastos de mantenimiento con costo en este periodo.',
        },
      ];
      if (r.nPagos || r.gastos > 0) {
        filas.push({
          titulo: 'Resultado',
          texto: r.neto >= 0
            ? `Después de los gastos quedaron ${moneda0(r.neto)}.`
            : `Los gastos superaron a los ingresos por ${moneda0(-r.neto)}.`,
        });
      }
      filas.push({
        titulo: 'Por cobrar hoy',
        texto: r.cobranza.n
          ? `Hay ${cuenta(r.cobranza.n, 'contrato', 'contratos')} con renta pendiente, por unos ${moneda0(r.cobranza.adeudo)} (estimado).`
          : 'Todas las rentas están al corriente.',
      });
      filas.push({
        titulo: 'Ocupación hoy',
        texto: r.ocupacion.total
          ? `${r.ocupacion.ocupadas} de ${r.ocupacion.total} unidades están rentadas (${this.pct0(r.ocupacion.pct)}).`
          : 'Aún no hay unidades registradas.',
      });
      if (r.abiertos) {
        filas.push({
          titulo: 'Mantenimiento',
          texto: r.abiertos === 1
            ? 'Hay 1 trabajo de mantenimiento pendiente o en proceso.'
            : `Hay ${r.abiertos} trabajos de mantenimiento pendientes o en proceso.`,
        });
      }
      return filas;
    },

    irASeccion(id) {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },

    // Detalle para el reporte impreso: pagos y gastos del periodo y la propiedad elegidos
    get pagosDetalle() {
      const f = this.filtroPropiedad;
      return this.pagosRaw.filter((p) => (!f || String(p.propiedadId) === f) && p.fecha >= this.desde && p.fecha <= this.hasta);
    },
    get gastosDetalle() {
      const f = this.filtroPropiedad;
      return this.gastosRaw.filter((g) => (!f || String(g.propiedadId) === f) && g.fecha >= this.desde && g.fecha <= this.hasta);
    },
    get totalPagosDetalle() {
      return this.pagosDetalle.reduce((s, p) => s + p.monto, 0);
    },
    get totalGastosDetalle() {
      return this.gastosDetalle.reduce((s, g) => s + g.costo, 0);
    },
    moneda2: (v) => Number(v ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }),
    fechaCorta2: (iso) => formatoFecha(iso, { day: '2-digit', month: '2-digit', year: 'numeric' }),
    estadoGasto: (e) => ESTADOS[e] ?? e,

    get nombrePropiedadFiltro() {
      return this.propiedades.find((p) => String(p.id) === this.filtroPropiedad)?.nombre ?? 'Todas las propiedades';
    },

    get periodoTexto() {
      return `${formatoFecha(this.desde, { day: 'numeric', month: 'long', year: 'numeric' })} al ${formatoFecha(this.hasta, { day: 'numeric', month: 'long', year: 'numeric' })}`;
    },

    get hoyTexto() {
      return formatoFecha(hoyISO(), { day: 'numeric', month: 'long', year: 'numeric' });
    },

    irA(vista) {
      window.location.hash = `#/${vista}`;
    },

    // ---------- Exportar ----------

    get sufijoArchivo() {
      return `${this.desde}_a_${this.hasta}`;
    },

    exportarPagos() {
      const f = this.filtroPropiedad;
      const filas = this.pagosRaw
        .filter((p) => (!f || String(p.propiedadId) === f) && p.fecha >= this.desde && p.fecha <= this.hasta)
        .map((p) => [p.folio, p.fecha, p.propiedadNombre, p.unidadTexto, p.arrendatario, p.periodo_inicio, p.periodo_fin, p.monto.toFixed(2), p.metodo]);
      descargarCSV(`pagos_${this.sufijoArchivo}.csv`, [
        ['Folio', 'Fecha de pago', 'Propiedad', 'Unidad', 'Arrendatario', 'Periodo desde', 'Periodo hasta', 'Monto', 'Método'],
        ...filas,
      ]);
    },

    exportarGastos() {
      const f = this.filtroPropiedad;
      const filas = this.gastosRaw
        .filter((g) => (!f || String(g.propiedadId) === f) && g.fecha >= this.desde && g.fecha <= this.hasta)
        .map((g) => [g.fecha, g.propiedadNombre, g.ubicacion, g.categoriaEtiqueta, g.descripcion, ESTADOS[g.estado] ?? g.estado, g.tieneCosto ? g.costo.toFixed(2) : '', g.proveedor, g.pagador]);
      descargarCSV(`mantenimientos_${this.sufijoArchivo}.csv`, [
        ['Fecha', 'Propiedad', 'Ubicación', 'Categoría', 'Descripción', 'Estado', 'Costo', 'Quién lo hizo', 'Quién pagó'],
        ...filas,
      ]);
    },

    imprimir() {
      // El navegador usa el título de la página como nombre del PDF
      const tituloOriginal = document.title;
      const lugar = this.filtroPropiedad ? ` - ${this.nombrePropiedadFiltro}` : '';
      document.title = `Reporte de rentas ${this.desde} a ${this.hasta}${lugar}`;
      window.addEventListener('afterprint', () => { document.title = tituloOriginal; }, { once: true });
      window.print();
    },
  }));
}