// Curated guided walking/biking tours around Burlington, each stop paired with its best isometric
// viewing angle so landmarks aren't hidden behind foreground buildings.
export const TOURS = [
  {
    id: 'historic',
    title: 'Historic Burlington',
    blurb: 'Brick blocks, theaters and hill landmarks from 1787 to 1930.',
    stops: [
      { name: 'Church Street Marketplace', angle: 3, zoom: 0, note: 'Angle 3 looks straight up the four brick blocks toward the 1816 Unitarian Church.' },
      { name: 'City Hall Park', angle: 0, zoom: 0, note: 'Burlington’s town green since 1798, tucked right behind City Hall.' },
      { name: 'The Flynn', angle: 3, zoom: 0.25, note: 'A 1930 Art Deco movie palace on Main Street, still the city’s main stage.' },
      { name: 'UVM and Ira Allen Chapel', angle: 0, zoom: -0.5, note: 'University Green on the hill—Ira Allen Chapel’s spire anchors the skyline from the lake.' },
      { name: 'Ethan Allen Homestead', angle: 2, zoom: -0.5, note: 'The 1787 timber-frame farmhouse overlooking the Winooski River intervale.' },
    ],
  },
  {
    id: 'waterfront',
    title: 'Waterfront to Winooski',
    blurb: 'From Lake Champlain ferries and rail tracks up to the river mills.',
    stops: [
      { name: 'Battery Park', angle: 0, zoom: -0.5, note: 'High bluff above the bay—War of 1812 artillery site and Burlington’s favorite sunset perch.' },
      { name: 'Waterfront and the bike path', angle: 0, zoom: 0, note: 'The Island Line Trail hugs the marina and heads north to the Colchester Causeway.' },
      { name: 'Union Station', angle: 0, zoom: 0, note: '1916 Beaux-Arts station where Amtrak’s Ethan Allen Express departs for New York.' },
      { name: 'The Intervale', angle: 1, zoom: -1, note: 'Working organic farmland and floodplain trails five minutes from downtown.' },
      { name: 'Winooski Falls and the mills', angle: 2, zoom: -0.25, note: 'Historic brick woolen mills wrapping the tumbling cascades of the Winooski River.' },
      { name: 'The Winooski roundabout', angle: 3, zoom: -0.5, note: 'Downtown Winooski’s lively restaurant ring circling the rotary.' },
    ],
  },
  {
    id: 'south-lake',
    title: 'South End & Shoreline',
    blurb: 'Makers, coves, rocky cliffs and airport approaches.',
    stops: [
      { name: 'Pine Street and the South End', angle: 0, zoom: -0.5, note: 'Studios, breweries and converted factories—home of September’s South End Art Hop.' },
      { name: 'Oakledge Park', angle: 0, zoom: -0.75, note: 'Sheltered swimming coves, rocky shoreline and the universal-access treehouse.' },
      { name: 'Red Rocks Park', angle: 0, zoom: -1, note: 'Dolostone cliffs and shaded pine trails jutting out over Shelburne Bay.' },
      { name: 'Burlington airport', angle: 1, zoom: -1.25, note: 'BTV runways, commercial arrivals and the Vermont Air National Guard.' },
    ],
  },
];

// Resolve tour stops against loaded places list (so coordinates + fallback notes stay single-source-of-truth)
export function resolveTour(tour, placesList) {
  const byName = new Map(placesList.map(p => [p.name, p]));
  return {
    ...tour,
    stops: tour.stops
      .map(s => {
        const p = byName.get(s.name);
        if (!p || p.offered === false) return null;
        return { ...s, lat: p.lat, lon: p.lon, h: p.h, note: s.note || p.note };
      })
      .filter(Boolean),
  };
}
