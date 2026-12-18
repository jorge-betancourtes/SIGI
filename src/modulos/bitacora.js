import { supabase } from '../supabase.js';
import { aISO, formatoFecha, formatoMoneda } from '../utils.js';

const POR_PAGINA = 40;

// Nombre de cada tabla, con su artículo para armar "Registró un pago", "Eliminó una propiedad"…
const ENTIDADES = {
  pagos: { art: 'un', nombre: 'pago', plural: 'Pagos' },
  contratos: { art: 'un', nombre: 'contrato', plural: 'Contratos' },
  mantenimientos: { art: 'un', nombre: 'mantenimiento', plural: 'Mantenimientos' },
  propiedades: { art: 'una', nombre: 'propiedad', plural: 'Propiedades' },
  unidades: { art: 'una', nombre: 'unidad', plural: 'Unidades' },
  arrendatarios: { art: 'un', nombre: 'arrendatario', plural: 'Arrendatarios' },
  propietarios: { art: 'un', nombre: 'propietario', plural: 'Propietarios' },
  propiedad_propietarios: { art: 'una', nombre: 'copropiedad', plural: 'Copropiedades' },
  avaluos: { art: 'un', nombre: 'avalúo', plural: 'Avalúos' },
  servicios: { art: 'un', nombre: 'servicio', plural: 'Servicios' },
  recibos_servicio: { art: 'un', nombre: 'recibo de servicio', plural: 'Recibos de servicio' },
};

const VERBOS = { INSERT: 'Registró', UPDATE: 'Modificó', DELETE: 'Eliminó' };

const CAMPOS = {
  monto: 'Monto', fecha_pago: 'Fecha de pago', periodo_inicio: 'Periodo desde', periodo_fin: 'Periodo hasta',
  metodo_pago: 'Método de pago', notas: 'Notas', monto_renta: 'Renta', frecuencia_pago: 'Frecuencia de pago',
  estado: 'Estado', fecha_inicio: 'Inicio', fecha_fin: 'Fin', pagado_hasta: 'Pagado hasta',
  nombre: 'Nombre', telefono: 'Teléfono', correo: 'Correo', identificacion: 'Identificación',
  contacto: 'Contacto', descripcion: 'Descripción', costo: 'Costo', proveedor: 'Proveedor',
  categoria: 'Categoría', fecha: 'Fecha', direccion: 'Dirección', ciudad: 'Ciudad', niveles: 'Niveles',
  tipo: 'Tipo', nivel: 'Nivel', identificador: 'Identificador', dimensiones_m2: 'Superficie (m²)',
  renta_referencia: 'Renta de referencia', en_mantenimiento: 'En mantenimiento', porcentaje: 'Porcentaje',
  cp: 'Código postal', colonia: 'Colonia', rfc: 'RFC', curp: 'CURP',
};

// Campos que no aportan al leer una fila completa
const OCULTOS = new Set(['id', 'created_at', 'updated_at']);

const MONEDA = /(^monto|costo|renta)/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const humanizar = (clave) => {
  const t = clave.replace(/_id$/, '').replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const etiquetaCampo = (clave) => CAMPOS[clave] ?? humanizar(clave);

function formatearValor(clave, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (typeof v === 'number' && MONEDA.test(clave)) return formatoMoneda(v);
  if (typeof v === 'string' && FECHA.test(v)) return formatoFecha(v, { day: 'numeric', month: 'short', year: 'numeric' });
  if (typeof v === 'string') {
    const t = v.replace(/_/g, ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  return String(v);
}

const hace = (n) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.toISOString();
};

const PERIODOS = [
  { valor: 'hoy', etiqueta: 'Hoy', dias: 0 },
  { valor: '7', etiqueta: '7 días', dias: 7 },
  { valor: '30', etiqueta: '30 días', dias: 30 },
  { valor: '90', etiqueta: '90 días', dias: 90 },
  { valor: 'todo', etiqueta: 'Todo', dias: null },
];

export default function registrarBitacora(Alpine) {
  Alpine.data('bitacora', () => ({
    periodos: PERIODOS,
    entidades: Object.entries(ENTIDADES).map(([valor, e]) => ({ valor, etiqueta: e.plural })),
    usuarios: [],

    filtro: { periodo: '30', tabla: '', accion: '', usuario: '', texto: '' },

    movimientos: [],
    total: 0,
    cargando: true,
    cargandoMas: false,
    errorCarga: '',
    seleccionado: null,
    _timer: null,

    async init() {
      this.$watch('seleccionado', (m) => document.body.classList.toggle('modal-abierto', !!m));
      const { data } = await supabase.from('perfiles').select('id, nombre').order('nombre');
      this.usuarios = data ?? [];
      this.$watch('filtro.texto', () => {
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.aplicar(), 350);
      });
      await this.aplicar();
    },

    consulta() {
      const f = this.filtro;
      let q = supabase.from('bitacora').select('*', { count: 'exact' });
      const p = PERIODOS.find((x) => x.valor === f.periodo);
      if (p && p.dias !== null) q = q.gte('fecha', hace(p.dias));
      if (f.tabla) q = q.eq('tabla', f.tabla);
      if (f.accion) q = q.eq('accion', f.accion);
      if (f.usuario === 'sql') q = q.is('usuario_id', null);
      else if (f.usuario) q = q.eq('usuario_id', f.usuario);
      const texto = f.texto.trim().replace(/[%,()]/g, ' ');
      if (texto) q = q.ilike('resumen', `%${texto}%`);
      return q.order('fecha', { ascending: false }).order('id', { ascending: false });
    },

    async aplicar() {
      this.cargando = true;
      this.errorCarga = '';
      this.seleccionado = null;
      const { data, error, count } = await this.consulta().range(0, POR_PAGINA - 1);
      this.cargando = false;
      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudo cargar la bitácora.';
        return;
      }
      this.movimientos = data;
      this.total = count ?? data.length;
    },

    async cargarMas() {
      this.cargandoMas = true;
      const desde = this.movimientos.length;
      const { data, error } = await this.consulta().range(desde, desde + POR_PAGINA - 1);
      this.cargandoMas = false;
      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudieron cargar más movimientos.';
        return;
      }
      this.movimientos.push(...data);
    },

    get hayMas() {
      return this.movimientos.length < this.total;
    },

    get hayFiltros() {
      const f = this.filtro;
      return !!(f.tabla || f.accion || f.usuario || f.texto || f.periodo !== '30');
    },

    limpiarFiltros() {
      this.filtro = { periodo: '30', tabla: '', accion: '', usuario: '', texto: '' };
      this.aplicar();
    },

    // Movimientos agrupados por día
    get grupos() {
      const hoy = aISO(new Date());
      const ayer = aISO(new Date(Date.now() - 86400000));
      const mapa = new Map();
      for (const m of this.movimientos) {
        const dia = aISO(new Date(m.fecha));
        if (!mapa.has(dia)) {
          mapa.set(dia, {
            dia,
            etiqueta: dia === hoy ? 'Hoy' : dia === ayer ? 'Ayer'
              : formatoFecha(dia, { weekday: 'long', day: 'numeric', month: 'long' }),
            items: [],
          });
        }
        mapa.get(dia).items.push(m);
      }
      return [...mapa.values()];
    },

    titulo(m) {
      const e = ENTIDADES[m.tabla];
      return e ? `${VERBOS[m.accion]} ${e.art} ${e.nombre}` : `${VERBOS[m.accion]} en ${m.tabla}`;
    },

    quien(m) {
      return m.usuario_nombre || m.usuario_email || 'Panel de Supabase (SQL)';
    },

    // El resumen viene como "dato · dato · dato": se muestra por piezas
    piezas(m) {
      return String(m.resumen || '').split(' · ').map((t) => t.trim()).filter(Boolean);
    },

    hora(m) {
      return new Date(m.fecha).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
    },

    fechaCompleta(m) {
      return new Date(m.fecha).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' });
    },

    // Se marca como importante lo que mueve dinero y se elimina
    esImportante(m) {
      return m.accion === 'DELETE' && (m.tabla === 'pagos' || m.tabla === 'contratos');
    },

    abrir(m) {
      this.seleccionado = m;
    },

    cerrar() {
      this.seleccionado = null;
    },

    destroy() {
      document.body.classList.remove('modal-abierto');
    },

        // Detalle al abrir un movimiento
    detalle(m) {
      return this.ordenarDetalle(this.armarDetalle(m));
    },

    // "Periodo desde" y "Periodo hasta" van juntos y al final, en ese orden
    ordenarDetalle(lista) {
      const peso = (d) => (d.clave === 'periodo_inicio' ? 1 : d.clave === 'periodo_fin' ? 2 : 0);
      return lista.map((d, i) => ({ d, i })).sort((x, y) => peso(x.d) - peso(y.d) || x.i - y.i).map((x) => x.d);
    },

    armarDetalle(m) {
      if (m.accion === 'UPDATE') {
        return Object.entries(m.cambios ?? {}).map(([clave, par]) => {
          const esRef = clave.endsWith('_id');
          return {
            clave,
            campo: etiquetaCampo(clave),
            antes: esRef ? null : formatearValor(clave, par[0]),
            despues: esRef ? null : formatearValor(clave, par[1]),
            nota: esRef ? 'Cambió a otro registro' : null,
          };
        });
      }
      const fila = (m.accion === 'INSERT' ? m.despues : m.antes) ?? {};
      return Object.entries(fila)
        .filter(([clave, v]) => !OCULTOS.has(clave) && !clave.endsWith('_id') && v !== null && v !== '')
        .map(([clave, v]) => ({ clave, campo: etiquetaCampo(clave), antes: null, despues: formatearValor(clave, v), nota: null }));
    },

    subtituloDetalle(m) {
      return m.accion === 'INSERT' ? 'Datos registrados' : m.accion === 'DELETE' ? 'Datos que tenía' : 'Qué cambió';
    },
  }));
}
