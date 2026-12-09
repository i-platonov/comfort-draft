import { describe, expect, it } from 'vitest';
import { archiveUrl, climateFromDaily, fetchClimate, searchPlaces, searchUrl } from './openMeteo';

/** Daily dates from one day to another, as ISO strings. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

const fakeFetch = (body: unknown, ok = true) => async (url: string) => {
  calls.push(url);
  return { ok, status: ok ? 200 : 503, json: async () => body };
};
let calls: string[] = [];

describe('climate from daily temperatures', () => {
  it('takes the mean of the daily means for the mean annual temperature', () => {
    const dates = days('2020-07-01', '2021-06-30');
    const means = dates.map((_, i) => (i % 2 === 0 ? 4 : 10));
    expect(climateFromDaily(dates, means, means)?.meanAnnualC).toBe(7);
  });

  it('takes the median, over the winters, of each winter\'s lowest daily minimum', () => {
    const dates = days('2020-07-01', '2023-06-30');
    const minima = dates.map(() => 0);
    minima[dates.indexOf('2020-12-31')] = -10;
    minima[dates.indexOf('2022-01-10')] = -18;
    minima[dates.indexOf('2023-02-01')] = -4;
    const result = climateFromDaily(dates, dates.map(() => 5), minima)!;
    expect(result.winters).toBe(3);
    expect(result.outdoorDesignC).toBe(-10);
  });

  it('counts a cold night over New Year in one winter, not two', () => {
    const dates = days('2020-07-01', '2021-06-30');
    const minima = dates.map(() => 0);
    minima[dates.indexOf('2021-01-01')] = -20;
    expect(climateFromDaily(dates, minima, minima)?.outdoorDesignC).toBe(-20);
  });

  it('skips gaps, leaves out winters with too little data, and is null with nothing usable', () => {
    const dates = days('2020-07-01', '2021-06-30');
    const values: Array<number | null> = dates.map((_, i) => (i === 10 ? null : 3));
    expect(climateFromDaily(dates, values, values)).toMatchObject({ meanAnnualC: 3, outdoorDesignC: 3 });
    expect(climateFromDaily(dates.slice(0, 100), values.slice(0, 100), values.slice(0, 100))).toBeNull();
    expect(climateFromDaily([], [], [])).toBeNull();
  });
});

describe('Open-Meteo requests', () => {
  it('build the geocoding and archive URLs', () => {
    expect(searchUrl(' Brno ', 'cs')).toBe('https://geocoding-api.open-meteo.com/v1/search?name=Brno&count=5&language=cs&format=json');
    expect(archiveUrl(49.19522, 16.60796, 1991, 2020)).toBe(
      'https://archive-api.open-meteo.com/v1/archive?latitude=49.1952&longitude=16.6080&start_date=1991-01-01&end_date=2020-12-31&daily=temperature_2m_mean,temperature_2m_min&timezone=auto',
    );
  });

  it('read the places found, dropping malformed ones', async () => {
    calls = [];
    const places = await searchPlaces('Brno', 'en', fakeFetch({ results: [{ name: 'Brno', latitude: 49.2, longitude: 16.6, country: 'Czechia', admin1: 'South Moravian' }, { name: 'Broken' }] }));
    expect(places).toEqual([{ name: 'Brno', latitude: 49.2, longitude: 16.6, country: 'Czechia', admin1: 'South Moravian' }]);
    expect(await searchPlaces('Nowhere', 'en', fakeFetch({}))).toEqual([]);
    expect(await searchPlaces('  ', 'en', fakeFetch({}))).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it('ask for the 1991–2020 climate normal period and work the figures out from it', async () => {
    calls = [];
    const time = days('2000-07-01', '2001-06-30');
    const estimate = await fetchClimate(49.2, 16.6, fakeFetch({ daily: { time, temperature_2m_mean: time.map(() => 2), temperature_2m_min: time.map(() => -3) } }));
    expect(calls[0]).toContain('start_date=1991-01-01&end_date=2020-12-31');
    expect(estimate).toMatchObject({ fromYear: 1991, toYear: 2020, meanAnnualC: 2, outdoorDesignC: -3 });
  });

  it('report a service that is down, or a place with no data', async () => {
    await expect(searchPlaces('Brno', 'en', fakeFetch({}, false))).rejects.toThrow(/503/);
    await expect(fetchClimate(0, 0, fakeFetch({ daily: { time: [], temperature_2m_mean: [], temperature_2m_min: [] } }))).rejects.toThrow(/no temperatures/);
  });
});
