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
];

// Opciones ficticias del home (después se conectan a sus pantallas reales)
const ACCIONES = [
  {
    vista: "pagos",
    icono: ICONOS.pagos,
    titulo: "Registrar un pago",
    descripcion: "Captura la renta de un arrendatario y genera su recibo.",
  },
  {
    vista: "contratos",
    icono: ICONOS.contratos,
    titulo: "Crear un contrato",
    descripcion: "Asigna una unidad a un arrendatario y define su renta.",
  },
  {
    vista: "propiedades",
    icono: ICONOS.propiedades,
    titulo: "Agregar una propiedad",
    descripcion: "Da de alta un inmueble y sus unidades rentables.",
  },
  
  {
    vista: "mantenimientos",
    icono: ICONOS.mantenimientos,
    titulo: "Registrar mantenimiento",
    descripcion: "Anota reparaciones y su costo.",
  },
  {
    vista: "reportes",
    icono: ICONOS.reportes,
    titulo: "Consultar reportes",
    descripcion: "Ingresos, ocupación y pagos atrasados.",
  },
];

Alpine.data("shell", () => ({
  ready: false,
  sidebarOpen: false,
  vista: "home",
  nombre: "",
  email: "",
  items: ITEMS,
  acciones: ACCIONES,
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

    supabase.auth.onAuthStateChange((evento) => {
      if (evento === "SIGNED_OUT") window.location.replace(LOGIN);
    });

    this.ready = true;
  },

  leerHash() {
    const id = window.location.hash.replace("#/", "");
    this.vista = ITEMS.some((item) => item.id === id) ? id : "home";
    this.sidebarOpen = false;
    window.scrollTo(0, 0);
    this.montar();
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
window.Alpine = Alpine;
Alpine.start();
