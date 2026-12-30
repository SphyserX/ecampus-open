// Liens du widget qui ne sont pas des écrans : « #/task/12 » ouvre la feuille d'une tâche, « #/calendar/20270104 »
// l'agenda à ce jour. Rend { go, task } ou { go, day }, ou null pour une route ordinaire.
export function deepLink(hash) {
  const task = hash.match(/^#\/task\/(\d+)$/);
  if (task) return { task: Number(task[1]), go: '#/' };
  const day = hash.match(/^#\/calendar\/(\d{4})(\d\d)(\d\d)$/);
  return day ? { day: `${day[1]}-${day[2]}-${day[3]}`, go: '#/calendar' } : null;
}
