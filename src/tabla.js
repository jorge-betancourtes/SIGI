// Tabla ordenable y paginada que comparten los módulos con listados largos.
//
// Uso en un módulo:
//   ...conTabla({ columnas: [{ col: 'nombre', etiqueta: 'Nombre', valor: (f) => f.nombre }, ...], orden: { col: 'nombre', dir: 'asc' } }),
//   get filasTabla() { return this.filtrados; },      // la lista ya filtrada
//   init() { this.iniciarTabla('busqueda', 'filtro'); ... }   // vuelve a la página 1 si cambia algo de esto
//
// Todo son métodos (no getters) porque Alpine no conserva los getters al combinar objetos.

const CLAVE_FILAS = 'sigi-filas';
const TAMANOS = [10, 25, 50, 100];

function leerTamano() {
  try {
    const n = Number(localStorage.getItem(CLAVE_FILAS));
    return TAMANOS.includes(n) ? n : 25;
  } catch {
    return 25;
  }
}

function comparar(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'es', { numeric: true, sensitivity: 'base' });
}

export function conTabla({ columnas, orden = null } = {}) {
  return {
    ...(columnas ? { columnas } : {}),
    orden,
    pagina: 1,
    tamano: leerTamano(),
    tamanos: TAMANOS,

    iniciarTabla(...claves) {
      for (const k of claves) this.$watch(k, () => { this.pagina = 1; });
    },

    ordenarPor(col) {
      if (!col) return;
      this.orden = this.orden?.col === col
        ? { col, dir: this.orden.dir === 'asc' ? 'desc' : 'asc' }
        : { col, dir: 'asc' };
      this.pagina = 1;
    },

    ariaOrden(col) {
      if (!col || this.orden?.col !== col) return 'none';
      return this.orden.dir === 'asc' ? 'ascending' : 'descending';
    },

    filasOrdenadas() {
      const filas = this.filasTabla;
      const columna = this.columnas.find((c) => c.col === this.orden?.col);
      if (!columna?.valor) return filas;
      const sentido = this.orden.dir === 'desc' ? -1 : 1;
      return filas
        .map((f, i) => ({ f, i, v: columna.valor(f) }))
        .sort((x, y) => {
          const vacioX = x.v === null || x.v === undefined || x.v === '';
          const vacioY = y.v === null || y.v === undefined || y.v === '';
          if (vacioX || vacioY) return (vacioX - vacioY) || (x.i - y.i); // los vacíos siempre al final
          return comparar(x.v, y.v) * sentido || (x.i - y.i);
        })
        .map((x) => x.f);
    },

    visibles() {
      const inicio = (this.paginaActual() - 1) * this.tamano;
      return this.filasOrdenadas().slice(inicio, inicio + this.tamano);
    },

    totalPaginas() {
      return Math.max(1, Math.ceil(this.filasTabla.length / this.tamano));
    },

    paginaActual() {
      return Math.min(this.pagina, this.totalPaginas());
    },

    desde() {
      return this.filasTabla.length ? (this.paginaActual() - 1) * this.tamano + 1 : 0;
    },

    hasta() {
      return Math.min(this.paginaActual() * this.tamano, this.filasTabla.length);
    },

    irA(n) {
      this.pagina = Math.min(Math.max(1, n), this.totalPaginas());
    },

    cambiarTamano() {
      try { localStorage.setItem(CLAVE_FILAS, String(this.tamano)); } catch { /* sin almacenamiento */ }
      this.pagina = 1;
    },
  };
}
