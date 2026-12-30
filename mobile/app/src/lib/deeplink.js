// Lien du widget vers un jour de l'agenda : « #/calendar/20270104 » rend « 2027-01-04 » ; null pour une route ordinaire
// ou un jour qui n'existe pas.
export function calendarDay(hash) {
  const day = hash.match(/^#\/calendar\/(\d{4})(\d\d)(\d\d)$/);
  const key = day && `${day[1]}-${day[2]}-${day[3]}`, at = new Date(`${key}T12:00:00Z`);
  return key && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(key) ? key : null;
}
