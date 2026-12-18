import './style.css';
import Alpine from 'alpinejs';
import { supabase } from './supabase.js';
import { formatoFecha, formatoMoneda } from './utils.js';

window.Alpine = Alpine;

Alpine.data('verificar', () => ({
  folio: '',
  codigo: '',
  cargando: false,
  error: '',
  resultado: null,

  init() {
    const params = new URLSearchParams(window.location.search);
    this.folio = params.get('f') ?? '';
    this.codigo = params.get('c') ?? '';
    if (this.folio && this.codigo) this.verificar();
  },

  async verificar() {
    this.error = '';
    this.resultado = null;
    if (!this.folio.trim() || !this.codigo.trim()) {
      this.error = 'Escribe el folio y el código de control del recibo.';
      return;
    }

    this.cargando = true;
    const { data, error } = await supabase.rpc('verificar_recibo', {
      p_folio: this.folio,
      p_codigo: this.codigo,
    });
    this.cargando = false;

    if (error) {
      console.error(error);
      this.error = 'No se pudo consultar en este momento. Intenta de nuevo.';
      return;
    }
    this.resultado = data;
  },

  moneda: formatoMoneda,
  fecha: (iso) => formatoFecha(iso, { day: 'numeric', month: 'long', year: 'numeric' }),
}));

Alpine.start();