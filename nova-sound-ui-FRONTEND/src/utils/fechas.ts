// Fechas en hora local del navegador (la de la planta).
// La BD guarda las marcas de tiempo en UTC: se convierten aquí para mostrarlas y compararlas.

const dos = (n: number) => String(n).padStart(2, '0');

// Fecha de hoy AAAA-MM-DD en hora local (no UTC: después de las 18:00 en México UTC ya es "mañana")
export function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

// Marca de tiempo de la BD (ISO con Z) → "AAAA-MM-DD HH:MM:SS" en hora local
export function aFechaHoraLocal(valor: unknown): string {
  if (!valor) return '';
  const d = new Date(String(valor));
  if (Number.isNaN(d.getTime())) return String(valor).replace('T', ' ').substring(0, 19);
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`;
}

// Suma días a una fecha AAAA-MM-DD (sin saltos por cambio de horario)
export function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(a, m - 1, d + dias);
  return `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())}`;
}

// Texto "AAAA-MM-DD HH:MM:SS" que viene en UTC desde la BD → hora local para mostrar en pantalla
export function utcTextoALocal(texto: string): string {
  if (!texto) return '';
  return aFechaHoraLocal(`${texto.replace(' ', 'T')}Z`);
}
