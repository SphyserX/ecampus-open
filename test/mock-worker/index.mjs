// Faux eCampus déployable comme Worker, pour tester l'appli sur la vraie plateforme avec des données inventées.
import { mockMoodle } from '../../scripts/mock-moodle.mjs';

const m = mockMoodle({ courses: 15, assignmentsPerCourse: 3 });
export default { fetch: (request) => m.handle(request) };
