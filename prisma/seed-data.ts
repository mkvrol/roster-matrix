// ──────────────────────────────────────────────
// Roster Matrix — the 32 NHL teams. Players, stats, contracts, injuries and
// trades are never seeded: the sync jobs load them from public sources.
// ──────────────────────────────────────────────

export interface TeamData {
  abbrev: string;
  nhlApiId: number;
  name: string;
  city: string;
  division: string;
  conference: string;
  primaryColor: string;
  secondaryColor: string;
}

export const TEAMS: TeamData[] = [
  { abbrev: "ANA", nhlApiId: 24, name: "Anaheim Ducks", city: "Anaheim", division: "Pacific", conference: "Western", primaryColor: "#F47A38", secondaryColor: "#B9975B" },
  { abbrev: "BOS", nhlApiId: 6, name: "Boston Bruins", city: "Boston", division: "Atlantic", conference: "Eastern", primaryColor: "#FFB81C", secondaryColor: "#000000" },
  { abbrev: "BUF", nhlApiId: 7, name: "Buffalo Sabres", city: "Buffalo", division: "Atlantic", conference: "Eastern", primaryColor: "#003087", secondaryColor: "#FFB81C" },
  { abbrev: "CGY", nhlApiId: 20, name: "Calgary Flames", city: "Calgary", division: "Pacific", conference: "Western", primaryColor: "#D2001C", secondaryColor: "#FAAF19" },
  { abbrev: "CAR", nhlApiId: 12, name: "Carolina Hurricanes", city: "Raleigh", division: "Metropolitan", conference: "Eastern", primaryColor: "#CC0000", secondaryColor: "#000000" },
  { abbrev: "CHI", nhlApiId: 16, name: "Chicago Blackhawks", city: "Chicago", division: "Central", conference: "Western", primaryColor: "#CF0A2C", secondaryColor: "#000000" },
  { abbrev: "COL", nhlApiId: 21, name: "Colorado Avalanche", city: "Denver", division: "Central", conference: "Western", primaryColor: "#6F263D", secondaryColor: "#236192" },
  { abbrev: "CBJ", nhlApiId: 29, name: "Columbus Blue Jackets", city: "Columbus", division: "Metropolitan", conference: "Eastern", primaryColor: "#002654", secondaryColor: "#CE1126" },
  { abbrev: "DAL", nhlApiId: 25, name: "Dallas Stars", city: "Dallas", division: "Central", conference: "Western", primaryColor: "#006847", secondaryColor: "#8F8F8C" },
  { abbrev: "DET", nhlApiId: 17, name: "Detroit Red Wings", city: "Detroit", division: "Atlantic", conference: "Eastern", primaryColor: "#CE1126", secondaryColor: "#FFFFFF" },
  { abbrev: "EDM", nhlApiId: 22, name: "Edmonton Oilers", city: "Edmonton", division: "Pacific", conference: "Western", primaryColor: "#041E42", secondaryColor: "#FF4C00" },
  { abbrev: "FLA", nhlApiId: 13, name: "Florida Panthers", city: "Sunrise", division: "Atlantic", conference: "Eastern", primaryColor: "#041E42", secondaryColor: "#C8102E" },
  { abbrev: "LAK", nhlApiId: 26, name: "Los Angeles Kings", city: "Los Angeles", division: "Pacific", conference: "Western", primaryColor: "#111111", secondaryColor: "#A2AAAD" },
  { abbrev: "MIN", nhlApiId: 30, name: "Minnesota Wild", city: "Saint Paul", division: "Central", conference: "Western", primaryColor: "#154734", secondaryColor: "#A6192E" },
  { abbrev: "MTL", nhlApiId: 8, name: "Montreal Canadiens", city: "Montreal", division: "Atlantic", conference: "Eastern", primaryColor: "#AF1E2D", secondaryColor: "#192168" },
  { abbrev: "NSH", nhlApiId: 18, name: "Nashville Predators", city: "Nashville", division: "Central", conference: "Western", primaryColor: "#FFB81C", secondaryColor: "#041E42" },
  { abbrev: "NJD", nhlApiId: 1, name: "New Jersey Devils", city: "Newark", division: "Metropolitan", conference: "Eastern", primaryColor: "#CE1126", secondaryColor: "#000000" },
  { abbrev: "NYI", nhlApiId: 2, name: "New York Islanders", city: "Elmont", division: "Metropolitan", conference: "Eastern", primaryColor: "#00539B", secondaryColor: "#F47D30" },
  { abbrev: "NYR", nhlApiId: 3, name: "New York Rangers", city: "New York", division: "Metropolitan", conference: "Eastern", primaryColor: "#0038A8", secondaryColor: "#CE1126" },
  { abbrev: "OTT", nhlApiId: 9, name: "Ottawa Senators", city: "Ottawa", division: "Atlantic", conference: "Eastern", primaryColor: "#C52032", secondaryColor: "#C2912C" },
  { abbrev: "PHI", nhlApiId: 4, name: "Philadelphia Flyers", city: "Philadelphia", division: "Metropolitan", conference: "Eastern", primaryColor: "#F74902", secondaryColor: "#000000" },
  { abbrev: "PIT", nhlApiId: 5, name: "Pittsburgh Penguins", city: "Pittsburgh", division: "Metropolitan", conference: "Eastern", primaryColor: "#FCB514", secondaryColor: "#000000" },
  { abbrev: "SJS", nhlApiId: 28, name: "San Jose Sharks", city: "San Jose", division: "Pacific", conference: "Western", primaryColor: "#006D75", secondaryColor: "#000000" },
  { abbrev: "SEA", nhlApiId: 55, name: "Seattle Kraken", city: "Seattle", division: "Pacific", conference: "Western", primaryColor: "#001628", secondaryColor: "#99D9D9" },
  { abbrev: "STL", nhlApiId: 19, name: "St. Louis Blues", city: "St. Louis", division: "Central", conference: "Western", primaryColor: "#002F87", secondaryColor: "#FCB514" },
  { abbrev: "TBL", nhlApiId: 14, name: "Tampa Bay Lightning", city: "Tampa", division: "Atlantic", conference: "Eastern", primaryColor: "#002868", secondaryColor: "#FFFFFF" },
  { abbrev: "TOR", nhlApiId: 10, name: "Toronto Maple Leafs", city: "Toronto", division: "Atlantic", conference: "Eastern", primaryColor: "#00205B", secondaryColor: "#FFFFFF" },
  { abbrev: "UTA", nhlApiId: 53, name: "Utah Mammoth", city: "Salt Lake City", division: "Central", conference: "Western", primaryColor: "#69B3E7", secondaryColor: "#000000" },
  { abbrev: "VAN", nhlApiId: 23, name: "Vancouver Canucks", city: "Vancouver", division: "Pacific", conference: "Western", primaryColor: "#00205B", secondaryColor: "#00843D" },
  { abbrev: "VGK", nhlApiId: 54, name: "Vegas Golden Knights", city: "Las Vegas", division: "Pacific", conference: "Western", primaryColor: "#B4975A", secondaryColor: "#333F42" },
  { abbrev: "WPG", nhlApiId: 52, name: "Winnipeg Jets", city: "Winnipeg", division: "Central", conference: "Western", primaryColor: "#041E42", secondaryColor: "#004C97" },
  { abbrev: "WSH", nhlApiId: 15, name: "Washington Capitals", city: "Washington", division: "Metropolitan", conference: "Eastern", primaryColor: "#041E42", secondaryColor: "#C8102E" },
];
