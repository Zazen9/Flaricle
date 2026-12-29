/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const DEFAULT_RECS_ROTATION_TIME = 60 * 60 * 1000; // 1 hour
const DEFAULT_RECS_IMPRESSION_EXPIRE_TIME = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_LIFETIME_CAP = 500; // Guard against misconfiguration on the server

type FlightHistory = Record<string, number[]>;
type StoryHistory = Record<string, number>;

interface SponsoredStory {
  flight_id: string | number;
  caps?: { lifetime?: number; flight?: { count: number; period: number } };
}

export function belowFrequencyCap(
  impressions: FlightHistory,
  spoc: SponsoredStory
) {
  const flightImpressions = impressions[spoc.flight_id];
  if (!flightImpressions) {
    return true;
  }

  const lifetime = spoc.caps && spoc.caps.lifetime;

  const lifeTimeCap = Math.min(lifetime || MAX_LIFETIME_CAP, MAX_LIFETIME_CAP);
  const lifeTimeCapExceeded = flightImpressions.length >= lifeTimeCap;
  if (lifeTimeCapExceeded) {
    return false;
  }

  const flightCap = spoc.caps && spoc.caps.flight;
  if (flightCap) {
    const flightCapExceeded =
      flightImpressions.filter(i => Date.now() - i < flightCap.period * 1000)
        .length >= flightCap.count;
    return !flightCapExceeded;
  }
  return true;
}

export function appendFlightImpression(
  impressions: FlightHistory,
  flightId: string | number
) {
  const timeStamps = impressions[flightId] || [];
  timeStamps.push(Date.now());
  return { ...impressions, [flightId]: timeStamps };
}

export function firstStoryImpression(
  impressions: StoryHistory,
  recId: string | number
): StoryHistory | null {
  return impressions[recId] ? null : { ...impressions, [recId]: Date.now() };
}

export function isExpiredStoryImpression(impression: number) {
  return Date.now() - impression >= DEFAULT_RECS_IMPRESSION_EXPIRE_TIME;
}

export function removeExpiredImpressions<T>(
  impressions: Record<string, T>,
  isExpired: (value: T) => boolean
) {
  let changed = false;
  for (const id of Object.keys(impressions)) {
    if (isExpired(impressions[id])) {
      delete impressions[id];
      changed = true;
    }
  }
  return changed;
}

export function rotateRecommendations<T extends { id: string | number }>(
  recommendations: T[],
  impressions?: StoryHistory
): T[] {
  // If we have no impressions, don't bother checking.
  if (!impressions) {
    return recommendations;
  }

  const expired: T[] = [];
  const active: T[] = [];
  for (const item of recommendations) {
    if (
      impressions[item.id] &&
      Date.now() - impressions[item.id] >= DEFAULT_RECS_ROTATION_TIME
    ) {
      expired.push(item);
    } else {
      active.push(item);
    }
  }
  return active.concat(expired);
}
