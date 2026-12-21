import { supabase } from '../supabase.js';
import { etiquetaUnidad } from '../utils.js';
import {
  limpiar, normalizar, aNumero, crearMensajeError, conAviso,
  hoyISO, formatoFecha, formatoMoneda,
} from '../utils.js';
import { conTabla } from '../tabla.js';

export const CATEGORIAS = [
  { valor: 'plomeria', etiqueta: 'Plomería' },
  { valor: 'electricidad', etiqueta: 'Electricidad' },
  { valor: 'pintura', etiqueta: 'Pintura' },
  { valor: 'impermeabilizacion', etiqueta: 'Impermeabilización' },
  { valor: 'cerrajeria', etiqueta: 'Cerrajería' },
  { valor: 'albanileria', etiqueta: 'Albañilería' },
  { valor: 'limpieza', etiqueta: 'Limpieza' },
  { valor: 'jardineria', etiqueta: 'Jardinería' },
  { valor: 'aparatos', etiqueta: 'Aparatos (boiler, minisplit…)' },
  { valor: 'otro', etiqueta: 'Otro' },
];

const ESTADOS = [
  { valor: 'pendiente', etiqueta: 'Pendiente' },
  { valor: 'en_proceso', etiqueta: 'En proceso' },
  { valor: 'hecho', etiqueta: 'Hecho' },
];

const vacio = () => ({
  propiedad_id: '',
  ambito: 'unidad', // 'unidad' | 'propiedad' (todo el edificio / áreas comunes)
  unidad_id: '',
  categoria: '',
  descripcion: '',
  fecha: hoyISO(),
  estado: 'hecho',
  costo: '',
  proveedor: '',
  pagador: '', // 'p:<id>' propietario · 'a:<id>' arrendatario · '' sin especificar
  notas: '',
});

const mensajeError = crearMensajeError({
  23514: 'Algún dato no cumple el formato esperado. Revisa el costo y la ubicación.',
  23503: 'La propiedad, la unidad o la persona elegida ya no existe. Recarga la página e inténtalo de nuevo.',
});

export default function registrarMantenimientos(Alpine) {
  Alpine.data('mantenimientos', () => ({
    lista: [],
    propiedades: [],
    unidades: [],
    duenos: {}, // propiedad_id -> [{ id, nombre }]
    inquilinos: {}, // unidad_id -> { id, nombre } (contrato activo)

    categorias: CATEGORIAS,
    estados: ESTADOS,

    cargando: true,
    errorCarga: '',
    vista: 'abiertos', // 'abiertos' | 'hechos' | 'todos'
    _vistaInicial: false,
    busqueda: '',
    filtroPropiedad: '',
    filtroCategoria: '',

    modal: false,
    editandoId: null,
    form: vacio(),
    pagadorGuardado: null, // pagador del registro que se edita, aunque ya no esté entre las opciones
    errores: {},
    errorForm: '',
    guardando: false,
    confirmandoEliminar: false,
    puedeConfirmar: false,
    _timerConfirmar: null,

    etiquetaUnidad,
    ...conAviso(),
    ...conTabla({
      columnas: [
        { col: 'fecha', etiqueta: 'Fecha', valor: (m) => m.fecha },
        { col: 'descripcion', etiqueta: 'Trabajo', valor: (m) => m.descripcion },
        { col: 'ubicacion', etiqueta: 'Ubicación', valor: (m) => `${m.propiedadNombre} ${m.ubicacion}` },
        { col: 'categoria', etiqueta: 'Categoría', valor: (m) => m.categoriaEtiqueta, ocultar: 'col-xl' },
        { col: 'proveedor', etiqueta: 'Proveedor', valor: (m) => m.proveedor, ocultar: 'col-2xl' },
        { col: 'costo', etiqueta: 'Costo', valor: (m) => (m.costo === null ? null : Number(m.costo)) },
        { col: 'estado', etiqueta: 'Estado', valor: (m) => m.estado },
      ],
      orden: { col: 'fecha', dir: 'desc' },
    }),

    get filasTabla() {
      return this.filtrados;
    },


    init() {
      this.$watch('modal', (abierto) => document.body.classList.toggle('modal-abierto', abierto));
      // Al corregir cualquier campo desaparecen los avisos de error anteriores
      this.$watch('form', () => {
        if (Object.keys(this.errores).length) this.errores = {};
      });
      this.iniciarTabla('busqueda', 'vista', 'filtroPropiedad', 'filtroCategoria');
      this.cargar();
    },

    destroy() {
      document.body.classList.remove('modal-abierto');
    },

    async cargar(silencioso = false) {
      if (!silencioso) this.cargando = true;
      this.errorCarga = '';

      const [mant, props, unis, duenos, contratos] = await Promise.all([
        supabase
          .from('mantenimientos')
          .select(`
            id, propiedad_id, unidad_id, fecha, categoria, estado, descripcion, costo, proveedor, notas,
            pagado_por_propietario_id, pagado_por_arrendatario_id,
            propiedades(nombre),
            unidades(identificador, nivel, propiedad_id, propiedades(nombre)),
            pagador_propietario:propietarios!pagado_por_propietario_id(nombre),
            pagador_arrendatario:arrendatarios!pagado_por_arrendatario_id(nombre)
          `)
          .order('fecha', { ascending: false })
          .order('id', { ascending: false })
          .limit(1000),
        supabase.from('propiedades').select('id, nombre, activa').order('nombre'),
        supabase.from('unidades').select('id, propiedad_id, identificador, nivel'),
        supabase.from('propiedad_propietarios').select('propiedad_id, propietarios(id, nombre)'),
        supabase.from('contratos').select('unidad_id, arrendatarios(id, nombre)').eq('estado', 'activo'),
      ]);
      this.cargando = false;

      const error = mant.error ?? props.error ?? unis.error ?? duenos.error ?? contratos.error;
      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudo cargar la lista.';
        return;
      }

      this.propiedades = props.data;
      this.unidades = unis.data;

      this.duenos = {};
      for (const d of duenos.data) {
        if (!d.propietarios) continue;
        (this.duenos[d.propiedad_id] ??= []).push(d.propietarios);
      }
      this.inquilinos = {};
      for (const c of contratos.data) {
        if (c.arrendatarios) this.inquilinos[c.unidad_id] = c.arrendatarios;
      }

      this.lista = mant.data.map((m) => {
        const u = m.unidades;
        return {
          ...m,
          propiedadId: m.propiedad_id ?? u?.propiedad_id ?? null,
          propiedadNombre: m.propiedades?.nombre ?? u?.propiedades?.nombre ?? '—',
          ubicacion: u ? etiquetaUnidad(u.identificador, u.nivel) : 'Todo el edificio',
          categoriaEtiqueta: CATEGORIAS.find((c) => c.valor === m.categoria)?.etiqueta ?? m.categoria,
          pagadorNombre: m.pagador_propietario?.nombre ?? m.pagador_arrendatario?.nombre ?? '',
        };
      });

      // La primera vez abre en "Abiertos" si hay algo pendiente
      if (!this._vistaInicial) {
        this._vistaInicial = true;
        this.vista = this.abiertos > 0 ? 'abiertos' : 'todos';
      }
    },

    // ---------- Lista ----------

    get abiertos() {
      return this.lista.filter((m) => m.estado !== 'hecho').length;
    },

    get filtrados() {
      const q = normalizar(this.busqueda).trim();
      return this.lista.filter((m) => {
        if (this.vista === 'abiertos' && m.estado === 'hecho') return false;
        if (this.vista === 'hechos' && m.estado !== 'hecho') return false;
        if (this.filtroPropiedad && String(m.propiedadId) !== this.filtroPropiedad) return false;
        if (this.filtroCategoria && m.categoria !== this.filtroCategoria) return false;
        if (!q) return true;
        return normalizar([m.descripcion, m.propiedadNombre, m.ubicacion, m.categoriaEtiqueta, m.proveedor, m.pagadorNombre].join(' ')).includes(q);
      });
    },

    get total() {
      return this.filtrados.reduce((s, m) => s + Number(m.costo ?? 0), 0);
    },

    get resumen() {
      if (this.cargando) return '';
      const n = this.filtrados.length;
      return `${n === 1 ? '1 registro' : `${n} registros`} · ${formatoMoneda(this.total)}`;
    },

    moneda: formatoMoneda,
    fecha: (iso) => formatoFecha(iso),
    estadoEtiqueta: (v) => ESTADOS.find((e) => e.valor === v)?.etiqueta ?? v,

    // ---------- Formulario ----------

    get propiedadesActivas() {
      return this.propiedades.filter((p) => p.activa || String(p.id) === this.form.propiedad_id);
    },

    get unidadesDePropiedad() {
      return this.unidades
        .filter((u) => String(u.propiedad_id) === this.form.propiedad_id)
        .sort((a, b) =>
          String(a.nivel ?? '').localeCompare(String(b.nivel ?? ''), 'es', { numeric: true })
          || a.identificador.localeCompare(b.identificador, 'es', { numeric: true }));
    },

    // Opciones de "Pagó": propietarios de la propiedad y, si es una unidad, su arrendatario actual
    get gruposPagador() {
      const grupos = [];
      const duenos = (this.duenos[this.form.propiedad_id] ?? []).map((d) => ({ valor: `p:${d.id}`, nombre: d.nombre }));
      const inquilino = this.form.ambito === 'unidad' ? this.inquilinos[this.form.unidad_id] : null;
      const inquilinos = inquilino ? [{ valor: `a:${inquilino.id}`, nombre: inquilino.nombre }] : [];

      // Si el registro ya tenía un pagador que no está en las opciones (p. ej. contrato terminado), se conserva
      const g = this.pagadorGuardado;
      if (g && ![...duenos, ...inquilinos].some((o) => o.valor === g.valor)) {
        (g.valor.startsWith('p:') ? duenos : inquilinos).push(g);
      }

      if (duenos.length) grupos.push({ titulo: 'Propietarios', opciones: duenos });
      if (inquilinos.length) grupos.push({ titulo: 'Arrendatario', opciones: inquilinos });
      return grupos;
    },

    // Al cambiar la ubicación, el pagador elegido puede dejar de aplicar
    ubicacionCambio({ limpiarUnidad = false } = {}) {
      if (limpiarUnidad) this.form.unidad_id = '';
      const existe = this.gruposPagador.some((g) => g.opciones.some((o) => o.valor === this.form.pagador));
      if (!existe) this.form.pagador = '';
    },

    nuevo() {
      this.editandoId = null;
      this.form = vacio();
      this.pagadorGuardado = null;
      this.errores = {};
      this.errorForm = '';
      this.cancelarEliminar();
      this.modal = true;
    },

    editar(m) {
      const pagador = m.pagado_por_propietario_id
        ? `p:${m.pagado_por_propietario_id}`
        : m.pagado_por_arrendatario_id ? `a:${m.pagado_por_arrendatario_id}` : '';

      this.editandoId = m.id;
      this.pagadorGuardado = pagador ? { valor: pagador, nombre: m.pagadorNombre } : null;
      this.form = {
        propiedad_id: String(m.propiedadId),
        ambito: m.unidad_id ? 'unidad' : 'propiedad',
        unidad_id: '',
        categoria: m.categoria,
        descripcion: m.descripcion,
        fecha: m.fecha,
        estado: m.estado,
        costo: m.costo ?? '',
        proveedor: m.proveedor ?? '',
        pagador: '',
        notas: m.notas ?? '',
      };
      this.errores = {};
      this.errorForm = '';
      this.cancelarEliminar();
      this.modal = true;

      // Los <select> dependientes necesitan sus opciones ya dibujadas para mostrar el valor guardado
      this.$nextTick(() => {
        this.form.unidad_id = m.unidad_id ? String(m.unidad_id) : '';
        this.$nextTick(() => { this.form.pagador = pagador; });
      });
    },

    cerrar() {
      this.modal = false;
    },

    validar() {
      const f = this.form;
      const errores = {};

      if (!f.propiedad_id) errores.propiedad_id = 'Elige la propiedad.';
      if (f.ambito === 'unidad' && !f.unidad_id) errores.unidad_id = 'Elige la unidad.';
      if (!f.categoria) errores.categoria = 'Elige la categoría.';
      if (!limpiar(f.descripcion)) errores.descripcion = 'Describe brevemente el trabajo.';
      if (!f.fecha) errores.fecha = 'Escribe la fecha.';

      const costo = limpiar(f.costo);
      if (costo !== null && !(Number.isFinite(aNumero(costo)) && aNumero(costo) >= 0)) {
        errores.costo = 'Escribe un costo válido (0 o más).';
      }

      this.errores = errores;
      return Object.keys(errores).length === 0;
    },

    async guardar() {
      this.errorForm = '';
      if (!this.validar()) {
        this.$nextTick(() => this.$root.querySelector('[aria-invalid="true"]')?.focus());
        return;
      }

      const f = this.form;
      const costo = limpiar(f.costo);
      const payload = {
        propiedad_id: f.ambito === 'propiedad' ? Number(f.propiedad_id) : null,
        unidad_id: f.ambito === 'unidad' ? Number(f.unidad_id) : null,
        fecha: f.fecha,
        categoria: f.categoria,
        estado: f.estado,
        descripcion: limpiar(f.descripcion),
        costo: costo === null ? null : aNumero(costo),
        proveedor: limpiar(f.proveedor),
        notas: limpiar(f.notas),
        pagado_por_propietario_id: f.pagador.startsWith('p:') ? Number(f.pagador.slice(2)) : null,
        pagado_por_arrendatario_id: f.pagador.startsWith('a:') ? Number(f.pagador.slice(2)) : null,
      };

      this.guardando = true;
      const { error } = this.editandoId
        ? await supabase.from('mantenimientos').update(payload).eq('id', this.editandoId)
        : await supabase.from('mantenimientos').insert(payload);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.errorForm = mensajeError(error);
        return;
      }

      const eraEdicion = !!this.editandoId;
      this.cerrar();
      await this.cargar(true);
      this.avisar(eraEdicion ? 'Cambios guardados' : 'Mantenimiento registrado');
    },

    // ---------- Eliminar (dos pasos; el botón de confirmar se habilita 1.2 s después) ----------

    pedirEliminar() {
      this.confirmandoEliminar = true;
      this.puedeConfirmar = false;
      clearTimeout(this._timerConfirmar);
      this._timerConfirmar = setTimeout(() => { this.puedeConfirmar = true; }, 1200);
    },

    cancelarEliminar() {
      clearTimeout(this._timerConfirmar);
      this.confirmandoEliminar = false;
      this.puedeConfirmar = false;
    },

    async eliminar() {
      if (!this.confirmandoEliminar || !this.puedeConfirmar || this.guardando) return;

      this.guardando = true;
      const { error } = await supabase.from('mantenimientos').delete().eq('id', this.editandoId);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.cancelarEliminar();
        this.errorForm = 'No se pudo eliminar el registro.';
        return;
      }

      this.cancelarEliminar();
      this.cerrar();
      await this.cargar(true);
      this.avisar('Registro eliminado');
    },
  }));
}