import "./style.css";
import Alpine from "alpinejs";
import { supabase } from "./supabase.js";
import registrarArrendatarios from "./modulos/arrendatarios.js";
import registrarPropiedades from "./modulos/propiedades.js";
import registrarPropietarios from './modulos/propietarios.js';
import registrarUnidades from './modulos/unidades.js';
import registrarContratos from './modulos/contratos.js';
import registrarPagos from './modulos/pagos.js';
import registrarMantenimientos from './modulos/mantenimientos.js';
import registrarReportes from './modulos/reportes.js';
import registrarBitacora from './modulos/bitacora.js';
import registrarRespaldo from './modulos/respaldo.js';
import { INFO } from "./info.js";
import { cargarAvisos, DIAS_AVISO_VENCIMIENTO } from "./avisos.js";
import { formatoFecha } from "./utils.js";
const LOGIN = "/";

// Cada pantalla vive en src/vistas/<id>.html y se carga solo cuando se visita
const VISTAS = import.meta.glob("./vistas/*.html", {
  query: "?raw",
  import: "default",
});

const ICONOS = {
  home: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  propiedades: "M4 21V4h10v17M14 9h6v12M2 21h20M8 8h2M8 12h2M8 16h2",
  unidades: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  arrendatarios: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0",
  propietarios:
    "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20a7 7 0 0114 0M17 11a3 3 0 100-6M18 14.5a6 6 0 013.5 5.5",
  contratos: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  pagos: "M3 6h18v12H3zM3 10h18M7 15h3",
  servicios: "M13 2L4 14h7l-1 8 9-12h-7z",
  mantenimientos:
    "M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z",
  reportes: "M4 20V10M10 20V4M16 20v-8M22 20H2",
  bitacora: "M12 7v5l3 2M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8M3 3v5h5",
  respaldo: "M12 3v12m0 0l-4-4m4 4l4-4M5 15v4a2 2 0 002 2h10a2 2 0 002-2v-4",
  acerca: "M12 22a10 10 0 100-20 10 10 0 000 20zM12 16v-5M12 8h.01",
};

const ITEMS = [
  { id: "home", titulo: "Inicio", icono: ICONOS.home },
  { id: "propietarios", titulo: "Propietarios", icono: ICONOS.propietarios },
  { id: "propiedades", titulo: "Propiedades", icono: ICONOS.propiedades },
  { id: "unidades", titulo: "Unidades", icono: ICONOS.unidades },
  { id: "arrendatarios", titulo: "Arrendatarios", icono: ICONOS.arrendatarios },
  { id: "contratos", titulo: "Contratos", icono: ICONOS.contratos },
  { id: "pagos", titulo: "Pagos", icono: ICONOS.pagos },

  {
    id: "mantenimientos",
    titulo: "Mantenimientos",
    icono: ICONOS.mantenimientos,
  },
  { id: "reportes", titulo: "Reportes", icono: ICONOS.reportes },
  { id: "bitacora", titulo: "Bitácora", icono: ICONOS.bitacora },
  { id: "respaldo", titulo: "Respaldo", icono: ICONOS.respaldo },
  { id: "acerca", titulo: "Acerca de", icono: ICONOS.acerca },
];

// Preferencias del dispositivo (si el navegador bloquea localStorage, simplemente no se recuerdan)
const leerPref = (clave) => {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
};
const guardarPref = (clave, valor) => {
  try {
    localStorage.setItem(clave, valor);
  } catch {
    /* sin almacenamiento */
  }
};

Alpine.data("shell", () => ({
  ready: false,
  sidebarOpen: false,
  colapsado: leerPref("sigi-sidebar") === "1",
  tema: document.documentElement.classList.contains("light") ? "claro" : "oscuro",
  info: INFO,
  avisos: null,
  diasAviso: DIAS_AVISO_VENCIMIENTO,
  vista: "home",
  nombre: "",
  email: "",
  items: ITEMS,
  fecha: new Date().toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }),

  async init() {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      window.location.replace(LOGIN);
      return;
    }

    const user = data.session.user;
    this.email = user.email;

    const { data: perfil } = await supabase
      .from("perfiles")
      .select("nombre")
      .eq("id", user.id)
      .maybeSingle();
    this.nombre = perfil?.nombre || user.email;

    this.leerHash();
    window.addEventListener("hashchange", () => this.leerHash());

    // Al guardar o borrar algo, se recalculan los contadores del menú (con un pequeño retraso por si son varias peticiones)
    window.addEventListener("sigi:datos", () => {
      clearTimeout(this._timerAvisos);
      this._timerAvisos = setTimeout(() => this.refrescarAvisos(), 400);
    });

    supabase.auth.onAuthStateChange((evento) => {
      if (evento === "SIGNED_OUT") window.location.replace(LOGIN);
    });

    this.ready = true;
    document.getElementById("splash")?.remove();
  },

  leerHash() {
    const id = window.location.hash.replace("#/", "");
    this.vista = ITEMS.some((item) => item.id === id) ? id : "home";
    document.title = this.vista === "home" ? "SIGI" : `${this.actual().titulo} · SIGI`;
    this.sidebarOpen = false;
    window.scrollTo(0, 0);
    this.montar();
    this.refrescarAvisos();
  },

  async montar() {
    const id = this.vista;
    const cargar =
      VISTAS[`./vistas/${id}.html`] ?? VISTAS["./vistas/pendiente.html"];
    const html = await cargar();
    if (id !== this.vista) return; // el usuario ya cambió de pantalla
    this.$refs.vista.innerHTML = html;
  },

  actual() {
    return ITEMS.find((item) => item.id === this.vista) ?? ITEMS[0];
  },

  // Rentas atrasadas y contratos por vencer: alimentan el inicio y los contadores del menú
  async refrescarAvisos() {
    const turno = (this._turnoAvisos = (this._turnoAvisos ?? 0) + 1);
    const datos = await cargarAvisos();
    if (datos && turno === this._turnoAvisos) this.avisos = datos; // descarta respuestas viejas
  },

  // Número que se muestra junto a cada opción del menú (0 = sin contador)
  conteo(id) {
    if (!this.avisos) return 0;
    if (id === "pagos") return this.avisos.atrasadas.length;
    if (id === "contratos") return this.avisos.porVencer.length;
    if (id === "mantenimientos") return this.avisos.abiertos;
    if (id === "respaldo") return this.avisos.respaldo.vencido ? 1 : 0;
    return 0;
  },

  saludo() {
    const h = new Date().getHours();
    return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
  },
  compacto: (v) => Number(v).toLocaleString("es-MX", { notation: "compact", maximumFractionDigits: 1 }),
  // El mes en curso va a medias, así que no se compara con flechas: solo se muestra el total del mes anterior
  mesAnteriorTexto(previo) {
    return previo ? `Mes anterior: ${this.moneda0(previo)}` : "Sin pagos el mes anterior";
  },
  moneda0: (v) =>
    Number(v ?? 0).toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }),
  fechaCorta: (iso) => formatoFecha(iso, { day: "numeric", month: "short" }),
  diasTexto: (n) => (n === 1 ? "1 día" : `${n} días`),
  vencimientoTexto(c) {
    if (c.dias < 0) return `Venció hace ${this.diasTexto(-c.dias)}`;
    if (c.dias === 0) return "Vence hoy";
    if (c.dias === 1) return "Vence mañana";
    return `Vence en ${c.dias} días`;
  },

  alternarSidebar() {
    this.colapsado = !this.colapsado;
    guardarPref("sigi-sidebar", this.colapsado ? "1" : "0");
  },

  fijarTema(tema) {
    this.tema = tema;
    document.documentElement.classList.toggle("light", tema === "claro");
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = tema === "claro" ? "#f5f5f5" : "#262626";
    guardarPref("sigi-tema", tema);
  },

  alternarTema() {
    this.fijarTema(this.tema === "claro" ? "oscuro" : "claro");
  },

  primerNombre() {
    return (this.nombre || "").split(" ")[0];
  },

  async cerrarSesion() {
    await supabase.auth.signOut();
    window.location.replace(LOGIN);
  },
}));

registrarArrendatarios(Alpine);
registrarPropiedades(Alpine);
registrarPropietarios(Alpine);
registrarUnidades(Alpine);
registrarContratos(Alpine);
registrarPagos(Alpine);
registrarMantenimientos(Alpine);
registrarReportes(Alpine);
registrarBitacora(Alpine);
registrarRespaldo(Alpine);
window.Alpine = Alpine;
Alpine.start();
