import './style.css';
import Alpine from 'alpinejs';
import { supabase } from './supabase.js';

const MIN_PASSWORD = 8;

// Paso 1: pedir el correo con el enlace
Alpine.data('recuperar', () => ({
  email: '',
  loading: false,
  enviado: false,
  error: '',

  async submit() {
    this.error = '';
    this.loading = true;
    const { error } = await supabase.auth.resetPasswordForEmail(this.email.trim(), {
      redirectTo: `${window.location.origin}/restablecer.html`,
    });
    this.loading = false;

    if (error) {
      console.error(error);
      this.error = error.status === 429
        ? 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'
        : 'No se pudo enviar el correo. Intenta de nuevo.';
      return;
    }
    this.enviado = true;
  },
}));

// Paso 2: escribir la contraseña nueva (se llega desde el enlace del correo)
Alpine.data('restablecer', () => ({
  estado: 'verificando',   // 'verificando' | 'listo' | 'invalido' | 'hecho'
  password: '',
  confirmar: '',
  showPassword: false,
  loading: false,
  error: '',
  minimo: MIN_PASSWORD,

  async init() {
    // getSession espera a que el cliente procese el enlace del correo
    const { data } = await supabase.auth.getSession();
    this.estado = data.session ? 'listo' : 'invalido';
  },

  async submit() {
    this.error = '';
    if (this.password.length < MIN_PASSWORD) {
      this.error = `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`;
      return;
    }
    if (this.password !== this.confirmar) {
      this.error = 'Las contraseñas no coinciden.';
      return;
    }

    this.loading = true;
    const { error } = await supabase.auth.updateUser({ password: this.password });
    this.loading = false;

    if (error) {
      console.error(error);
      if (error.code === 'same_password') this.error = 'La nueva contraseña debe ser distinta a la anterior.';
      else if (error.code === 'weak_password') this.error = 'La contraseña es demasiado débil. Usa una más larga o con más variedad.';
      else this.error = 'No se pudo cambiar la contraseña. Intenta de nuevo.';
      return;
    }
    this.estado = 'hecho';
  },
}));

window.Alpine = Alpine;
Alpine.start();