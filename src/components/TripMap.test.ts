import { describe, expect, it } from 'vitest'
import { activityMarkerDedupeKey, clusterActivityMarkers, dedupeActivityMarkers, type ActivityMarkerForDedupe } from './TripMap'

describe('trip map marker rules', () => {
  it('dedupes repeated same-day same-place activity pins without hiding repeat visits on other days', () => {
    const venicePoint = { latitude: 45.440847, longitude: 12.315515, name: 'Grand Canal' }
    const markers: ActivityMarkerForDedupe[] = [
      { activity: { dayId: 'day_venice_1' }, label: 'Grand Canal Batela', point: venicePoint },
      { activity: { dayId: 'day_venice_1' }, label: 'grand canal batela', point: { ...venicePoint, latitude: 45.440848 } },
      { activity: { dayId: 'day_venice_2' }, label: 'Grand Canal Batela', point: venicePoint },
    ]

    expect(activityMarkerDedupeKey(markers[0])).toBe(activityMarkerDedupeKey(markers[1]))
    expect(dedupeActivityMarkers(markers)).toEqual([markers[0], markers[2]])
  })

  it('clusters close same-area activity pins in overview maps so stacked venues remain discoverable', () => {
    const markers: ActivityMarkerForDedupe[] = [
      { activity: { dayId: 'day_014' }, label: 'Harbour café', point: { latitude: 36.4169183, longitude: 25.4335887, name: 'Harbour café' } },
      { activity: { dayId: 'day_015' }, label: 'Cliffside viewpoint', point: { latitude: 36.3868629, longitude: 25.4365468, name: 'Cliffside viewpoint' } },
    ]

    expect(clusterActivityMarkers(markers, 5_000)).toHaveLength(1)
    expect(clusterActivityMarkers(markers, 95)).toHaveLength(2)
  })
})
