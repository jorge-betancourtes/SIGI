import { supabase } from '../supabase.js';
import { limpiar, normalizar, crearMensajeError, conAviso } from '../utils.js';
import { conTabla } from '../tabla.js';

const COLUMNAS = [
  'id', 'tipo_persona', 'nombre', 'nombres', 'apellido_paterno', 'apellido_materno', 'rfc', 'curp', 'representante_legal',
  'tipo_identificacion', 'numero_identificacion',
  'telefono', 'telefono_alterno', 'correo', 'domicilio', 'ocupacion',
  'contacto_emergencia_nombre', 'contacto_emergencia_telefono',
  'aval_nombre', 'aval_telefono', 'notas', 'activo',
].join(', ');

// Deben coincidir con los constraints de la base de datos
const RFC_FISICA = /^[A-ZÑ&]{4}[0-9]{6}[A-Z0-9]{3}$/;
const RFC_MORAL = /^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$/;
const CURP = /^[A-Z]{4}[0-9]{6}[HMX][A-Z]{5}[A-Z0-9][0-9]$/;

const vacio = () => ({
  tipo_persona: 'fisica',
  nombre: '', nombres: '', apellido_paterno: '', apellido_materno: '', rfc: '', curp: '', representante_legal: '',
  tipo_identificacion: '', numero_identificacion: '',
  telefono: '', telefono_alterno: '', correo: '', domicilio: '',
  ocupacion: '',
  contacto_emergencia_nombre: '', contacto_emergencia_telefono: '',
  aval_nombre: '', aval_telefono: '',
  notas: '',
});

// Registro de la base -> valores del formulario (null -> '')
function aForm(a) {
  const f = vacio();
  for (const k of Object.keys(f)) {
    if (a[k] !== null && a[k] !== undefined) f[k] = a[k];
  }
  // Registros anteriores a la separación de apellidos: el nombre completo queda en "Nombre(s)"
  if (f.tipo_persona === 'fisica' && !f.nombres && f.nombre) f.nombres = f.nombre;
  return f;
}

// Formulario -> registro para la base ('' -> null, mayúsculas, coherencia por tipo)
function aPayload(f) {
  const p = {};
  for (const k of Object.keys(f)) p[k] = limpiar(f[k]);
  p.tipo_persona = f.tipo_persona;
  if (f.tipo_persona === 'fisica') {
    // "nombre" guarda el nombre completo para listas, contratos, recibos y reportes
    p.nombre = [p.nombres, p.apellido_paterno, p.apellido_materno].filter(Boolean).join(' ') || null;
  } else {
    p.nombres = null;
    p.apellido_paterno = null;
    p.apellido_materno = null;
  }
  p.rfc = p.rfc ? p.rfc.replace(/\s+/g, '').toUpperCase() : null;
  p.curp = f.tipo_persona === 'fisica' && p.curp
    ? p.curp.replace(/\s+/g, '').toUpperCase()
    : null;
  if (f.tipo_persona !== 'moral') p.representante_legal = null;
  if (p.correo) p.correo = p.correo.toLowerCase();
  return p;
}

const mensajeError = crearMensajeError({
  23505: 'Ya existe un arrendatario con ese RFC.',
  23514: 'Algún dato no cumple el formato esperado. Revisa el RFC y la CURP.',
});

export default function registrarArrendatarios(Alpine) {
  Alpine.data('arrendatarios', () => ({
    lista: [],
    cargando: true,
    errorCarga: '',
    busqueda: '',
    filtro: 'activos',

    modal: false,
    editandoId: null,
    form: vacio(),
    errores: {},
    errorForm: '',
    guardando: false,

    ...conAviso(),
    ...conTabla({
      columnas: [
        { col: 'nombre', etiqueta: 'Nombre', valor: (a) => a.nombre },
        { col: 'rfc', etiqueta: 'RFC', valor: (a) => a.rfc, ocultar: 'col-xl' },
        { col: 'telefono', etiqueta: 'Teléfono', valor: (a) => a.telefono },
        { col: 'correo', etiqueta: 'Correo', valor: (a) => a.correo, ocultar: 'col-2xl' },
        { col: 'tipo', etiqueta: 'Tipo', valor: (a) => a.tipo_persona, ocultar: 'col-2xl' },
        { col: 'contratos', etiqueta: 'Contratos', valor: (a) => a.contratosActivos },
        { col: 'estado', etiqueta: 'Estado', valor: (a) => (a.activo ? 'Activo' : 'Archivado') },
      ],
      orden: { col: 'nombre', dir: 'asc' },
    }),

    get filasTabla() {
      return this.filtrados;
    },

    init() {
      this.$watch('modal', (abierto) => {
        document.body.classList.toggle('modal-abierto', abierto);
      });
      this.iniciarTabla('busqueda', 'filtro');
      this.cargar();
    },

    destroy() {
      document.body.classList.remove('modal-abierto');
    },

    async cargar(silencioso = false) {
      if (!silencioso) this.cargando = true;
      this.errorCarga = '';
      const { data, error } = await supabase
        .from('arrendatarios')
        .select(`${COLUMNAS}, contratos(estado)`)
        .order('nombre');
      this.cargando = false;

      if (error) {
        console.error(error);
        this.errorCarga = 'No se pudo cargar la lista.';
        return;
      }
      this.lista = data.map((a) => ({
        ...a,
        contratosActivos: (a.contratos ?? []).filter((c) => c.estado === 'activo').length,
      }));
    },

    get filtrados() {
      const q = normalizar(this.busqueda).trim();
      return this.lista.filter((a) => {
        if (this.filtro === 'activos' && !a.activo) return false;
        if (this.filtro === 'archivados' && a.activo) return false;
        if (!q) return true;
        const texto = [a.nombre, a.rfc, a.telefono, a.correo].filter(Boolean).join(' ');
        return normalizar(texto).includes(q);
      });
    },

    get resumen() {
      if (this.cargando) return '';
      const n = this.lista.filter((a) => a.activo).length;
      return n === 1 ? '1 arrendatario activo' : `${n} arrendatarios activos`;
    },

    get activoActual() {
      return this.lista.find((a) => a.id === this.editandoId)?.activo ?? true;
    },

    inicial(a) {
      return (a.nombre || '?').trim().charAt(0).toUpperCase();
    },

    subtitulo(a) {
      const partes = [a.rfc, a.telefono].filter(Boolean).join(' · ');
      return partes || a.correo || 'Sin datos de contacto';
    },

    nuevo() {
      this.editandoId = null;
      this.form = vacio();
      this.errores = {};
      this.errorForm = '';
      this.modal = true;
    },

    editar(a) {
      this.editandoId = a.id;
      this.form = aForm(a);
      this.errores = {};
      this.errorForm = '';
      this.modal = true;
    },

    cerrar() {
      if (!this.modal) return;
      this.modal = false;
    },

    validar() {
      const p = aPayload(this.form);
      const errores = {};

      if (this.form.tipo_persona === 'moral') {
        if (!p.nombre) errores.nombre = 'Escribe la razón social.';
      } else {
        if (!p.nombres) errores.nombres = 'Escribe el nombre o los nombres.';
        if (!p.apellido_paterno) errores.apellido_paterno = 'Escribe el apellido paterno.';
      }
      if (!p.telefono) {
        errores.telefono = 'Escribe el teléfono.';
      } else if (p.telefono.replace(/\D/g, '').length < 10) {
        errores.telefono = 'Escribe un teléfono válido, con al menos 10 dígitos.';
      }
      if (p.rfc) {
        const moral = this.form.tipo_persona === 'moral';
        if (!(moral ? RFC_MORAL : RFC_FISICA).test(p.rfc)) {
          errores.rfc = moral
            ? 'El RFC de una persona moral tiene 12 caracteres.'
            : 'El RFC de una persona física tiene 13 caracteres.';
        }
      }
      if (p.curp && !CURP.test(p.curp)) {
        errores.curp = 'La CURP debe tener 18 caracteres con el formato correcto.';
      }
      if (p.correo && !/^\S+@\S+\.\S+$/.test(p.correo)) {
        errores.correo = 'Escribe un correo válido.';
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

      this.guardando = true;
      const payload = aPayload(this.form);
      const { error } = this.editandoId
        ? await supabase.from('arrendatarios').update(payload).eq('id', this.editandoId)
        : await supabase.from('arrendatarios').insert(payload);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.errorForm = mensajeError(error);
        return;
      }

      const eraNuevo = !this.editandoId;
      this.cerrar();
      await this.cargar(true);
      this.avisar(eraNuevo ? 'Arrendatario agregado' : 'Cambios guardados');
    },

    async alternarActivo() {
      const a = this.lista.find((x) => x.id === this.editandoId);
      if (!a) return;

      const estabaActivo = a.activo;
      if (estabaActivo && a.contratosActivos > 0) {
        this.errorForm = 'Tiene un contrato activo. Termínalo antes de archivarlo.';
        return;
      }

      this.guardando = true;
      const { error } = await supabase
        .from('arrendatarios')
        .update({ activo: !estabaActivo })
        .eq('id', a.id);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.errorForm = 'No se pudo actualizar. Intenta de nuevo.';
        return;
      }

      this.cerrar();
      await this.cargar(true);
      this.avisar(estabaActivo ? 'Arrendatario archivado' : 'Arrendatario reactivado');
    },

    
  }));
}