import './style.css';
import Alpine from 'alpinejs';
import { supabase } from './supabase.js';

window.Alpine = Alpine;
const DESTINO = '/app.html';

Alpine.data('login', () => ({
  email: '',
  password: '',
  showPassword: false,
  loading: false,
  error: '',
  listo: false, // el formulario se muestra hasta saber si ya hay sesión (evita el parpadeo)

  async init() {
    const { data } = await supabase.auth.getSession();
    if (data.session) {
      window.location.href = DESTINO;
      return;
    }
    this.listo = true;
    document.getElementById('splash')?.remove();
  },

  async submit() {
    this.error = '';
    this.loading = true;
    const { error } = await supabase.auth.signInWithPassword({
      email: this.email.trim(),
      password: this.password,
    });
    this.loading = false;

    if (error) {
      this.error = error.status === 400
        ? 'Correo o contraseña incorrectos.'
        : 'No se pudo iniciar sesión. Intenta de nuevo.';
      return;
    }
    window.location.href = DESTINO;
  },
}));

Alpine.start();