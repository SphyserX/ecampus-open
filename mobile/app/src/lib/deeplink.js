// Lien du widget vers un jour de l'agenda : « #/calendar/20270104 » rend « 2027-01-04 » ; null pour une route ordinaire.
export function calendarDay(hash) {
  const day = hash.match(/^#\/calendar\/(\d{4})(\d\d)(\d\d)$/);
  return day ? `${day[1]}-${day[2]}-${day[3]}` : null;
}
