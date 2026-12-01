// Every city FlatFit supports, with the local details demo flatmates talk about: the areas people live in
// and the office hubs they commute to. Spelling variants (Bengaluru, Gurgaon, New Delhi...) map to one name,
// so two people in the same city always see each other.

type CityInfo = { areas: string[]; offices: string[]; aliases?: string[] };

export const CITY_INFO: Record<string, CityInfo> = {
  Gurugram: {
    areas: ['Sector 45', 'DLF Phase 3', 'Sushant Lok', 'Sector 56', 'Golf Course Extension'],
    offices: ['Cyber City', 'Golf Course Road', 'Udyog Vihar', 'Sohna Road'],
    aliases: ['gurgaon'],
  },
  Bangalore: {
    areas: ['Indiranagar', 'HSR Layout', 'BTM Layout', 'Marathahalli', 'Koramangala'],
    offices: ['Koramangala', 'Whitefield', 'Bellandur', 'Manyata Tech Park'],
    aliases: ['bengaluru', 'banglore'],
  },
  Pune: {
    areas: ['Aundh', 'Wakad', 'Kalyani Nagar', 'Baner', 'Viman Nagar'],
    offices: ['Hinjewadi', 'Baner', 'Kharadi', 'Magarpatta'],
  },
  Delhi: {
    areas: ['Malviya Nagar', 'Lajpat Nagar', 'Hauz Khas', 'Kalkaji', 'Rajouri Garden'],
    offices: ['Connaught Place', 'Saket', 'Nehru Place', 'Okhla'],
    aliases: ['new delhi'],
  },
  Mumbai: {
    areas: ['Andheri West', 'Bandra East', 'Powai', 'Goregaon', 'Malad West'],
    offices: ['BKC', 'Andheri East', 'Lower Parel', 'Powai'],
    aliases: ['bombay'],
  },
  Hyderabad: {
    areas: ['Gachibowli', 'Kondapur', 'Madhapur', 'Banjara Hills', 'Kukatpally'],
    offices: ['HITEC City', 'Financial District', 'Gachibowli', 'Madhapur'],
  },
  Chennai: {
    areas: ['Adyar', 'Velachery', 'Anna Nagar', 'T Nagar', 'OMR Thoraipakkam'],
    offices: ['OMR', 'Guindy', 'Tidel Park', 'Nungambakkam'],
    aliases: ['madras'],
  },
  Noida: {
    areas: ['Sector 62', 'Sector 50', 'Sector 137', 'Sector 76', 'Greater Noida West'],
    offices: ['Sector 62', 'Sector 125', 'Sector 135', 'Film City'],
  },
  Kolkata: {
    areas: ['Salt Lake', 'New Town', 'Ballygunge', 'Gariahat', 'Behala'],
    offices: ['Sector V', 'Park Street', 'New Town', 'Camac Street'],
    aliases: ['calcutta'],
  },
  Ahmedabad: {
    areas: ['Prahlad Nagar', 'Satellite', 'Bodakdev', 'Navrangpura', 'Thaltej'],
    offices: ['SG Highway', 'GIFT City', 'Prahlad Nagar', 'Ashram Road'],
  },
  Jaipur: {
    areas: ['Malviya Nagar', 'Vaishali Nagar', 'C Scheme', 'Mansarovar', 'Jagatpura'],
    offices: ['Mahindra World City', 'Sitapura', 'C Scheme', 'Tonk Road'],
  },
  Chandigarh: {
    areas: ['Sector 22', 'Sector 35', 'Sector 15', 'Mohali Phase 7', 'Zirakpur'],
    offices: ['IT Park', 'Industrial Area', 'Sector 17', 'Mohali Quark City'],
  },
  Indore: {
    areas: ['Vijay Nagar', 'Palasia', 'Bhawarkua', 'Nipania', 'Scheme 54'],
    offices: ['Vijay Nagar', 'Super Corridor', 'Crystal IT Park', 'AB Road'],
  },
  Kochi: {
    areas: ['Kakkanad', 'Edappally', 'Kaloor', 'Panampilly Nagar', 'Vyttila'],
    offices: ['Infopark', 'SmartCity', 'MG Road', 'Kakkanad'],
    aliases: ['cochin', 'ernakulam'],
  },
  Nagpur: {
    areas: ['Dharampeth', 'Civil Lines', 'Sadar', 'Manish Nagar', 'Pratap Nagar'],
    offices: ['MIHAN', 'Sitabuldi', 'Civil Lines', 'Hingna'],
  },
};

// Lower-case name or alias to the city's one official name.
const LOOKUP = new Map<string, string>();
for (const [name, info] of Object.entries(CITY_INFO)) {
  LOOKUP.set(name.toLowerCase(), name);
  for (const alias of info.aliases ?? []) LOOKUP.set(alias, name);
}

/**
 * Turns whatever the user typed into the official city name ("bengaluru " to "Bangalore").
 * A city we do not know is kept as typed (trimmed), so the app still works there with generic details.
 */
export function normalizeCity(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.toUpperCase() === 'ALL') return 'ALL';
  return LOOKUP.get(clean.toLowerCase()) ?? clean;
}

/** The local details for a city, or null for a city we do not know. */
export function cityInfo(city: string): CityInfo | null {
  return CITY_INFO[normalizeCity(city)] ?? null;
}
