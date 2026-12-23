import { supabase } from "./supabase.js";
import { DIAS_RESPALDO } from "./modulos/respaldo.js";
import { hoyISO, sumarDias, diasEntre, periodosAdeudados, inicioDeMes, sumarMeses } from "./utils.js";

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

// Trae todas las filas aunque pasen de 1000 (límite de la API)
async function traerTodo(construir) {
  const filas = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await construir().range(i, i + 999);
    if (error) return { error };
    filas.push(...data);
    if (data.length < 1000) break;
  }
  return { data: filas };
}

// Con cuántos días de anticipación se avisa que un contrato termina
export const DIAS_AVISO_VENCIMIENTO = 30;

// Contratos activos con rentas atrasadas y contratos por vencer (o ya vencidos sin cerrar)
export async function cargarAvisos() {
  const hoy = hoyISO();
  const desdeSerie = sumarMeses(hoy, -5);

  const [contr, cob, abiertos, unis, pagos, resp] = await Promise.all([
    supabase
      .from("contratos")
      .select(
        "id, monto_renta, frecuencia_pago, fecha_inicio, fecha_fin, unidades(identificador, nivel, propiedades(nombre)), arrendatarios(nombre)",
      )
      .eq("estado", "activo"),
    supabase.from("v_cobranza").select("contrato_id, cubierto_hasta, dias_atraso"),
    supabase
      .from("mantenimientos")
      .select("id", { count: "exact", head: true })
      .neq("estado", "hecho"),
    supabase.from("unidades").select("id", { count: "exact", head: true }),
    traerTodo(() =>
      supabase
        .from("pagos")
        .select("fecha_pago, monto")
        .is("anulado_en", null)
        .gte("fecha_pago", desdeSerie)
        .order("fecha_pago")
        .order("id"),
    ),
    supabase.from("respaldos").select("fecha").order("fecha", { ascending: false }).limit(1),
  ]);

  const error = contr.error ?? cob.error ?? pagos.error;
  if (error) {
    console.error(error);
    return null;
  }

  const limite = sumarDias(hoy, DIAS_AVISO_VENCIMIENTO);
  const cobMapa = new Map(cob.data.map((c) => [c.contrato_id, c]));

  const base = (c) => ({
    id: c.id,
    arrendatario: c.arrendatarios?.nombre ?? "—",
    lugar: c.unidades
      ? `${c.unidades.propiedades?.nombre ?? "—"} · ${c.unidades.identificador}`
      : "—",
  });

  const atrasadas = [];
  const porVencer = [];

  // Periodos ya pagados de los contratos atrasados (para no contar como adeudo un periodo que sí se pagó después de un hueco)
  const pagadosPor = new Map();
  const conAtraso = contr.data.filter((c) => Number(cobMapa.get(c.id)?.dias_atraso ?? 0) > 0);
  if (conAtraso.length > 0) {
    const desde = conAtraso.map((c) => cobMapa.get(c.id).cubierto_hasta).sort()[0];
    const { data: periodos } = await supabase
      .from("pagos")
      .select("contrato_id, periodo_inicio, periodo_fin")
      .is("anulado_en", null)
      .in("contrato_id", conAtraso.map((c) => c.id))
      .gt("periodo_fin", desde);
    for (const p of periodos ?? []) {
      if (!pagadosPor.has(p.contrato_id)) pagadosPor.set(p.contrato_id, []);
      pagadosPor.get(p.contrato_id).push(p);
    }
  }

  for (const c of contr.data) {
    const v = cobMapa.get(c.id);
    const atraso = Number(v?.dias_atraso ?? 0);

    if (atraso > 0) {
      // Adeudo estimado: periodos ya iniciados y no cubiertos, a la renta actual
      const periodos = periodosAdeudados(v.cubierto_hasta, hoy, c.frecuencia_pago, pagadosPor.get(c.id));
      atrasadas.push({ ...base(c), dias: atraso, adeudo: periodos * Number(c.monto_renta) });
    }

    if (c.fecha_fin && c.fecha_fin <= limite) {
      const vencido = c.fecha_fin < hoy;
      porVencer.push({
        ...base(c),
        fecha_fin: c.fecha_fin,
        vencido,
        // negativo = ya venció hace tantos días
        dias: vencido ? -diasEntre(c.fecha_fin, hoy) + 1 : diasEntre(hoy, c.fecha_fin) - 1,
      });
    }
  }

  atrasadas.sort((a, b) => b.dias - a.dias);
  porVencer.sort((a, b) => a.fecha_fin.localeCompare(b.fecha_fin));

  // Ingresos de los últimos 6 meses (el último es el mes en curso)
  const serie = Array.from({ length: 6 }, (_, i) => {
    const inicio = sumarMeses(hoy, i - 5);
    return { clave: inicio.slice(0, 7), etiqueta: MESES[Number(inicio.slice(5, 7)) - 1], total: 0, actual: i === 5 };
  });
  for (const p of pagos.data) {
    const m = serie.find((x) => x.clave === p.fecha_pago.slice(0, 7));
    if (m) m.total += Number(p.monto);
  }
  const serieMax = Math.max(1, ...serie.map((x) => x.total));
  const unidades = unis.count ?? 0;

  return {
    resumen: {
      ingresosMes: serie[5].total,
      ingresosMesPrevio: serie[4].total,
      serie,
      serieMax,
      total6: serie.reduce((s, x) => s + x.total, 0),
      ocupadas: contr.data.length,
      unidades,
      ocupacionPct: unidades ? Math.min(100, (contr.data.length / unidades) * 100) : 0,
    },
    atrasadas,
    adeudoTotal: atrasadas.reduce((s, x) => s + x.adeudo, 0),
    porVencer,
    abiertos: abiertos.count ?? 0,
    respaldo: infoRespaldo(resp),
  };

  
// Si la tabla de respaldos aún no existe, no se molesta con avisos
function infoRespaldo(resp) {
  if (resp.error) return { vencido: false, ultima: null, dias: 0, disponible: false };
  const ultima = resp.data?.[0]?.fecha ?? null;
  const dias = ultima ? Math.floor((Date.now() - new Date(ultima).getTime()) / 86400000) : null;
  return { vencido: ultima === null || dias >= DIAS_RESPALDO, ultima, dias, disponible: true };
}
}
