import { supabase } from "../supabase.js";
import { conTabla } from "../tabla.js";
import { limpiar, normalizar, aNumero, crearMensajeError, conAviso } from "../utils.js";

const COLUMNAS = [
  "id",
  "propiedad_id",
  "tipo",
  "nivel",
  "identificador",
  "dimensiones_m2",
  "renta_referencia",
  "en_mantenimiento",
  "numero_recamaras",
  "descripcion",
  "numero_contrato_cfe",
  "numero_contrato_agua",
].join(", ");

const TIPOS = [
  { valor: "piso_completo", etiqueta: "Piso completo" },
  { valor: "departamento", etiqueta: "Departamento" },
  { valor: "local", etiqueta: "Local" },
  { valor: "bodega", etiqueta: "Bodega" },
];

const CLAVE_PROPIEDAD = "sigi:unidad_propiedad_id";

const vacio = () => ({
  propiedad_id: "",
  tipo: "departamento",
  nivel: "",
  identificador: "",
  dimensiones_m2: "",
  renta_referencia: "",
  en_mantenimiento: false,
  numero_recamaras: "",
  descripcion: "",
  numero_contrato_cfe: "",
  numero_contrato_agua: "",
});

// Agrupa por nivel: "PB" siempre primero, luego numérico ascendente, y al final los niveles con texto o sin nivel
function nivelClave(nivelOriginal) {
  const crudo = String(nivelOriginal ?? "").trim();
  if (!crudo) return { orden: 9999, texto: "Sin nivel" };
  const norm = normalizar(crudo);
  if (norm.includes("pb") || norm.includes("planta baja"))
    return { orden: -1, texto: "PB" };
  const m = norm.match(/-?\d+(\.\d+)?/);
  if (m) return { orden: Number(m[0]), texto: crudo };
  return { orden: 9998, texto: crudo };
}

const mensajeError = crearMensajeError({
  23505: "Ya existe una unidad con ese identificador en esta propiedad.",
  23514: "Algún dato no cumple el formato esperado. Revisa la superficie y la renta de referencia.",
  23503: "No se puede eliminar: esta unidad tiene contratos registrados (activos o pasados). Solo se puede eliminar una unidad que nunca tuvo contratos.",
});
export default function registrarUnidades(Alpine) {
  Alpine.data("unidades", () => ({
    propiedades: [],
    propiedadId: "",
    lista: [],
    tipos: TIPOS,

    cargando: true,
    errorCarga: "",
    busqueda: "",
    filtroTipo: "todos",
    filtroEstado: "todas",

    modal: false,
    editandoId: null,
    form: vacio(),
    errores: {},
    errorForm: "",
    guardando: false,
    confirmandoEliminar: false,

    ...conAviso(),

    ...conTabla({
      columnas: [
        { col: 'nivel', etiqueta: 'Nivel', valor: (u) => nivelClave(u.nivel).orden },
        { col: 'unidad', etiqueta: 'Unidad', valor: (u) => u.identificador },
        { col: 'tipo', etiqueta: 'Tipo', valor: (u) => TIPOS.find((t) => t.valor === u.tipo)?.etiqueta ?? u.tipo },
        { col: 'superficie', etiqueta: 'Superficie', valor: (u) => (u.dimensiones_m2 ? Number(u.dimensiones_m2) : null) },
        { col: 'renta', etiqueta: 'Renta ref.', valor: (u) => (u.renta_referencia ? Number(u.renta_referencia) : null) },
        { col: 'estado', etiqueta: 'Estado', valor: (u) => (u.ocupada ? 'Ocupada' : u.en_mantenimiento ? 'Mantenimiento' : 'Libre') },
      ],
      orden: { col: 'nivel', dir: 'asc' },
    }),

    // Ya ordenadas por nivel y unidad: ese es el desempate al ordenar por cualquier otra columna
    get filasTabla() {
      return this.agrupadas.flatMap((g) => g.unidades);
    },

    nivelTexto(u) {
      return nivelClave(u.nivel).texto;
    },

    async init() {
      this.$watch("modal", (abierto) => {
        document.body.classList.toggle("modal-abierto", abierto);
      });

      const { data, error } = await supabase
        .from("propiedades")
        .select("id, nombre, activa")
        .order("nombre");
      if (error) {
        console.error(error);
        this.errorCarga = "No se pudieron cargar las propiedades.";
        this.cargando = false;
        return;
      }
      this.propiedades = data;

      const guardada = localStorage.getItem(CLAVE_PROPIEDAD);
      const activas = data.filter((p) => p.activa);
      const inicial =
        activas.find((p) => String(p.id) === guardada) ?? activas[0] ?? data[0];
      this.propiedadId = inicial ? String(inicial.id) : "";

      this.iniciarTabla('busqueda', 'filtroTipo', 'filtroEstado', 'propiedadId');

      if (this.propiedadId) await this.cargar();
      else this.cargando = false;
    },

    destroy() {
      document.body.classList.remove("modal-abierto");
    },

    get propiedadesActivas() {
      return this.propiedades.filter((p) => p.activa);
    },

    get propiedadActual() {
      return (
        this.propiedades.find((p) => String(p.id) === this.propiedadId) ?? null
      );
    },

    cambiarPropiedad() {
      localStorage.setItem(CLAVE_PROPIEDAD, this.propiedadId);
      this.busqueda = "";
      this.filtroTipo = "todos";
      this.filtroEstado = "todas";
      this.cargar();
    },

    async cargar(silencioso = false) {
      if (!this.propiedadId) {
        this.lista = [];
        return;
      }
      if (!silencioso) this.cargando = true;
      this.errorCarga = "";

      const { data, error } = await supabase
        .from("unidades")
        .select(`${COLUMNAS}, contratos(estado)`)
        .eq("propiedad_id", Number(this.propiedadId));
      this.cargando = false;

      if (error) {
        console.error(error);
        this.errorCarga = "No se pudo cargar la lista.";
        return;
      }
      this.lista = data.map((u) => ({
        ...u,
        ocupada: (u.contratos ?? []).some((c) => c.estado === "activo"),
      }));
    },

    get filtradas() {
      const q = normalizar(this.busqueda).trim();
      return this.lista.filter((u) => {
        if (this.filtroTipo !== "todos" && u.tipo !== this.filtroTipo)
          return false;
        if (this.filtroEstado === "ocupadas" && !u.ocupada) return false;
        if (this.filtroEstado === "libres" && (u.ocupada || u.en_mantenimiento))
          return false;
        if (this.filtroEstado === "mantenimiento" && !u.en_mantenimiento)
          return false;
        if (!q) return true;
        return normalizar(
          [u.identificador, u.nivel].filter(Boolean).join(" "),
        ).includes(q);
      });
    },

    get agrupadas() {
      const mapa = new Map();
      for (const u of this.filtradas) {
        const clave = nivelClave(u.nivel);
        if (!mapa.has(clave.texto))
          mapa.set(clave.texto, {
            nivel: clave.texto,
            orden: clave.orden,
            unidades: [],
          });
        mapa.get(clave.texto).unidades.push(u);
      }
      const grupos = [...mapa.values()];
      for (const g of grupos) {
        g.unidades.sort((a, b) =>
          a.identificador.localeCompare(b.identificador, "es", {
            numeric: true,
          }),
        );
      }
      grupos.sort(
        (a, b) => a.orden - b.orden || a.nivel.localeCompare(b.nivel, "es"),
      );
      return grupos;
    },

    get resumen() {
      if (this.cargando) return "";
      const n = this.lista.length;
      return n === 1 ? "1 unidad" : `${n} unidades`;
    },

    tipoEtiqueta(valor) {
      return TIPOS.find((t) => t.valor === valor)?.etiqueta ?? valor;
    },

    estadoUnidad(u) {
      if (u.ocupada) return "Ocupada";
      if (u.en_mantenimiento) return "Mantenimiento";
      return "Libre";
    },

    nueva() {
      this.editandoId = null;
      this.form = { ...vacio(), propiedad_id: this.propiedadId };
      this.errores = {};
      this.errorForm = "";
      this.confirmandoEliminar = false;
      this.modal = true;
    },

    editar(u) {
      this.editandoId = u.id;
      this.form = {
        propiedad_id: String(u.propiedad_id),
        tipo: u.tipo,
        nivel: u.nivel ?? "",
        identificador: u.identificador ?? "",
        dimensiones_m2: u.dimensiones_m2 ?? "",
        renta_referencia: u.renta_referencia ?? "",
        en_mantenimiento: u.en_mantenimiento,
        numero_recamaras: u.numero_recamaras ?? "",
        descripcion: u.descripcion ?? "",
        numero_contrato_cfe: u.numero_contrato_cfe ?? "",
        numero_contrato_agua: u.numero_contrato_agua ?? "",
      };
      this.errores = {};
      this.errorForm = "";
      this.confirmandoEliminar = false;
      this.modal = true;
    },

    cerrar() {
      if (!this.modal) return;
      this.modal = false;
    },

    validar() {
      const f = this.form;
      const errores = {};

      if (!f.propiedad_id) errores.propiedad_id = "Elige la propiedad.";
      if (!f.tipo) errores.tipo = "Elige el tipo de unidad.";
      if (!limpiar(f.identificador))
        errores.identificador =
          'Escribe un identificador, por ejemplo "PB" o "Depto 3A".';

      for (const campo of ["dimensiones_m2", "renta_referencia"]) {
        const v = limpiar(f[campo]);
        if (v !== null && !(Number.isFinite(aNumero(v)) && aNumero(v) > 0)) {
          errores[campo] = "Escribe un número mayor a 0, o déjalo vacío.";
        }
      }

      const recamaras = limpiar(f.numero_recamaras);
      if (
        recamaras !== null &&
        !(/^\d+$/.test(recamaras) && Number(recamaras) <= 20)
      ) {
        errores.numero_recamaras =
          "Escribe un número de 0 a 20, o déjalo vacío.";
      }

      this.errores = errores;

      this.errores = errores;
      return Object.keys(errores).length === 0;
    },

    async guardar() {
      this.errorForm = "";
      if (!this.validar()) {
        this.$nextTick(() =>
          this.$root.querySelector('[aria-invalid="true"]')?.focus(),
        );
        return;
      }

      const payload = {
        propiedad_id: Number(this.form.propiedad_id),
        tipo: this.form.tipo,
        nivel: limpiar(this.form.nivel),
        identificador: limpiar(this.form.identificador),
        dimensiones_m2:
          limpiar(this.form.dimensiones_m2) === null
            ? null
            : aNumero(this.form.dimensiones_m2),
        renta_referencia:
          limpiar(this.form.renta_referencia) === null
            ? null
            : aNumero(this.form.renta_referencia),
        en_mantenimiento: !!this.form.en_mantenimiento,
        numero_recamaras: this.form.tipo === 'departamento' && limpiar(this.form.numero_recamaras) !== null
          ? Number(this.form.numero_recamaras)
          : null,
        descripcion: limpiar(this.form.descripcion),
        numero_contrato_cfe: limpiar(this.form.numero_contrato_cfe),
        numero_contrato_agua: limpiar(this.form.numero_contrato_agua),
      };

      this.guardando = true;
      const { error } = this.editandoId
        ? await supabase
            .from("unidades")
            .update(payload)
            .eq("id", this.editandoId)
        : await supabase.from("unidades").insert(payload);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.errorForm = mensajeError(error);
        return;
      }

      const eraNueva = !this.editandoId;
      this.cerrar();
      await this.cargar(true);
      this.avisar(eraNueva ? "Unidad agregada" : "Cambios guardados");
    },

    async eliminar() {
      if (!this.confirmandoEliminar) {
        this.confirmandoEliminar = true;
        return;
      }

      this.guardando = true;
      const { error } = await supabase
        .from("unidades")
        .delete()
        .eq("id", this.editandoId);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.confirmandoEliminar = false;
        this.errorForm = mensajeError(error);
        return;
      }

      this.cerrar();
      await this.cargar(true);
      this.avisar("Unidad eliminada");
    },

    
  }));
}
