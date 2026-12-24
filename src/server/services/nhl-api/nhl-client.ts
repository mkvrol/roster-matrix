import type {
  NHLPlayerLanding,
  NHLRosterResponse,
  NHLStandingsResponse,
} from "@/lib/nhl-api-types";
import { fetchNhl } from "./nhl-fetch";

const NHL_API_BASE = "https://api-web.nhle.com/v1";

export { NHLApiError } from "./nhl-fetch";

export const nhlClient = {
  getStandings: () => fetchNhl<NHLStandingsResponse>(`${NHL_API_BASE}/standings/now`),

  getRoster: (teamAbbrev: string) =>
    fetchNhl<NHLRosterResponse>(`${NHL_API_BASE}/roster/${teamAbbrev}/current`),

  getPlayerLanding: (playerId: number) =>
    fetchNhl<NHLPlayerLanding>(`${NHL_API_BASE}/player/${playerId}/landing`),
};
