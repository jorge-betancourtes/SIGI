// Texto del contrato de arrendamiento (formato general, solo para imprimir).
// Recibe un contrato con sus datos anidados (unidad, propiedad, propietarios, arrendatario)
// y devuelve el documento ya armado: las cláusulas cambian según la frecuencia de pago,
// si hay o no fecha de fin y el tipo de unidad. Lo que el sistema no captura sale en blanco.

import { formatoFecha, formatoMoneda, montoEnLetras, deISO } from './utils.js';

// Ajusta aquí los valores que el cliente quiera cambiar
const AVISO_DIAS = 30; // aviso previo para terminar un contrato sin fecha de fin
const BLANCO = '____________________';
const BLANCO_CORTO = '__________';
const BLANCO_MEDIO = '________________';
const BLANCO_LARGO = '________________________________________';

const ORDINALES = [
  'PRIMERA', 'SEGUNDA', 'TERCERA', 'CUARTA', 'QUINTA', 'SEXTA', 'SÉPTIMA', 'OCTAVA', 'NOVENA',
  'DÉCIMA', 'DÉCIMA PRIMERA', 'DÉCIMA SEGUNDA', 'DÉCIMA TERCERA', 'DÉCIMA CUARTA',
  'DÉCIMA QUINTA', 'DÉCIMA SEXTA', 'DÉCIMA SÉPTIMA',
];

const DIAS = {
  lunes: 'lunes', martes: 'martes', miercoles: 'miércoles', jueves: 'jueves',
  viernes: 'viernes', sabado: 'sábado', domingo: 'domingo',
};
const DIA_POR_NUMERO = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const TIPOS = {
  departamento: { articulo: 'el', nombre: 'departamento' },
  piso_completo: { articulo: 'el', nombre: 'piso completo' },
  local: { articulo: 'el', nombre: 'local comercial' },
  bodega: { articulo: 'la', nombre: 'bodega' },
};

// Un renglón por llenar que ocupa todo el ancho que queda en la línea
const LINEA = Symbol('linea');
const partes = (...xs) => xs.map((x) => (x === LINEA ? { linea: true } : { texto: x }));

const fechaLarga = (iso) => formatoFecha(iso, { day: 'numeric', month: 'long', year: 'numeric' });
const o = (v, blanco = BLANCO) => (String(v ?? '').trim() ? String(v).trim() : blanco);

function unir(lista) {
  if (lista.length <= 1) return lista[0] ?? '';
  return `${lista.slice(0, -1).join(', ')} y ${lista[lista.length - 1]}`;
}

function persona(p) {
  if (p.tipo_persona === 'moral') {
    return `${p.nombre}, representada en este acto por ${o(p.representante_legal)}`;
  }
  return p.nombre;
}

function nivelTexto(nivel) {
  const n = String(nivel ?? '').trim();
  if (!n) return '';
  const norm = n.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (norm === 'pb' || norm.includes('planta baja')) return 'la planta baja';
  if (/^-?\d+$/.test(n)) return `el nivel ${n}`;
  return n;
}

function domicilioInmueble(p) {
  const partes = [
    p.direccion,
    p.entre_calles ? `entre ${p.entre_calles}` : '',
    p.colonia ? `colonia ${p.colonia}` : '',
    p.codigo_postal ? `C.P. ${p.codigo_postal}` : '',
    p.municipio,
    p.estado,
  ].filter((x) => String(x ?? '').trim());
  return partes.join(', ');
}

function descripcionUnidad(u, domicilio) {
  const t = TIPOS[u.tipo] ?? TIPOS.departamento;
  let texto = `${t.articulo} ${t.nombre} identificad${t.articulo === 'la' ? 'a' : 'o'} como «${u.identificador}»`;
  const nivel = nivelTexto(u.nivel);
  if (nivel) texto += `, en ${nivel}`;
  texto += ` del inmueble ubicado en ${domicilio}`;
  const extras = [];
  if (u.dimensiones_m2) extras.push(`una superficie aproximada de ${Number(u.dimensiones_m2)} m²`);
  if (u.tipo === 'departamento' && u.numero_recamaras) {
    extras.push(`${u.numero_recamaras} ${Number(u.numero_recamaras) === 1 ? 'recámara' : 'recámaras'}`);
  }
  if (extras.length) texto += `, con ${unir(extras)}`;
  texto += '.';
  if (String(u.descripcion ?? '').trim()) texto += ` Características: ${u.descripcion.trim().replace(/\.$/, '')}.`;
  return texto;
}

function usoUnidad(u) {
  switch (u.tipo) {
    case 'departamento':
      return 'EL ARRENDATARIO destinará el inmueble exclusivamente para casa habitación suya y de su familia.';
    case 'local':
      return `EL ARRENDATARIO destinará el inmueble exclusivamente para uso comercial, con el giro de ${BLANCO}.`;
    case 'bodega':
      return `EL ARRENDATARIO destinará el inmueble exclusivamente para almacén o bodega de ${BLANCO}.`;
    default:
      return `EL ARRENDATARIO destinará el inmueble exclusivamente para el siguiente uso: ${BLANCO} (habitacional, comercial u oficinas).`;
  }
}

// Frase de la renta y de cuándo se paga, según la frecuencia del contrato
function textoRenta(c) {
  const monto = `${formatoMoneda(c.monto_renta)} ${montoEnLetras(c.monto_renta)}`;
  switch (c.frecuencia_pago) {
    case 'diario':
      return `${monto} diarios, pagaderos cada día de ocupación.`;
    case 'semanal': {
      const dia = DIAS[c.dia_corte_semanal] ?? DIA_POR_NUMERO[deISO(c.fecha_inicio).getDay()];
      return `${monto} semanales, pagaderos cada semana, a más tardar el día ${dia}.`;
    }
    case 'quincenal':
      return `${monto} por cada quincena, pagaderos los días 15 y último de cada mes.`;
    default: {
      const dia = c.dia_corte_mensual ?? deISO(c.fecha_inicio).getDate();
      return `${monto} mensuales, pagaderos cada mes, a más tardar el día ${dia} (o el último día del mes cuando éste no tenga ese día).`;
    }
  }
}

export function armarContrato(c) {
  const u = c.unidades ?? {};
  const p = u.propiedades ?? {};
  const a = c.arrendatarios ?? {};
  const propietarios = (p.propiedad_propietarios ?? []).map((x) => x.propietarios).filter(Boolean);
  const domicilio = domicilioInmueble(p);
  const lugar = [p.municipio, p.estado].filter((x) => String(x ?? '').trim()).join(', ');
  const sinFin = !c.fecha_fin;
  const comercial = u.tipo === 'local' || u.tipo === 'bodega';
  const arrendador = propietarios.length ? unir(propietarios.map(persona)) : BLANCO;
  const arrendatario = persona(a);
  const plural = propietarios.length > 1;

  // ---------- Declaraciones ----------
  const dom1 = String(propietarios[0]?.domicilio ?? '').trim();
  const idTipo = String(a.tipo_identificacion ?? '').trim();
  const idNum = String(a.numero_identificacion ?? '').trim();
  const domArrendatario = String(a.domicilio ?? '').trim();
  const declaraciones = [
    {
      titulo: 'I. Declara EL ARRENDADOR:',
      items: [
        partes(`Ser legítimo${plural ? 's' : ''} propietario${plural ? 's' : ''} del inmueble ubicado en ${domicilio}, y contar con la capacidad y las facultades necesarias para darlo en arrendamiento.`),
        dom1
          ? partes(`Que su domicilio para recibir notificaciones es ${dom1}.`)
          : partes('Que su domicilio para recibir notificaciones es ', LINEA, '.'),
      ],
    },
    {
      titulo: 'II. Declara EL ARRENDATARIO:',
      items: [
        partes('Tener capacidad legal para obligarse en los términos de este contrato.'),
        partes('Identificarse con ', idTipo || LINEA, ' número ', idNum || LINEA, '.'),
        domArrendatario
          ? partes(`Que tiene su domicilio en ${domArrendatario}.`)
          : partes('Que tiene su domicilio en ', LINEA, '.'),
        partes('Conocer el inmueble y estar conforme con el estado en que lo recibe.'),
      ],
    },
  ];

  // ---------- Cláusulas ----------
  const cl = [];
  const add = (titulo, ...texto) => cl.push({ titulo, texto });

  add('OBJETO', `EL ARRENDADOR da en arrendamiento a EL ARRENDATARIO, y éste lo recibe, ${descripcionUnidad(u, domicilio)} En adelante se le llamará «el inmueble».`);

  add('DESTINO', usoUnidad(u));

  if (sinFin) {
    add(
      'VIGENCIA',
      `Este contrato es por tiempo indeterminado y comienza el ${fechaLarga(c.fecha_inicio)}.`,
      `Cualquiera de las partes podrá darlo por terminado en cualquier momento, avisando a la otra por escrito con al menos ${AVISO_DIAS} días naturales de anticipación. Durante ese aviso EL ARRENDATARIO seguirá pagando la renta hasta entregar el inmueble.`,
    );
  } else {
    add(
      'VIGENCIA',
      `El plazo de este contrato es forzoso para ambas partes: comienza el ${fechaLarga(c.fecha_inicio)} y termina el ${fechaLarga(c.fecha_fin)}.`,
      'Al vencer el plazo, EL ARRENDATARIO entregará el inmueble, salvo que las partes acuerden por escrito una prórroga o celebren un nuevo contrato.',
    );
  }

  const renta = [`La renta pactada es de ${textoRenta(c)}`];
  if (comercial) renta.push('A la renta se sumará el Impuesto al Valor Agregado (IVA) cuando legalmente corresponda.');
  renta.push(
    sinFin
      ? `EL ARRENDADOR podrá actualizar la renta avisando por escrito con al menos ${AVISO_DIAS} días naturales de anticipación. Si EL ARRENDATARIO no está de acuerdo, podrá terminar el contrato conforme a la cláusula de vigencia.`
      : 'La renta no cambiará durante el plazo forzoso del contrato.',
  );
  add('RENTA', ...renta);

  add(
    'FORMA DE PAGO',
    'EL ARRENDATARIO pagará la renta en el domicilio de EL ARRENDADOR o mediante transferencia o depósito a la cuenta que éste le indique, sin necesidad de requerimiento previo. EL ARRENDADOR entregará un recibo por cada pago recibido, y solo con ese recibo se acredita el pago.',
    `Si la renta no se paga puntualmente, EL ARRENDATARIO pagará un interés moratorio de ${BLANCO_CORTO} % mensual sobre el importe vencido. EL ARRENDATARIO no podrá retener la renta por ningún motivo.`,
  );

  add(
    'DEPÓSITO EN GARANTÍA',
    `EL ARRENDATARIO entrega en este acto la cantidad de $${BLANCO_MEDIO} (${BLANCO_LARGO}) como depósito en garantía. Se devolverá al terminar el contrato y entregar el inmueble, dentro de los ${BLANCO_MEDIO} días siguientes, una vez descontados los adeudos de renta y servicios y los daños que no sean por el uso normal. El depósito no podrá aplicarse al pago de la renta.`,
  );

  const servicios = [];
  if (String(u.numero_contrato_cfe ?? '').trim()) servicios.push(`energía eléctrica (contrato CFE número ${u.numero_contrato_cfe.trim()})`);
  else servicios.push('energía eléctrica');
  if (String(u.numero_contrato_agua ?? '').trim()) servicios.push(`agua (contrato número ${u.numero_contrato_agua.trim()})`);
  else servicios.push('agua');
  add(
    'SERVICIOS',
    `Los servicios de ${unir(servicios)}, así como cualquier otro que contrate EL ARRENDATARIO (gas, internet, teléfono y similares), serán pagados por éste desde la entrega del inmueble. Al devolverlo, presentará los recibos más recientes sin adeudo.`,
  );

  add(
    'CONSERVACIÓN Y MEJORAS',
    'EL ARRENDATARIO recibe el inmueble en buen estado y se obliga a conservarlo así, haciendo por su cuenta las reparaciones menores por el uso diario. Las reparaciones mayores o estructurales que no sean por culpa de EL ARRENDATARIO corresponden a EL ARRENDADOR.',
    'EL ARRENDATARIO no podrá hacer obras, modificaciones ni mejoras sin permiso previo y por escrito de EL ARRENDADOR; las que se hagan quedarán en beneficio del inmueble sin que EL ARRENDADOR tenga que pagarlas.',
  );

  add(
    'PROHIBICIONES',
    'EL ARRENDATARIO no podrá subarrendar, traspasar ni ceder total o parcialmente el inmueble ni este contrato sin permiso previo y por escrito de EL ARRENDADOR.',
    'Tampoco podrá realizar actividades ilícitas, peligrosas o que molesten a los vecinos, ni guardar en el inmueble sustancias inflamables, explosivas o contaminantes.',
  );

  add(
    'INSPECCIÓN',
    'EL ARRENDADOR podrá revisar el estado del inmueble previo aviso a EL ARRENDATARIO y en horas razonables. EL ARRENDATARIO dará las facilidades necesarias.',
  );

  add(
    'RESCISIÓN',
    'Serán causas de rescisión de este contrato: a) la falta de pago puntual de la renta; b) usar el inmueble para un fin distinto al pactado; c) subarrendar o traspasar sin autorización; d) causar daños graves al inmueble; y e) incumplir cualquier otra obligación de este contrato.',
    'En esos casos EL ARRENDADOR podrá exigir la desocupación y entrega inmediata del inmueble y el pago de lo que se le adeude.',
  );

  add(
    'ENTREGA AL TERMINAR',
    'Al terminar el contrato, EL ARRENDATARIO entregará el inmueble desocupado, limpio y en las mismas condiciones en que lo recibió, salvo el desgaste normal por el uso, junto con las llaves y los recibos de servicios sin adeudo. Mientras no lo entregue, seguirá obligado a pagar la renta.',
  );

  const aval = String(a.aval_nombre ?? '').trim();
  if (aval) {
    add(
      'FIADOR',
      `${aval} se constituye como fiador y obligado solidario de EL ARRENDATARIO por todas las obligaciones de este contrato, renunciando a los beneficios de orden, excusión y exclusión. Su obligación subsiste hasta que EL ARRENDATARIO entregue el inmueble y cubra todo lo que adeude, aunque el contrato se prorrogue.`,
    );
  }

  add(
    'NOTIFICACIONES',
    'Para cualquier aviso relacionado con este contrato, las partes señalan los domicilios indicados en sus declaraciones. EL ARRENDATARIO recibirá avisos también en el propio inmueble arrendado mientras lo ocupe.',
  );

  add(
    'LEY Y TRIBUNALES',
    `Para la interpretación y cumplimiento de este contrato, las partes se someten a las leyes aplicables y a los tribunales competentes de ${o(lugar)}, renunciando a cualquier otro fuero que pudiera corresponderles por su domicilio presente o futuro.`,
  );

  const clausulas = cl.map((x, i) => ({ ...x, num: ORDINALES[i] ?? `${i + 1}` }));

  // ---------- Firmas ----------
  // Cada propietario firma en su propio espacio
  const firmasArrendador = propietarios.length
    ? propietarios.map((x) => ({
        rol: 'EL ARRENDADOR',
        nombre: x.tipo_persona === 'moral' ? `${x.nombre}, por conducto de ${o(x.representante_legal)}` : x.nombre,
      }))
    : [{ rol: 'EL ARRENDADOR', nombre: '' }];
  const firmas = [...firmasArrendador, { rol: 'EL ARRENDATARIO', nombre: a.nombre ?? '' }];
  if (aval) firmas.push({ rol: 'EL FIADOR', nombre: aval });

  return {
    folio: c.id,
    titulo: 'CONTRATO DE ARRENDAMIENTO',
    intro: `Contrato de arrendamiento que celebran, por una parte, ${arrendador}, a quien en lo sucesivo se le llamará «EL ARRENDADOR»; y por la otra, ${arrendatario}, a quien en lo sucesivo se le llamará «EL ARRENDATARIO», de acuerdo con las siguientes declaraciones y cláusulas:`,
    declaraciones,
    clausulas,
    cierre: `Leído que fue este contrato y enteradas las partes de su contenido y alcance, lo firman de conformidad por duplicado${lugar ? ` en ${lugar}` : ` en ${BLANCO}`}, el ${fechaLarga(c.fecha_inicio)}.`,
    estadoInmueble: 'Observaciones sobre el estado en que se entrega el inmueble:',
    firmas,
    testigos: true,
  };
}