/**
 * BC and WA courses you can pick instead of typing in the pars, built from
 * TheGrint's scorecards by `scripts/build-course-catalog.js`.
 */
import data from '@/data/courses.json';

export type CatalogCourse = {
  /** TheGrint's course id. */
  id: number;
  name: string;
  city: string;
  region: 'BC' | 'WA';
  pars: number[];
};

export const CATALOG = data as CatalogCourse[];

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Courses where every word typed starts a word of the name or city, so
 * "uni van" finds University Golf Club in Vancouver. Names starting with
 * what was typed come first, then other name matches, then city matches.
 */
export function searchCatalog(query: string, courses: CatalogCourse[] = CATALOG, limit = 8): CatalogCourse[] {
  const typed = words(query);
  if (typed.length === 0) return [];
  const matches: { course: CatalogCourse; rank: number }[] = [];
  for (const course of courses) {
    const name = words(course.name);
    const all = [...name, ...words(course.city)];
    if (!typed.every((t) => all.some((w) => w.startsWith(t)))) continue;
    const rank = name[0]?.startsWith(typed[0]) ? 0 : name.some((w) => w.startsWith(typed[0])) ? 1 : 2;
    matches.push({ course, rank });
  }
  matches.sort((a, b) => a.rank - b.rank || a.course.name.localeCompare(b.course.name));
  return matches.slice(0, limit).map((m) => m.course);
}
