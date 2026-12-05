import { CATALOG, searchCatalog, type CatalogCourse } from '@/lib/catalog';

const course = (id: number, name: string, city: string, region: 'BC' | 'WA' = 'BC'): CatalogCourse => ({
  id,
  name,
  city,
  region,
  pars: Array(18).fill(4),
});

const courses = [
  course(1, 'University Golf Club', 'Vancouver'),
  course(2, 'Fraserview Golf Course', 'Vancouver'),
  course(3, 'Chambers Bay', 'University Place', 'WA'),
  course(4, 'Gleneagles Golf Course', 'West Vancouver'),
  course(5, 'Café Golf Links', 'Montréal'),
];

const names = (query: string) => searchCatalog(query, courses).map((c) => c.name);

describe('searchCatalog', () => {
  it('needs something typed', () => {
    expect(names('')).toEqual([]);
    expect(names('  - ')).toEqual([]);
  });

  it('matches the start of words in the name or city', () => {
    expect(names('fraser')).toEqual(['Fraserview Golf Course']);
    expect(names('uni van')).toEqual(['University Golf Club']);
    // "ver" is inside "Vancouver" but doesn't start a word.
    expect(names('ver')).toEqual([]);
  });

  it('puts names starting with the query first, then name matches, then city matches', () => {
    expect(names('uni')).toEqual(['University Golf Club', 'Chambers Bay']);
    expect(names('golf')).toEqual([
      'Café Golf Links',
      'Fraserview Golf Course',
      'Gleneagles Golf Course',
      'University Golf Club',
    ]);
    expect(names('van')).toEqual(['Fraserview Golf Course', 'Gleneagles Golf Course', 'University Golf Club']);
  });

  it('ignores case and accents', () => {
    expect(names('CAFE montreal')).toEqual(['Café Golf Links']);
  });

  it('stops at the limit', () => {
    expect(searchCatalog('golf', courses, 2)).toHaveLength(2);
  });
});

describe('CATALOG', () => {
  it('has whole 9- or 18-hole scorecards with real pars', () => {
    expect(CATALOG.length).toBeGreaterThan(0);
    for (const c of CATALOG) {
      expect([9, 18]).toContain(c.pars.length);
      for (const par of c.pars) expect([3, 4, 5, 6]).toContain(par);
      expect(['BC', 'WA']).toContain(c.region);
      expect(c.name.trim()).not.toBe('');
    }
  });

  it('lists each course once', () => {
    expect(new Set(CATALOG.map((c) => c.id)).size).toBe(CATALOG.length);
  });
});
