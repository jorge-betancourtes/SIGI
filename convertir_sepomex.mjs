// Convierte el catálogo oficial de SEPOMEX (CPdescarga.txt) a un CSV listo para
// importar en la tabla public.codigos_postales de Supabase.
//
// Uso:  node convertir_sepomex.mjs CPdescarga.txt
// Salida: codigos_postales.csv  (codigo_postal, municipio, estado, colonias)
// "colonias" lleva todas las colonias del CP separadas por "|", como espera la app.
import { readFileSync, writeFileSync } from "node:fs";

const entrada = process.argv[2];
if (!entrada) {
  console.error("Uso: node convertir_sepomex.mjs CPdescarga.txt");
  process.exit(1);
}

// El archivo oficial viene en latin1 (ISO-8859-1), no en UTF-8
const lineas = readFileSync(entrada).toString("latin1").split(/\r?\n/);

const inicio = lineas.findIndex((l) => l.toLowerCase().startsWith("d_codigo"));
if (inicio < 0) {
  console.error('No encontré la fila de encabezados (debe empezar con "d_codigo"). ¿Es el archivo correcto?');
  process.exit(1);
}
const cab = lineas[inicio].split("|").map((c) => c.trim().toLowerCase());
const iCp = cab.indexOf("d_codigo");
const iCol = cab.indexOf("d_asenta");
const iMun = cab.indexOf("d_mnpio");
const iEst = cab.indexOf("d_estado");
if ([iCp, iCol, iMun, iEst].includes(-1)) {
  console.error("Faltan columnas esperadas (d_codigo, d_asenta, D_mnpio, d_estado).");
  process.exit(1);
}

const porCp = new Map();
for (const linea of lineas.slice(inicio + 1)) {
  if (!linea.trim()) continue;
  const c = linea.split("|");
  const cp = (c[iCp] ?? "").trim().padStart(5, "0");
  if (!/^[0-9]{5}$/.test(cp)) continue;
  let reg = porCp.get(cp);
  if (!reg) {
    reg = { municipio: (c[iMun] ?? "").trim(), estado: (c[iEst] ?? "").trim(), colonias: new Set() };
    porCp.set(cp, reg);
  }
  const col = (c[iCol] ?? "").trim().replaceAll("|", " ");
  if (col) reg.colonias.add(col);
}

const q = (v) => `"${String(v).replaceAll('"', '""')}"`;
const filas = [["codigo_postal", "municipio", "estado", "colonias"].join(",")];
for (const cp of [...porCp.keys()].sort()) {
  const r = porCp.get(cp);
  const colonias = [...r.colonias].sort((a, b) => a.localeCompare(b, "es")).join("|");
  filas.push([q(cp), q(r.municipio), q(r.estado), q(colonias)].join(","));
}

// UTF-8 sin BOM, que es lo que espera Supabase
writeFileSync("codigos_postales.csv", filas.join("\n") + "\n", "utf8");
console.log(`Listo: ${porCp.size} códigos postales -> codigos_postales.csv`);
