import { supabase } from '../supabase.js';
import { etiquetaUnidad } from '../utils.js';
import { conTabla } from '../tabla.js';
import {
  limpiar, normalizar, aNumero, crearMensajeError, conAviso,
  aISO, hoyISO, sumarDias, finDePeriodo, formatoFecha, formatoMoneda, montoEnLetras,
} from '../utils.js';

const METODOS = ['Efectivo', 'Transferencia', 'Depósito', 'Cheque', 'Otro'];

const FRECUENCIAS = {
  diario: 'Diario',
  semanal: 'Semanal',
  quincenal: 'Quincenal',
  mensual: 'Mensual',
};

const vacio = () => ({
  contrato_id: '',
  fecha_pago: hoyISO(),
  monto: '',
  periodo_inicio: '',
  periodo_fin: '',
  metodo_pago: 'Efectivo',
  notas: '',
});


const ahoraTexto = () =>
  new Date().toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' });

const mensajeError = crearMensajeError({
  23514: 'Algún dato no cumple el formato esperado. Revisa el monto y las fechas del periodo.',
  23503: 'El contrato de este pago ya no existe. Recarga la página e inténtalo de nuevo.',
  P0001: 'Este pago ya está anulado y no se puede modificar.',
});

const COLUMNAS_PENDIENTES = [
  { col: 'arrendatario', etiqueta: 'Arrendatario', valor: (c) => c.arrendatarioNombre },
  { col: 'ubicacion', etiqueta: 'Unidad', valor: (c) => c.ubicacion },
  { col: 'cubierto', etiqueta: 'Debe desde', valor: (c) => c.cubierto_hasta, ocultar: 'col-xl' },
  { col: 'renta', etiqueta: 'Renta', valor: (c) => Number(c.monto_renta) },
  { col: 'atraso', etiqueta: 'Atraso', valor: (c) => c.dias_atraso },
  { col: null, etiqueta: 'Cobrar' },
];

const COLUMNAS_PAGOS = [
  { col: 'fecha', etiqueta: 'Fecha', valor: (p) => p.fecha_pago },
  { col: 'arrendatario', etiqueta: 'Arrendatario', valor: (p) => p.arrendatarioNombre },
  { col: 'ubicacion', etiqueta: 'Unidad', valor: (p) => `${p.propiedadNombre} ${p.unidadTexto}` },
  { col: 'periodo', etiqueta: 'Periodo', valor: (p) => p.periodo_inicio, ocultar: 'col-xl' },
  { col: 'folio', etiqueta: 'Folio', valor: (p) => p.folio, ocultar: 'col-2xl' },
  { col: 'monto', etiqueta: 'Monto', valor: (p) => Number(p.monto) },
];

export default function registrarPagos(Alpine) {
  Alpine.data('pagos', () => ({
    lista: [],
    contratosActivos: [],
    vista: 'pendientes', // 'pendientes' | 'pagos'
    _vistaInicial: false,
    metodos: METODOS,

    cargando: true,
    errorCarga: '',
    busqueda: '',
    filtroMes: hoyISO().slice(0, 7), // 'YYYY-MM'; vacío = todos
    filtroEstadoPago: 'vigentes', // 'vigentes' | 'anulados' | 'todos'

    modal: false,
    editandoId: null, // id del pago que se está editando (null = pago nuevo)
    editandoEtiqueta: '',
    form: vacio(),
    errores: {},
    errorForm: '',
    guardando: false,

    recibo: null,
    propietariosRecibo: [],
    qrSvg: '',
    impresoEn: '',
    verificarHost: window.location.host,
    confirmandoEliminar: false, // paso de confirmación para anular el pago
    motivoAnulacion: '',
    errorAnulacion: '',
    puedeConfirmar: false, // se habilita un momento después de pedir la confirmación
    _timerConfirmar: null,

    ...conAviso(),

    // Dos tablas con columnas distintas: la de cobranza y la de pagos registrados
    ...conTabla({ orden: { col: 'atraso', dir: 'desc' } }),

    get columnas() {
      return this.vista === 'pendientes' ? COLUMNAS_PENDIENTES : COLUMNAS_PAGOS;
    },

    get filasTabla() {
      return this.vista === 'pendientes' ? this.pendientesFiltrados : this.filtrados;
    },

    init() {
      const bloquear = () => document.body.classList.toggle('modal-abierto', this.modal || !!this.recibo);
      this.$watch('modal', bloquear);
      this.$watch('recibo', bloquear);
      this.iniciarTabla('busqueda', 'filtroMes', 'vista', 'filtroEstadoPago');
      // Cada vista tiene su propio orden de arranque
      this.$watch('vista', () => {
        this.orden = this.vista === 'pendientes' ? { col: 'atraso', dir: 'desc' } : { col: 'fecha', dir: 'desc' };
      });
      this.cargar();
    },

    destroy() {
      document.body.classList.remove('modal-abierto');
    },

    async cargar(silencioso = false) {
      if (!silencioso) this.cargando = true;
      this.errorCarga = '';

      let consulta = supabase
        .from('pagos')
        .select(`
          id, contrato_id, fecha_pago, monto, periodo_inicio, periodo_fin, metodo_pago, notas, anulado_en, motivo_anulacion,
          recibos(folio, fecha_emision, codigo),
          contratos(frecuencia_pago, unidades(identificador, nivel, propiedad_id, propiedades(nombre)), arrendatarios(nombre))
        `)
        .order('fecha_pago', { ascending: false })
        .order('id', { ascending: false })
        .limit(500);

      if (this.filtroMes) {
        const [y, m] = this.filtroMes.split('-').map(Number);
        consulta = consulta
          .gte('fecha_pago', `${this.filtroMes}-01`)
          .lt('fecha_pago', aISO(new Date(y, m, 1)));
      }

      const [pagos, contratos, cobranza] = await Promise.all([
        consulta,
        supabase
          .from('contratos')
          .select(`
            id, monto_renta, frecuencia_pago, fecha_inicio,
            unidades(identificador, nivel, propiedades(nombre)),
            arrendatarios(nombre)
          `)
          .eq('estado', 'activo'),
        supabase.from('v_cobranza').select('contrato_id, cubierto_hasta, dias_atraso'),
      ]);
      this.cargando = false;

      const error = pagos.error ?? contratos.error ?? cobranza.error;
      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudo cargar la lista.';
        return;
      }

      this.lista = pagos.data.map((p) => {
        const r = Array.isArray(p.recibos) ? p.recibos[0] : p.recibos;
        const u = p.contratos?.unidades;
        return {
          ...p,
          anulado: !!p.anulado_en,
          folio: r?.folio ?? '—',
          fechaEmision: r?.fecha_emision ?? null,
          codigo: r?.codigo ?? '',
          propiedadId: u?.propiedad_id ?? null,
          propiedadNombre: u?.propiedades?.nombre ?? '—',
          unidadTexto: u ? etiquetaUnidad(u.identificador, u.nivel) : '—',
          arrendatarioNombre: p.contratos?.arrendatarios?.nombre ?? '—',
          frecuencia: p.contratos?.frecuencia_pago ?? '',
        };
      });

      const cob = new Map(cobranza.data.map((c) => [c.contrato_id, c]));
      this.contratosActivos = contratos.data
        .map((c) => {
          const propiedad = c.unidades?.propiedades?.nombre ?? '—';
          const unidad = c.unidades ? etiquetaUnidad(c.unidades.identificador, c.unidades.nivel) : '—';
          const arrendatario = c.arrendatarios?.nombre ?? '—';
          const v = cob.get(c.id);
          return {
            ...c,
            arrendatarioNombre: arrendatario,
            ubicacion: `${propiedad} · ${unidad}`,
            etiqueta: `${arrendatario} — ${propiedad} · ${unidad}`,
            cubierto_hasta: v?.cubierto_hasta ?? sumarDias(c.fecha_inicio, -1),
            dias_atraso: Number(v?.dias_atraso ?? 0),
          };
        })
        .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es'));

      // La primera vez abre en "Por cobrar" si hay algo pendiente
      if (!this._vistaInicial) {
        this._vistaInicial = true;
        this.vista = this.pendientes.length ? 'pendientes' : 'pagos';
      }
    },

    get filtrados() {
      const q = normalizar(this.busqueda).trim();
      const estado = this.filtroEstadoPago;
      const base = this.lista.filter((p) =>
        estado === 'todos' || (estado === 'anulados' ? p.anulado : !p.anulado));
      if (!q) return base;
      return base.filter((p) =>
        normalizar([p.arrendatarioNombre, p.propiedadNombre, p.unidadTexto, p.folio].join(' ')).includes(q));
    },

    // Los pagos anulados se listan pero no cuentan como cobrados
    get vigentes() {
      return this.filtrados.filter((p) => !p.anulado);
    },

    get total() {
      return this.vigentes.reduce((s, p) => s + Number(p.monto), 0);
    },

    get resumen() {
      if (this.cargando) return '';
      if (this.vista === 'pendientes') {
        const n = this.pendientes.length;
        return n === 0 ? 'Todo al corriente' : n === 1 ? '1 renta por cobrar' : `${n} rentas por cobrar`;
      }
      const n = this.vigentes.length;
      const anulados = this.filtrados.length - n;
      if (this.filtroEstadoPago === 'anulados') return anulados === 1 ? '1 pago anulado' : `${anulados} pagos anulados`;
      return `${n === 1 ? '1 pago' : `${n} pagos`} · ${formatoMoneda(this.total)}`
        + (anulados ? ` · ${anulados === 1 ? '1 anulado' : `${anulados} anulados`}` : '');
    },

    get pendientesFiltrados() {
      const q = normalizar(this.busqueda).trim();
      if (!q) return this.pendientes;
      return this.pendientes.filter((c) => normalizar(c.etiqueta).includes(q));
    },

    // Contratos activos que ya tienen días de atraso, los más atrasados primero
    get pendientes() {
      return this.contratosActivos
        .filter((c) => c.dias_atraso > 0)
        .sort((a, b) => b.dias_atraso - a.dias_atraso);
    },

    get contratoForm() {
      return this.contratosActivos.find((c) => String(c.id) === this.form.contrato_id) ?? null;
    },

    // El periodo que se está capturando empieza antes de lo que ya está pagado
    get traslape() {
      if (this.editandoId) return false;
      const c = this.contratoForm;
      return !!(c && this.form.periodo_inicio && this.form.periodo_inicio <= c.cubierto_hasta
        && c.cubierto_hasta >= c.fecha_inicio);
    },

    frecuenciaEtiqueta: (v) => FRECUENCIAS[v] ?? v,
    diasTexto: (n) => (n === 1 ? '1 día' : `${n} días`),
    moneda: formatoMoneda,
    fecha: (iso) => formatoFecha(iso),
    // Primer día sin pagar de un contrato atrasado
    debeDesde: (c) => formatoFecha(sumarDias(c.cubierto_hasta, 1)),
    // "Debe desde …" si hay atraso; si no, hasta cuándo está pagado
    coberturaTexto(c) {
      if (!c) return '';
      return c.dias_atraso > 0
        ? `Debe desde ${formatoFecha(sumarDias(c.cubierto_hasta, 1))}`
        : `Pagado hasta ${formatoFecha(c.cubierto_hasta)}`;
    },
    // El recibo se emitió en un instante (UTC): se convierte a la fecha local, no al corte UTC
    emisionISO(r) {
      return r.fechaEmision ? aISO(new Date(r.fechaEmision)) : r.fecha_pago;
    },
    // Fecha local en que se anuló el pago (viene como instante UTC)
    anuladoFecha(r) {
      return r.anulado_en ? this.fechaLarga(aISO(new Date(r.anulado_en))) : '';
    },
    fechaLarga: (iso) => formatoFecha(iso, { day: 'numeric', month: 'long', year: 'numeric' }),
    letras: montoEnLetras,

    periodoTexto(p) {
      return p.periodo_inicio === p.periodo_fin
        ? formatoFecha(p.periodo_inicio)
        : `${formatoFecha(p.periodo_inicio)} – ${formatoFecha(p.periodo_fin)}`;
    },

    // ---------- Registrar pago ----------

    nuevo(contrato = null) {
      this.editandoId = null;
      this.editandoEtiqueta = '';
      this.form = vacio();
      this.errores = {};
      this.errorForm = '';
      if (contrato) {
        this.form.contrato_id = String(contrato.id);
        this.contratoElegido();
      }
      this.modal = true;
    },

    // Abre el formulario con los datos de un pago ya registrado
    editar(p) {
      if (p.anulado) return;
      this.cerrarRecibo();
      this.editandoId = p.id;
      this.editandoEtiqueta = `${p.arrendatarioNombre} · ${p.propiedadNombre} · ${p.unidadTexto}`;
      this.form = {
        contrato_id: String(p.contrato_id),
        fecha_pago: p.fecha_pago,
        monto: String(p.monto),
        periodo_inicio: p.periodo_inicio,
        periodo_fin: p.periodo_fin,
        metodo_pago: p.metodo_pago ?? '',
        notas: p.notas ?? '',
      };
      this.errores = {};
      this.errorForm = '';
      this.modal = true;
    },

    cerrar() {
      this.modal = false;
    },

    // Al elegir el contrato propone monto y periodo (el siguiente al último pagado)
    contratoElegido() {
      const c = this.contratoForm;
      if (!c) return;
      this.form.monto = String(c.monto_renta);
      this.form.periodo_inicio = sumarDias(c.cubierto_hasta, 1);
      this.periodoInicioCambio();
    },

    periodoInicioCambio() {
      const c = this.contratoForm;
      if (!c || !this.form.periodo_inicio) return;
      this.form.periodo_fin = finDePeriodo(this.form.periodo_inicio, c.frecuencia_pago);
    },

    validar() {
      const f = this.form;
      const errores = {};

      if (!this.editandoId && !f.contrato_id) errores.contrato_id = 'Elige el contrato.';
      if (!f.fecha_pago) errores.fecha_pago = 'Escribe la fecha del pago.';

      const monto = limpiar(f.monto);
      if (!(monto !== null && Number.isFinite(aNumero(monto)) && aNumero(monto) > 0)) {
        errores.monto = 'Escribe un monto mayor a 0.';
      }

      if (!f.periodo_inicio) errores.periodo_inicio = 'Escribe el inicio del periodo.';
      if (!f.periodo_fin) errores.periodo_fin = 'Escribe el fin del periodo.';
      else if (f.periodo_inicio && f.periodo_fin < f.periodo_inicio) {
        errores.periodo_fin = 'El fin no puede ser anterior al inicio.';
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
        contrato_id: Number(this.form.contrato_id),
        fecha_pago: this.form.fecha_pago,
        monto: aNumero(this.form.monto),
        periodo_inicio: this.form.periodo_inicio,
        periodo_fin: this.form.periodo_fin,
        metodo_pago: limpiar(this.form.metodo_pago),
        notas: limpiar(this.form.notas),
      };

      this.guardando = true;
      let data;
      let error;
      if (this.editandoId) {
        // Al editar no se cambia el contrato; el código de control del recibo se recalcula en la base de datos
        const { contrato_id, ...cambios } = payload;
        ({ data, error } = await supabase.from('pagos').update(cambios).eq('id', this.editandoId).select('id').single());
      } else {
        // El recibo (con su folio) lo crea la base de datos con un trigger
        ({ data, error } = await supabase.from('pagos').insert(payload).select('id').single());
      }
      this.guardando = false;

      if (error) {
        console.error(error);
        this.errorForm = mensajeError(error);
        return;
      }

      this.cerrar();
      // Si el pago cae fuera del mes filtrado, cambia el filtro a ese mes para poder abrir su recibo
      if (this.filtroMes && !payload.fecha_pago.startsWith(this.filtroMes)) this.filtroMes = payload.fecha_pago.slice(0, 7);
      await this.cargar(true);
      const nuevo = this.lista.find((p) => p.id === data.id);
      if (nuevo) this.abrirRecibo(nuevo);
      this.avisar(this.editandoId ? 'Pago actualizado' : 'Pago registrado');
      this.editandoId = null;
    },

    // ---------- Recibo ----------

    async abrirRecibo(p) {
      this.recibo = p;
      this.cancelarEliminar();
      this.propietariosRecibo = [];
      this.prepararVerificacion(p);

      if (p.propiedadId === null) return;
      const { data } = await supabase
        .from('propiedad_propietarios')
        .select('propietarios(nombre)')
        .eq('propiedad_id', p.propiedadId);
      if (this.recibo?.id === p.id) {
        this.propietariosRecibo = (data ?? []).map((r) => r.propietarios?.nombre).filter(Boolean);
      }
    },

    cerrarRecibo() {
      this.recibo = null;
    },

    // QR que lleva a la página pública de verificación (folio + código de control)
    async prepararVerificacion(p) {
      this.qrSvg = '';
      this.impresoEn = ahoraTexto();
      if (!p.codigo) return;

      const url = `${window.location.origin}/verificar.html?f=${encodeURIComponent(p.folio)}&c=${encodeURIComponent(p.codigo)}`;
      const { default: QRCode } = await import('qrcode');
      const svg = await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
      if (this.recibo?.id === p.id) this.qrSvg = svg;
    },

    async imprimir() {
      this.impresoEn = ahoraTexto(); // cada impresión queda con su fecha y hora
      await this.$nextTick();
      window.print();
    },

    // Paso 1: muestra el aviso. El botón de confirmar se habilita hasta 1.2 s después,
    // para que un doble clic accidental no anule el pago.
    pedirEliminar() {
      this.confirmandoEliminar = true;
      this.motivoAnulacion = '';
      this.errorAnulacion = '';
      this.puedeConfirmar = false;
      clearTimeout(this._timerConfirmar);
      this._timerConfirmar = setTimeout(() => { this.puedeConfirmar = true; }, 1200);
    },

    cancelarEliminar() {
      clearTimeout(this._timerConfirmar);
      this.errorAnulacion = '';
      this.confirmandoEliminar = false;
      this.puedeConfirmar = false;
    },

    // Paso 2: anula el pago. No se borra: conserva su folio y su historia, deja de contar como cobrado
    // y su recibo queda marcado como anulado. Si hay que cobrar de nuevo, se registra un pago nuevo.
    async eliminar() {
      if (!this.confirmandoEliminar || !this.puedeConfirmar || this.guardando) return;

      const motivo = limpiar(this.motivoAnulacion);
      if (!motivo || motivo.length < 3) {
        this.errorAnulacion = 'Escribe el motivo de la anulación.';
        this.$nextTick(() => this.$refs.motivoAnulacion?.focus());
        return;
      }
      this.errorAnulacion = '';

      this.guardando = true;
      const { data, error } = await supabase
        .from('pagos')
        .update({ anulado_en: new Date().toISOString(), motivo_anulacion: motivo })
        .eq('id', this.recibo.id)
        .is('anulado_en', null)
        .select('id');
      this.guardando = false;

      if (error || !data?.length) {
        if (error) console.error(error);
        this.cancelarEliminar();
        this.avisar(error ? 'No se pudo anular el pago.' : 'Este pago ya estaba anulado.');
        await this.cargar(true);
        return;
      }

      const id = this.recibo.id;
      this.cancelarEliminar();
      await this.cargar(true);
      this.recibo = this.lista.find((p) => p.id === id) ?? null; // se queda abierto, ya marcado como anulado
      this.avisar('Pago anulado');
    },
  }));
}