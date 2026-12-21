import { createClient } from '@supabase/supabase-js';

// Avisa a la app cada vez que se guarda o borra algo en la base, para que los
// contadores del menú se actualicen sin tener que cambiar de pantalla.
const fetchConAviso = async (entrada, opciones) => {
  const respuesta = await fetch(entrada, opciones);
  const metodo = String(opciones?.method ?? 'GET').toUpperCase();
  const url = typeof entrada === 'string' ? entrada : (entrada?.url ?? '');
  if (respuesta.ok && metodo !== 'GET' && metodo !== 'HEAD' && url.includes('/rest/v1/')) {
    window.dispatchEvent(new Event('sigi:datos'));
  }
  return respuesta;
};

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  { global: { fetch: fetchConAviso } }
);