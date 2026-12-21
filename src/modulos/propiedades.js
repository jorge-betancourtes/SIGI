import { supabase } from "../supabase.js";
import { limpiar, normalizar, aNumero, crearMensajeError, conAviso } from "../utils.js";
import { conTabla } from '../tabla.js';

const COLUMNAS = [
  "id",
  "nombre",
  "direccion",
  "entre_calles",
  "codigo_postal",
  "colonia",
  "municipio",
  "estado",
  "niveles",
  "clave_catastral",
  "m2_terreno",
  "m2_construccion",
  "avaluo",
  "activa",
].join(", ");

// Nombres oficiales (los mismos que usa el catálogo de códigos postales)
export const ESTADOS_MX = [
  "Aguascalientes",
  "Baja California",
  "Baja California Sur",
  "Campeche",
  "Chiapas",
  "Chihuahua",
  "Ciudad de México",
  "Coahuila de Zaragoza",
  "Colima",
  "Durango",
  "Guanajuato",
  "Guerrero",
  "Hidalgo",
  "Jalisco",
  "México",
  "Michoacán de Ocampo",
  "Morelos",
  "Nayarit",
  "Nuevo León",
  "Oaxaca",
  "Puebla",
  "Querétaro",
  "Quintana Roo",
  "San Luis Potosí",
  "Sinaloa",
  "Sonora",
  "Tabasco",
  "Tamaulipas",
  "Tlaxcala",
  "Veracruz de Ignacio de la Llave",
  "Yucatán",
  "Zacatecas",
];

const vacio = () => ({
  duenos: [], // [{ id, nombre, sel, porcentaje }]
  nombre: "",
  direccion: "",
  entre_calles: "",
  codigo_postal: "",
  colonia: "",
  municipio: "",
  estado: "",
  niveles: "",
  clave_catastral: "",
  m2_terreno: "",
  m2_construccion: "",
  avaluo: "",
});

const pctATexto = (v) =>
  v === null || v === undefined ? "" : String(Number(v));

const mensajeError = crearMensajeError({
  23514: "Algún dato no cumple el formato esperado. Revisa el código postal, los niveles y los porcentajes.",
  23503: "Alguno de los propietarios ya no existe. Recarga la página e inténtalo de nuevo.",
});

export default function registrarPropiedades(Alpine) {
  Alpine.data("propiedades", () => ({
    lista: [],
    propietarios: [],
    estados: ESTADOS_MX,
    cargando: true,
    errorCarga: "",
    busqueda: "",
    filtro: "activas",

    modal: false,
    editandoId: null,
    form: vacio(),
    errores: {},
    errorForm: "",
    guardando: false,

    // Consulta de código postal
    coloniasCp: [],
    estadoCp: "", // '' | 'buscando' | 'ok' | 'noencontrado' | 'error'
    _turnoCp: 0,
    _cacheCp: new Map(),

    // Menú de colonias (reemplaza al datalist nativo, que el navegador pinta en blanco)
    coloniaAbierta: false,

    ...conAviso(),
    ...conTabla({
      columnas: [
        { col: 'nombre', etiqueta: 'Propiedad', valor: (p) => p.nombre },
        { col: 'lugar', etiqueta: 'Ubicación', valor: (p) => [p.colonia, p.municipio].filter(Boolean).join(', ') },
        { col: 'duenos', etiqueta: 'Propietarios', valor: (p) => p.ligados.map((d) => d.nombre).join(' y '), ocultar: 'col-xl' },
        { col: 'ocupacion', etiqueta: 'Ocupación', valor: (p) => (p.totalUnidades ? p.ocupadas / p.totalUnidades : null) },
        { col: 'estado', etiqueta: 'Estado', valor: (p) => (p.activa ? 'Activa' : 'Archivada') },
      ],
      orden: { col: 'nombre', dir: 'asc' },
    }),

    get filasTabla() {
      return this.filtradas;
    },


    init() {
      this.$watch("modal", (abierto) => {
        document.body.classList.toggle("modal-abierto", abierto);
      });
      this.iniciarTabla('busqueda', 'filtro');
      this.cargar();
    },

    destroy() {
      document.body.classList.remove("modal-abierto");
    },

    async cargar(silencioso = false) {
      if (!silencioso) this.cargando = true;
      this.errorCarga = "";

      const [props, duenos] = await Promise.all([
        supabase
          .from("propiedades")
          .select(
            `${COLUMNAS}, propiedad_propietarios(porcentaje, propietarios(id, nombre)), unidades(id, contratos(estado))`,
          )
          .order("nombre"),
        supabase
          .from("propietarios")
          .select("id, nombre, activo")
          .order("nombre"),
      ]);
      this.cargando = false;

      const error = props.error ?? duenos.error;
      if (error) {
        console.error(error);
        this.errorCarga = "No se pudo cargar la lista.";
        return;
      }

      this.propietarios = duenos.data;
      this.lista = props.data.map((p) => {
        const unidades = p.unidades ?? [];
        const ligados = (p.propiedad_propietarios ?? [])
          .filter((l) => l.propietarios)
          .map((l) => ({
            id: l.propietarios.id,
            nombre: l.propietarios.nombre,
            porcentaje: l.porcentaje,
          }));
        return {
          ...p,
          ligados,
          totalUnidades: unidades.length,
          ocupadas: unidades.filter((u) =>
            (u.contratos ?? []).some((c) => c.estado === "activo"),
          ).length,
        };
      });
    },

    get filtradas() {
      const q = normalizar(this.busqueda).trim();
      return this.lista.filter((p) => {
        if (this.filtro === "activas" && !p.activa) return false;
        if (this.filtro === "archivadas" && p.activa) return false;
        if (!q) return true;
        const texto = [
          p.nombre,
          p.direccion,
          p.entre_calles,
          p.codigo_postal,
          p.colonia,
          p.municipio,
          p.estado,
          ...p.ligados.map((d) => d.nombre),
        ]
          .filter(Boolean)
          .join(" ");
        return normalizar(texto).includes(q);
      });
    },

    get resumen() {
      if (this.cargando) return "";
      const n = this.lista.filter((p) => p.activa).length;
      return n === 1 ? "1 propiedad activa" : `${n} propiedades activas`;
    },

    get activaActual() {
      return this.lista.find((p) => p.id === this.editandoId)?.activa ?? true;
    },

    subtitulo(p) {
      const lugar = [p.colonia, p.municipio].filter(Boolean).join(", ");
      const duenos = p.ligados.map((d) => d.nombre).join(" y ");
      return [lugar, duenos].filter(Boolean).join(" · ");
    },

    ocupacion(p) {
      return p.totalUnidades === 0
        ? "Sin unidades"
        : `${p.ocupadas}/${p.totalUnidades} ocupadas`;
    },

    // ---------- Código postal ----------

    cpEscrito(e) {
      const limpio = e.target.value.replace(/\D/g, "").slice(0, 5);
      if (e.target.value !== limpio) e.target.value = limpio;
      this.form.codigo_postal = limpio;

      if (limpio.length === 5) {
        this.buscarCp(limpio, true);
      } else {
        this._turnoCp++; // descarta consultas pendientes
        this.coloniasCp = [];
        this.estadoCp = "";
      }
    },

    // sobrescribir = true: llena municipio, estado y colonia (el usuario acaba de escribir el CP)
    // sobrescribir = false: solo carga las colonias sugeridas (al abrir una propiedad ya guardada)
    async buscarCp(cp, sobrescribir) {
      const turno = ++this._turnoCp;
      this.estadoCp = "buscando";

      let dato = this._cacheCp.get(cp);
      if (dato === undefined) {
        const { data, error } = await supabase
          .from("codigos_postales")
          .select("municipio, estado, colonias")
          .eq("codigo_postal", cp)
          .maybeSingle();
        if (turno !== this._turnoCp) return; // llegó tarde: el usuario ya cambió el CP

        if (error) {
          console.error(error);
          this.coloniasCp = [];
          this.estadoCp = "error";
          return;
        }
        dato = data
          ? {
              municipio: data.municipio,
              estado: data.estado,
              colonias: data.colonias.split("|").filter(Boolean),
            }
          : null;
        this._cacheCp.set(cp, dato);
      }

      if (!dato) {
        this.coloniasCp = [];
        this.estadoCp = "noencontrado";
        return;
      }

      this.coloniasCp = dato.colonias;
      this.estadoCp = "ok";

      if (sobrescribir) {
        this.form.municipio = dato.municipio;
        this.form.estado = dato.estado;
        if (!dato.colonias.includes(this.form.colonia)) {
          this.form.colonia =
            dato.colonias.length === 1 ? dato.colonias[0] : "";
        }
        this.errores = {
          ...this.errores,
          municipio: "",
          estado: "",
          colonia: "",
        };
      }
    },

    get mensajeCp() {
      switch (this.estadoCp) {
        case "buscando":
          return "Buscando…";
        case "ok":
          return "Municipio, estado y colonias completados. Puedes editarlos.";
        case "noencontrado":
          return "No encontramos ese código postal. Captura municipio, estado y colonia a mano.";
        case "error":
          return "No se pudo consultar el catálogo. Captura los datos a mano.";
        default:
          return "Al escribirlo se completan municipio, estado y colonias.";
      }
    },

        get avaluoTexto() {
      const v = this.form.avaluo;
      if (v === '' || v === null || v === undefined) return '';
      const n = aNumero(v);
      return Number.isFinite(n) ? n.toLocaleString('es-MX', { maximumFractionDigits: 2 }) : v;
    },

    avaluoEscrito(e) {
      const limpio = e.target.value.replace(/[^\d.]/g, '');
      const partes = limpio.split('.');
      this.form.avaluo = partes.length > 1 ? `${partes[0]}.${partes.slice(1).join('').slice(0, 2)}` : limpio;
    },

    get ayudaColonia() {
      const n = this.coloniasCp.length;
      if (n > 1)
        return `${n} colonias con este código postal: elige una o escribe otra.`;
      return "";
    },

    get coloniasFiltradas() {
      const q = normalizar(this.form.colonia).trim();
      if (!q) return this.coloniasCp;
      return this.coloniasCp.filter((c) => normalizar(c).includes(q));
    },

    elegirColonia(c) {
      this.form.colonia = c;
      this.coloniaAbierta = false;
    },

    // ---------- Formulario ----------

    // Propietarios activos (más los ya ligados a la propiedad, aunque estén archivados)
    armarDuenos(ligados = []) {
      const mapa = new Map(ligados.map((l) => [l.id, l]));
      return this.propietarios
        .filter((d) => d.activo || mapa.has(d.id))
        .map((d) => ({
          id: d.id,
          nombre: d.nombre,
          sel: mapa.has(d.id),
          porcentaje: pctATexto(mapa.get(d.id)?.porcentaje),
        }));
    },

    nueva() {
      this.editandoId = null;
      this.form = { ...vacio(), duenos: this.armarDuenos() };
      // Con un solo propietario disponible, se marca solo
      if (this.form.duenos.length === 1) this.form.duenos[0].sel = true;
      this.coloniasCp = [];
      this.estadoCp = "";
      this._turnoCp++;
      this.errores = {};
      this.errorForm = "";
      this.modal = true;
    },

    editar(p) {
      this.editandoId = p.id;
      this.form = {
        duenos: this.armarDuenos(p.ligados),
        nombre: p.nombre ?? "",
        direccion: p.direccion ?? "",
        entre_calles: p.entre_calles ?? "",
        codigo_postal: p.codigo_postal ?? "",
        colonia: p.colonia ?? "",
        municipio: p.municipio ?? "",
        estado: p.estado ?? "",
        niveles: p.niveles ?? "",
        clave_catastral: p.clave_catastral ?? "",
        m2_terreno: p.m2_terreno ?? "",
        m2_construccion: p.m2_construccion ?? "",
        avaluo: p.avaluo ?? "",
      };
      this.coloniasCp = [];
      this.estadoCp = "";
      this._turnoCp++;
      this.errores = {};
      this.errorForm = "";
      this.modal = true;

      // Solo sugiere colonias: no toca lo que ya estaba guardado
      if (/^\d{5}$/.test(this.form.codigo_postal))
        this.buscarCp(this.form.codigo_postal, false);
    },

    cerrar() {
      if (!this.modal) return;
      this.modal = false;
      this.avisoPct = "";
    },

    // ---------- Porcentajes de los dueños (reaccionan mientras se escribe) ----------

    avisoPct: "",

    get sumaPct() {
      const suma = this.form.duenos
        .filter((d) => d.sel)
        .reduce((s, d) => s + (parseFloat(d.porcentaje) || 0), 0);
      return Math.round(suma * 100) / 100;
    },

    get hayPct() {
      return this.form.duenos.some((d) => d.sel && limpiar(d.porcentaje) !== null);
    },

    get textoPct() {
      if (!this.hayPct) {
        return "Puedes elegir a varios. El porcentaje es opcional; si lo capturas, deben sumar 100.";
      }
      const resto = Math.round((100 - this.sumaPct) * 100) / 100;
      return resto === 0 ? "Suma: 100 % ✓" : `Suma: ${this.sumaPct} % · faltan ${resto} %`;
    },

    // Deja solo números (máx. 2 decimales) y no permite pasar de 100 en total: si se pasa, lo baja y avisa
    limitarPct(d) {
      let t = String(d.porcentaje ?? "").replace(",", ".").replace(/[^0-9.]/g, "");
      const i = t.indexOf(".");
      if (i !== -1) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, "").slice(0, 2);

      this.avisoPct = "";
      const otros = this.form.duenos
        .filter((x) => x.sel && x.id !== d.id)
        .reduce((s, x) => s + (parseFloat(x.porcentaje) || 0), 0);
      const maximo = Math.round((100 - otros) * 100) / 100;
      const valor = parseFloat(t);

      if (Number.isFinite(valor) && valor > maximo) {
        if (maximo <= 0) {
          t = "";
          this.avisoPct = "Ya se repartió el 100 %. Baja el porcentaje de otro propietario primero.";
        } else {
          t = String(maximo);
          this.avisoPct = otros > 0
            ? `Los porcentajes no pueden pasar de 100 en total. A ${d.nombre} solo le quedan ${maximo} %.`
            : "El porcentaje máximo es 100.";
        }
      }
      d.porcentaje = t;
    },

    validar() {
      const f = this.form;
      const errores = {};

      // Propietarios: al menos uno; porcentajes opcionales, pero completos y sumando 100
      const sel = f.duenos.filter((d) => d.sel);
      if (sel.length === 0) {
        errores.duenos = "Elige al menos un propietario.";
      } else {
        const conPct = sel.filter((d) => limpiar(d.porcentaje) !== null);
        if (conPct.length > 0) {
          const valores = conPct.map((d) => aNumero(d.porcentaje));
          if (conPct.length !== sel.length) {
            errores.duenos =
              "Captura el porcentaje de todos los propietarios o deja todos vacíos.";
          } else if (
            valores.some((v) => !Number.isFinite(v) || v <= 0 || v > 100)
          ) {
            errores.duenos =
              "Los porcentajes deben ser números mayores a 0 y hasta 100.";
          } else {
            const suma =
              Math.round(valores.reduce((a, b) => a + b, 0) * 100) / 100;
            if (suma !== 100)
              errores.duenos = `Los porcentajes deben sumar 100 (ahora suman ${suma}).`;
          }
        }
      }

      if (!limpiar(f.nombre))
        errores.nombre = "Escribe un nombre para la propiedad.";
      if (!limpiar(f.direccion))
        errores.direccion = "Escribe la calle y el número.";
      if (!/^\d{5}$/.test(String(f.codigo_postal ?? "").trim())) {
        errores.codigo_postal = "Escribe el código postal de 5 dígitos.";
      }
      if (!limpiar(f.colonia)) errores.colonia = "Elige o escribe la colonia.";
      if (!limpiar(f.municipio))
        errores.municipio = "Escribe el municipio o la alcaldía.";
      if (!f.estado) errores.estado = "Elige el estado.";

      const niveles = limpiar(f.niveles);
      if (
        niveles !== null &&
        !(
          /^\d+$/.test(niveles) &&
          Number(niveles) >= 1 &&
          Number(niveles) <= 99
        )
      ) {
        errores.niveles = "Escribe un número de niveles entre 1 y 99.";
      }

      for (const [campo, etiqueta] of [
        ["m2_terreno", "la superficie de terreno"],
        ["m2_construccion", "la superficie de construcción"],
        ["avaluo", "el avalúo"],
      ]) {
        const v = limpiar(f[campo]);
        if (v !== null && !(Number.isFinite(aNumero(v)) && aNumero(v) > 0)) {
          errores[campo] =
            `Escribe un número válido y mayor a 0 para ${etiqueta}, o déjalo vacío.`;
        }
      }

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

      const eraNueva = !this.editandoId;
      const sel = this.form.duenos.filter((d) => d.sel);
      const niveles = limpiar(this.form.niveles);
      const payload = {
        nombre: limpiar(this.form.nombre),
        direccion: limpiar(this.form.direccion),
        entre_calles: limpiar(this.form.entre_calles),
        codigo_postal: String(this.form.codigo_postal).trim(),
        colonia: limpiar(this.form.colonia),
        municipio: limpiar(this.form.municipio),
        estado: this.form.estado,
        niveles: niveles === null ? null : Number(niveles),
        clave_catastral: limpiar(this.form.clave_catastral)?.replace(/\s+/g, "").toUpperCase() ?? null,
        m2_terreno:
          limpiar(this.form.m2_terreno) === null
            ? null
            : aNumero(this.form.m2_terreno),
        m2_construccion:
          limpiar(this.form.m2_construccion) === null
            ? null
            : aNumero(this.form.m2_construccion),
        avaluo:
          limpiar(this.form.avaluo) === null ? null : aNumero(this.form.avaluo),
      };

      this.guardando = true;
      try {
        let propiedadId = this.editandoId;

        if (propiedadId) {
          const { error } = await supabase
            .from("propiedades")
            .update(payload)
            .eq("id", propiedadId);
          if (error) throw error;
        } else {
          const { data, error } = await supabase
            .from("propiedades")
            .insert(payload)
            .select("id")
            .single();
          if (error) throw error;
          propiedadId = data.id;
          // Si falla lo siguiente, un reintento actualiza esta propiedad en vez de duplicarla
          this.editandoId = propiedadId;
        }

        // Primero se guardan los propietarios elegidos y luego se quitan los demás
        const filas = sel.map((d) => ({
          propiedad_id: propiedadId,
          propietario_id: d.id,
          porcentaje:
            limpiar(d.porcentaje) === null
              ? null
              : Math.round(aNumero(d.porcentaje) * 100) / 100,
        }));
        const { error: errUpsert } = await supabase
          .from("propiedad_propietarios")
          .upsert(filas, { onConflict: "propiedad_id,propietario_id" });
        if (errUpsert) throw errUpsert;

        const { error: errQuitar } = await supabase
          .from("propiedad_propietarios")
          .delete()
          .eq("propiedad_id", propiedadId)
          .not("propietario_id", "in", `(${sel.map((d) => d.id).join(",")})`);
        if (errQuitar) throw errQuitar;
      } catch (error) {
        console.error(error);
        this.errorForm = mensajeError(error);
        this.guardando = false;
        return;
      }
      this.guardando = false;

      this.cerrar();
      await this.cargar(true);
      this.avisar(eraNueva ? "Propiedad agregada" : "Cambios guardados");
    },

    async alternarActivo() {
      const p = this.lista.find((x) => x.id === this.editandoId);
      if (!p) return;

      if (p.activa && p.ocupadas > 0) {
        this.errorForm =
          "Tiene unidades con contrato activo. Termina esos contratos antes de archivarla.";
        return;
      }

      this.guardando = true;
      const { error } = await supabase
        .from("propiedades")
        .update({ activa: !p.activa })
        .eq("id", p.id);
      this.guardando = false;

      if (error) {
        console.error(error);
        this.errorForm = "No se pudo actualizar. Intenta de nuevo.";
        return;
      }

      const estabaActiva = p.activa;
      this.cerrar();
      await this.cargar(true);
      this.avisar(
        estabaActiva ? "Propiedad archivada" : "Propiedad reactivada",
      );
    },

    
  }));
}
