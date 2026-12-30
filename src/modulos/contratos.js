import { supabase } from '../supabase.js';
import { etiquetaUnidad } from '../utils.js';
import { limpiar, normalizar, aNumero, crearMensajeError, conAviso } from '../utils.js';
import { conTabla } from '../tabla.js';
import { armarContrato } from '../contrato-texto.js';

const FRECUENCIAS = [
  { valor: 'diario', etiqueta: 'Diario' },
  { valor: 'semanal', etiqueta: 'Semanal' },
  { valor: 'quincenal', etiqueta: 'Quincenal' },
  { valor: 'mensual', etiqueta: 'Mensual' },
];

const DIAS_SEMANA = [
  { valor: 'lunes', etiqueta: 'Lunes' },
  { valor: 'martes', etiqueta: 'Martes' },
  { valor: 'miercoles', etiqueta: 'Miércoles' },
  { valor: 'jueves', etiqueta: 'Jueves' },
  { valor: 'viernes', etiqueta: 'Viernes' },
  { valor: 'sabado', etiqueta: 'Sábado' },
  { valor: 'domingo', etiqueta: 'Domingo' },
];

const ESTADOS = [
  { valor: 'activo', etiqueta: 'Activo' },
  { valor: 'terminado', etiqueta: 'Terminado' },
  { valor: 'cancelado', etiqueta: 'Cancelado' },
];

const vacio = () => ({
  propiedad_id: '',
  unidad_id: '',
  arrendatario_id: '',
  fecha_inicio: new Date().toLocaleDateString('en-CA'),
  fecha_fin: '',
  pagado_hasta: '',
  monto_renta: '',
   frecuencia_pago: 'mensual',
  dia_corte_mensual: '',
  dia_corte_semanal: '',
  estado: 'activo',
});

const mensajeError = crearMensajeError({
  23505: 'Esa unidad ya tiene un contrato activo. Termínalo o cancélalo antes de crear uno nuevo.',
  23514: 'Algún dato no cumple el formato esperado. Revisa las fechas y la renta.',
  23503: 'No se puede eliminar: este contrato tiene pagos registrados.',
});

export default function registrarContratos(Alpine) {
  Alpine.data('contratos', () => ({
    propiedades: [],
    unidadesTodas: [],
    arrendatarios: [],
        lista: [],
    frecuencias: FRECUENCIAS,
    diasSemana: DIAS_SEMANA,
    estados: ESTADOS,

    cargando: true,
    errorCarga: '',
    busqueda: '',
    filtroEstado: 'activos',

    modal: false,
    editandoId: null,
    form: vacio(),
    errores: {},
    errorForm: '',
    guardando: false,
    confirmandoEliminar: false,

    doc: null,
    imprimiendo: false,

    etiquetaUnidad,
    ...conAviso(),
    ...conTabla({
      columnas: [
        { col: 'arrendatario', etiqueta: 'Arrendatario', valor: (c) => c.arrendatarioNombre },
        { col: 'ubicacion', etiqueta: 'Unidad', valor: (c) => `${c.propiedadNombre} ${c.unidadTexto}` },
        { col: 'renta', etiqueta: 'Renta', valor: (c) => Number(c.monto_renta) },
        { col: 'frecuencia', etiqueta: 'Frecuencia', valor: (c) => c.frecuencia_pago, ocultar: 'col-xl' },
        { col: 'vigencia', etiqueta: 'Vigencia', valor: (c) => c.fecha_inicio, ocultar: 'col-xl' },
        { col: 'estado', etiqueta: 'Estado', valor: (c) => c.estado },
      ],
      orden: { col: 'arrendatario', dir: 'asc' },
    }),

    get filasTabla() {
      return this.filtrados;
    },


    init() {
      this.$watch('modal', (abierto) => {
        document.body.classList.toggle('modal-abierto', abierto);
      });
      this.iniciarTabla('busqueda', 'filtroEstado');
      this.cargar();
    },

    destroy() {
      document.body.classList.remove('modal-abierto');
    },

    async cargar(silencioso = false) {
      if (!silencioso) this.cargando = true;
      this.errorCarga = '';

      const [props, unis, arrs, cons] = await Promise.all([
        supabase.from('propiedades').select('id, nombre, activa').order('nombre'),
        supabase.from('unidades').select('id, propiedad_id, identificador, nivel, renta_referencia, contratos(id, estado)'),
        supabase.from('arrendatarios').select('id, nombre, activo').order('nombre'),
        supabase
          .from('contratos')
          .select(`
            id, unidad_id, arrendatario_id, fecha_inicio, fecha_fin, pagado_hasta, monto_renta, frecuencia_pago,
            dia_corte_mensual, dia_corte_semanal, estado, unidades(identificador, nivel, propiedad_id, propiedades(nombre)),
            arrendatarios(nombre)
          `)
          .order('estado')
          .order('fecha_inicio', { ascending: false }),
      ]);
      this.cargando = false;

      const error = props.error ?? unis.error ?? arrs.error ?? cons.error;
      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudo cargar la lista.';
        return;
      }

      this.propiedades = props.data;
      this.unidadesTodas = unis.data;
      this.arrendatarios = arrs.data;
      this.lista = cons.data.map((c) => ({
        ...c,
        propiedadNombre: c.unidades?.propiedades?.nombre ?? '—',
        unidadTexto: c.unidades ? etiquetaUnidad(c.unidades.identificador, c.unidades.nivel) : '—',
        arrendatarioNombre: c.arrendatarios?.nombre ?? '—',
      }));
    },

    get propiedadesActivas() {
      return this.propiedades.filter((p) => p.activa);
    },

    get arrendatariosActivos() {
      const idActual = this.form.arrendatario_id;
      return this.arrendatarios.filter((a) => a.activo || String(a.id) === idActual);
    },

    // Unidades libres de la propiedad elegida en el formulario (o la que ya tiene este contrato)
    get unidadesDisponibles() {
      return this.unidadesTodas.filter((u) => {
        if (String(u.propiedad_id) !== this.form.propiedad_id) return false;
        const otroActivo = (u.contratos ?? []).some((c) => c.estado === 'activo' && c.id !== this.editandoId);
        return !otroActivo;
      });
    },

    get filtrados() {
      const q = normalizar(this.busqueda).trim();
      return this.lista.filter((c) => {
        if (this.filtroEstado === 'activos' && c.estado !== 'activo') return false;
        if (this.filtroEstado === 'terminados' && c.estado !== 'terminado') return false;
        if (this.filtroEstado === 'cancelados' && c.estado !== 'cancelado') return false;
        if (!q) return true;
        const texto = [c.propiedadNombre, c.unidadTexto, c.arrendatarioNombre].join(' ');
        return normalizar(texto).includes(q);
      });
    },

    get resumen() {
      if (this.cargando) return '';
      const n = this.lista.filter((c) => c.estado === 'activo').length;
      return n === 1 ? '1 contrato activo' : `${n} contratos activos`;
    },

        frecuenciaEtiqueta(v) {
      return FRECUENCIAS.find((f) => f.valor === v)?.etiqueta ?? v;
    },

    corteTexto(c) {
      if (c.frecuencia_pago === 'mensual' && c.dia_corte_mensual) return `Corte: día ${c.dia_corte_mensual}`;
      if (c.frecuencia_pago === 'semanal' && c.dia_corte_semanal) {
        return `Corte: ${DIAS_SEMANA.find((d) => d.valor === c.dia_corte_semanal)?.etiqueta}`;
      }
      if (c.frecuencia_pago === 'quincenal') return 'Corte: 15 y último de cada mes';
      return '';
    },

    vigenciaTexto(c) {
      const inicio = new Date(c.fecha_inicio + 'T00:00:00').toLocaleDateString('es-MX');
      if (!c.fecha_fin) return `Desde ${inicio}`;
      const fin = new Date(c.fecha_fin + 'T00:00:00').toLocaleDateString('es-MX');
      return `${inicio} – ${fin}`;
    },

    nuevo() {
      this.editandoId = null;
      this.form = vacio();
      if (this.propiedadesActivas.length === 1) this.form.propiedad_id = String(this.propiedadesActivas[0].id);
      this.errores = {};
      this.errorForm = '';
      this.confirmandoEliminar = false;
      this.modal = true;
    },

    editar(c) {
      this.editandoId = c.id;
      this.form = {
        propiedad_id: c.unidades ? String(c.unidades.propiedad_id) : '',
        unidad_id: String(c.unidad_id),
        arrendatario_id: String(c.arrendatario_id),
        fecha_inicio: c.fecha_inicio,
        fecha_fin: c.fecha_fin ?? '',
        pagado_hasta: c.pagado_hasta ?? '',
        monto_renta: c.monto_renta,
                frecuencia_pago: c.frecuencia_pago,
        dia_corte_mensual: c.dia_corte_mensual ?? '',
        dia_corte_semanal: c.dia_corte_semanal ?? '',
        estado: c.estado,
      };
      this.errores = {};
      this.errorForm = '';
      this.confirmandoEliminar = false;
      this.modal = true;
    },

    cerrar() {
      if (!this.modal) return;
      this.modal = false;
    },

    // Arma el contrato con los datos guardados y abre el diálogo de impresión (o guardar como PDF)
    async imprimirContrato() {
      if (!this.editandoId || this.imprimiendo) return;
      this.errorForm = '';
      this.imprimiendo = true;
      const { data, error } = await supabase
        .from('contratos')
        .select(`
          id, fecha_inicio, fecha_fin, monto_renta, frecuencia_pago, dia_corte_mensual, dia_corte_semanal,
          unidades(
            identificador, nivel, tipo, dimensiones_m2, numero_recamaras, descripcion, numero_contrato_cfe, numero_contrato_agua,
            propiedades(
              nombre, direccion, entre_calles, codigo_postal, colonia, municipio, estado,
              propiedad_propietarios(propietarios(nombre, tipo_persona, representante_legal, domicilio))
            )
          ),
          arrendatarios(nombre, tipo_persona, representante_legal, domicilio, tipo_identificacion, numero_identificacion, aval_nombre)
        `)
        .eq('id', this.editandoId)
        .single();
      this.imprimiendo = false;

      if (error || !data) {
        console.error(error);
        this.errorForm = 'No se pudo preparar el contrato. Intenta de nuevo.';
        return;
      }

      this.doc = armarContrato(data);
      await this.$nextTick();

      // El navegador usa el título de la página como nombre del PDF
      const tituloOriginal = document.title;
      document.title = `Contrato de arrendamiento - ${data.arrendatarios?.nombre ?? ''} - ${data.unidades?.identificador ?? ''}`;
      window.addEventListener('afterprint', () => {
        document.title = tituloOriginal;
        this.doc = null;
      }, { once: true });
      window.print();
    },

    // Al elegir la unidad, sugiere su renta de referencia (solo en contratos nuevos y si el campo está vacío)
    unidadElegida() {
      if (this.editandoId) return;
      const u = this.unidadesTodas.find((x) => String(x.id) === this.form.unidad_id);
      if (u?.renta_referencia && !limpiar(this.form.monto_renta)) {
        this.form.monto_renta = String(u.renta_referencia);
      }
    },

    validar() {
      const f = this.form;
      const errores = {};

      if (!f.propiedad_id) errores.propiedad_id = 'Elige la propiedad.';
      if (!f.unidad_id) errores.unidad_id = 'Elige la unidad.';
      if (!f.arrendatario_id) errores.arrendatario_id = 'Elige el arrendatario.';
      if (!f.fecha_inicio) errores.fecha_inicio = 'Escribe la fecha de inicio.';
      if (f.fecha_fin && f.fecha_inicio && f.fecha_fin < f.fecha_inicio) {
        errores.fecha_fin = 'La fecha de fin no puede ser anterior a la de inicio.';
      }
      if (f.pagado_hasta && f.fecha_inicio && f.pagado_hasta < f.fecha_inicio) {
        errores.pagado_hasta = 'No puede ser anterior a la fecha de inicio.';
      }

      const monto = limpiar(f.monto_renta);
      if (!(monto !== null && Number.isFinite(aNumero(monto)) && aNumero(monto) > 0)) {
        errores.monto_renta = 'Escribe un monto de renta mayor a 0.';
      }
      if (!f.frecuencia_pago) errores.frecuencia_pago = 'Elige la frecuencia de pago.';

            if (f.frecuencia_pago === 'mensual') {
        const corte = limpiar(f.dia_corte_mensual);
        if (corte !== null && !(/^\d+$/.test(corte) && Number(corte) >= 1 && Number(corte) <= 31)) {
          errores.dia_corte_mensual = 'Escribe un día de 1 a 31, o déjalo vacío.';
        }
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

      const payload = {
        unidad_id: Number(this.form.unidad_id),
        arrendatario_id: Number(this.form.arrendatario_id),
        fecha_inicio: this.form.fecha_inicio,
        fecha_fin: limpiar(this.form.fecha_fin),
        pagado_hasta: limpiar(this.form.pagado_hasta),
        monto_renta: aNumero(this.form.monto_renta),
        frecuencia_pago: this.form.frecuencia_pago,
        dia_corte_mensual: this.form.frecuencia_pago === 'mensual' && limpiar(this.form.dia_corte_mensual) !== null
          ? Number(this.form.dia_corte_mensual)
          : null,
        dia_corte_semanal: this.form.frecuencia_pago === 'semanal' && limpiar(this.form.dia_corte_semanal) !== null
          ? this.form.dia_corte_semanal
          : null,        estado: this.form.estado,
      };

      this.guardando = true;
      const { error } = this.editandoId
        ? await supabase.from('contratos').update(payload).eq('id', this.editandoId)
        : await supabase.from('contratos').insert(payload);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.errorForm = mensajeError(error);
        return;
      }

      const eraNuevo = !this.editandoId;
      this.cerrar();
      await this.cargar(true);
      this.avisar(eraNuevo ? 'Contrato agregado' : 'Cambios guardados');
    },

    async eliminar() {
      if (!this.confirmandoEliminar) {
        this.confirmandoEliminar = true;
        return;
      }

      this.guardando = true;
      const { error } = await supabase.from('contratos').delete().eq('id', this.editandoId);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.confirmandoEliminar = false;
        this.errorForm = mensajeError(error);
        return;
      }

      this.cerrar();
      await this.cargar(true);
      this.avisar('Contrato eliminado');
    },

    
  }));
}