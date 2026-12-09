/**
 * Outdoor design and mean annual temperature for a place, from Open-Meteo's free APIs
 * (no key, CORS-enabled; weather data by Open-Meteo.com, CC BY 4.0): the geocoding API turns
 * a place name into coordinates, and the historical-weather archive (ERA5 reanalysis) gives
 * daily temperatures over the 1991–2020 climate normal period, from which both figures are
 * worked out.
 *
 * EN 12831 defines the design temperature as the lowest two-day mean reached about every other
 * year, but reanalysis data smooths cold extremes: applied as written it came out 3–4 K too
 * warm against national tables (Brno −9 against −12). The median over the winters of each
 * winter's lowest daily minimum came out within about 3 K and mostly on the cold, safe side
 * (Brno −14, Prague −15, Ostrava −18, Munich −15 against −12, −12, −15, −16), so that is used.
 * These are estimates for a first design; the national annex value for the place takes
 * precedence.
 */

export interface Place {
  name: string;
  /** Region and country, for telling places of the same name apart. */
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
}

export interface ClimateEstimate {
  /** Median, over the winters, of each winter's lowest daily minimum temperature, rounded to a whole degree. */
  outdoorDesignC: number;
  /** Mean of the daily mean temperatures, to a tenth of a degree. */
  meanAnnualC: number;
  fromYear: number;
  toYear: number;
  /** How many winters the design temperature is the median of. */
  winters: number;
}

type Fetch = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
/** The climate normal period the estimate is made from. */
export const CLIMATE_PERIOD = { fromYear: 1991, toYear: 2020 } as const;
/** A winter (July to June) with fewer days of data than this is left out of the design temperature. */
const MIN_DAYS_PER_WINTER = 300;

export function searchUrl(query: string, language: string): string {
  return `${GEOCODING_URL}?name=${encodeURIComponent(query.trim())}&count=5&language=${encodeURIComponent(language)}&format=json`;
}

export function archiveUrl(latitude: number, longitude: number, fromYear: number, toYear: number): string {
  const at = (value: number) => value.toFixed(4);
  return `${ARCHIVE_URL}?latitude=${at(latitude)}&longitude=${at(longitude)}&start_date=${fromYear}-01-01&end_date=${toYear}-12-31&daily=temperature_2m_mean,temperature_2m_min&timezone=auto`;
}

/** Places matching a name, best first; empty when nothing matches. Throws when the service can't be reached. */
export async function searchPlaces(query: string, language: string, fetchFn: Fetch = fetch): Promise<Place[]> {
  if (query.trim() === '') return [];
  const response = await fetchFn(searchUrl(query, language));
  if (!response.ok) throw new Error(`Open-Meteo geocoding answered ${response.status}`);
  const body = (await response.json()) as { results?: Array<Record<string, unknown>> };
  return (body.results ?? []).flatMap((entry): Place[] => {
    const { name, latitude, longitude, admin1, country } = entry;
    if (typeof name !== 'string' || typeof latitude !== 'number' || typeof longitude !== 'number') return [];
    return [{ name, latitude, longitude, ...(typeof admin1 === 'string' ? { admin1 } : {}), ...(typeof country === 'string' ? { country } : {}) }];
  });
}

/**
 * The two figures from daily temperatures (ISO dates, daily means and daily minima, nulls for
 * gaps). Winters run July to June so a cold spell over New Year counts once. Null with no usable data.
 */
export function climateFromDaily(
  dates: readonly string[],
  means: ReadonlyArray<number | null>,
  minima: ReadonlyArray<number | null>,
): Omit<ClimateEstimate, 'fromYear' | 'toYear'> | null {
  const usable = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
  const meanValues = means.filter(usable);
  if (meanValues.length === 0) return null;
  const meanAnnualC = Math.round((meanValues.reduce((sum, value) => sum + value, 0) / meanValues.length) * 10) / 10;

  const winters = new Map<number, number[]>();
  dates.forEach((date, i) => {
    const value = minima[i];
    if (!usable(value)) return;
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const winter = month >= 7 ? year : year - 1;
    winters.set(winter, [...(winters.get(winter) ?? []), value]);
  });
  const coldest = [...winters.values()].filter((values) => values.length >= MIN_DAYS_PER_WINTER).map((values) => Math.min(...values));
  if (coldest.length === 0) return null;
  const sorted = [...coldest].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = sorted.length % 2 === 1 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { outdoorDesignC: Math.round(median), meanAnnualC, winters: sorted.length };
}

/** The estimate for a place over the climate normal period. Throws when the service can't be reached or has no data. */
export async function fetchClimate(latitude: number, longitude: number, fetchFn: Fetch = fetch): Promise<ClimateEstimate> {
  const { fromYear, toYear } = CLIMATE_PERIOD;
  const response = await fetchFn(archiveUrl(latitude, longitude, fromYear, toYear));
  if (!response.ok) throw new Error(`Open-Meteo archive answered ${response.status}`);
  const body = (await response.json()) as { daily?: { time?: unknown; temperature_2m_mean?: unknown; temperature_2m_min?: unknown } };
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const estimate = climateFromDaily(
    list(body.daily?.time) as string[],
    list(body.daily?.temperature_2m_mean) as Array<number | null>,
    list(body.daily?.temperature_2m_min) as Array<number | null>,
  );
  if (!estimate) throw new Error('Open-Meteo returned no temperatures for this place');
  return { ...estimate, fromYear, toYear };
}
