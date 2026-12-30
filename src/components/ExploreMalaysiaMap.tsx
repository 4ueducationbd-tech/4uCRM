import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  geoDistance,
  geoGraticule10,
  geoInterpolate,
  geoMercator,
  geoOrthographic,
  geoPath,
} from 'd3-geo';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import countriesAtlas from 'world-atlas/countries-110m.json';
import {
  ArrowLeftRight,
  Building2,
  Compass,
  Globe,
  Map as MapIcon,
  MapPin,
  Minus,
  Plane,
  Plus,
  RotateCcw,
  Wallet,
} from 'lucide-react';
import { UNIVERSITIES } from '../data/universities';
import { useCurrency } from '../lib/currencyContext';
import type { Language } from '../types/admissions';

interface DepartureHub {
  id: string;
  label: string;
  shortName: string;
  countryIsoNumeric: string;
  coords: [number, number]; // [lon, lat]
}

interface MalaysiaDestination {
  id: string;
  name: string;
  stateLabel: string;
  coords: [number, number]; // [lon, lat]
  uniCityKey?: string;
  livingMinUsd: number;
  livingMaxUsd: number;
}

const DEPARTURE_HUBS: DepartureHub[] = [
  {
    id: 'dhaka',
    label: 'Dhaka, Bangladesh',
    shortName: 'Dhaka',
    countryIsoNumeric: '050',
    coords: [90.4125, 23.8103],
  },
  {
    id: 'khulna',
    label: 'Khulna, Bangladesh',
    shortName: 'Khulna',
    countryIsoNumeric: '050',
    coords: [89.5403, 22.8456],
  },
  {
    id: 'chattogram',
    label: 'Chattogram, Bangladesh',
    shortName: 'Chattogram',
    countryIsoNumeric: '050',
    coords: [91.8325, 22.3569],
  },
  {
    id: 'kolkata',
    label: 'Kolkata, India',
    shortName: 'Kolkata',
    countryIsoNumeric: '356',
    coords: [88.3639, 22.5726],
  },
  {
    id: 'delhi',
    label: 'New Delhi, India',
    shortName: 'New Delhi',
    countryIsoNumeric: '356',
    coords: [77.209, 28.6139],
  },
  {
    id: 'chennai',
    label: 'Chennai, India',
    shortName: 'Chennai',
    countryIsoNumeric: '356',
    coords: [80.2707, 13.0827],
  },
  {
    id: 'karachi',
    label: 'Karachi, Pakistan',
    shortName: 'Karachi',
    countryIsoNumeric: '586',
    coords: [67.0011, 24.8607],
  },
  {
    id: 'islamabad',
    label: 'Islamabad, Pakistan',
    shortName: 'Islamabad',
    countryIsoNumeric: '586',
    coords: [73.0479, 33.6844],
  },
  {
    id: 'kathmandu',
    label: 'Kathmandu, Nepal',
    shortName: 'Kathmandu',
    countryIsoNumeric: '524',
    coords: [85.324, 27.7172],
  },
  {
    id: 'jakarta',
    label: 'Jakarta, Indonesia',
    shortName: 'Jakarta',
    countryIsoNumeric: '360',
    coords: [106.8456, -6.2088],
  },
  {
    id: 'beijing',
    label: 'Beijing, China',
    shortName: 'Beijing',
    countryIsoNumeric: '156',
    coords: [116.4074, 39.9042],
  },
  {
    id: 'tokyo',
    label: 'Tokyo, Japan',
    shortName: 'Tokyo',
    countryIsoNumeric: '392',
    coords: [139.6503, 35.6762],
  },
];

const MALAYSIA_DESTINATIONS: MalaysiaDestination[] = [
  {
    id: 'kl',
    name: 'Kuala Lumpur',
    stateLabel: 'Federal Territory',
    coords: [101.6869, 3.139],
    uniCityKey: 'Kuala Lumpur',
    livingMinUsd: 380,
    livingMaxUsd: 620,
  },
  {
    id: 'shah-alam',
    name: 'Shah Alam',
    stateLabel: 'Selangor',
    coords: [101.5183, 3.0738],
    uniCityKey: 'Shah Alam',
    livingMinUsd: 320,
    livingMaxUsd: 520,
  },
  {
    id: 'petaling-jaya',
    name: 'Petaling Jaya',
    stateLabel: 'Selangor',
    coords: [101.6067, 3.1073],
    uniCityKey: 'Petaling Jaya',
    livingMinUsd: 340,
    livingMaxUsd: 560,
  },
  {
    id: 'subang-jaya',
    name: 'Subang Jaya',
    stateLabel: 'Selangor',
    coords: [101.5851, 3.0567],
    uniCityKey: 'Subang Jaya',
    livingMinUsd: 350,
    livingMaxUsd: 580,
  },
  {
    id: 'cyberjaya',
    name: 'Cyberjaya',
    stateLabel: 'Selangor Tech Hub',
    coords: [101.6532, 2.9213],
    uniCityKey: 'Cyberjaya',
    livingMinUsd: 320,
    livingMaxUsd: 510,
  },
  {
    id: 'putrajaya',
    name: 'Putrajaya',
    stateLabel: 'Federal Administrative Hub',
    coords: [101.6964, 2.9264],
    uniCityKey: 'Putrajaya',
    livingMinUsd: 320,
    livingMaxUsd: 500,
  },
  {
    id: 'nilai',
    name: 'Nilai',
    stateLabel: 'Negeri Sembilan',
    coords: [101.7972, 2.8141],
    uniCityKey: 'Nilai',
    livingMinUsd: 270,
    livingMaxUsd: 430,
  },
  {
    id: 'johor-bahru',
    name: 'Johor Bahru',
    stateLabel: 'Johor',
    coords: [103.7414, 1.4927],
    uniCityKey: 'Johor Bahru',
    livingMinUsd: 290,
    livingMaxUsd: 470,
  },
  {
    id: 'penang',
    name: 'George Town (Penang)',
    stateLabel: 'Penang',
    coords: [100.3327, 5.4141],
    livingMinUsd: 300,
    livingMaxUsd: 490,
  },
  {
    id: 'melaka',
    name: 'Malacca',
    stateLabel: 'Melaka',
    coords: [102.2501, 2.1896],
    livingMinUsd: 260,
    livingMaxUsd: 420,
  },
  {
    id: 'ipoh',
    name: 'Ipoh',
    stateLabel: 'Perak',
    coords: [101.0901, 4.5975],
    livingMinUsd: 250,
    livingMaxUsd: 400,
  },
  {
    id: 'kuching',
    name: 'Kuching',
    stateLabel: 'Sarawak (East Malaysia)',
    coords: [110.3592, 1.5533],
    uniCityKey: 'Kuching',
    livingMinUsd: 260,
    livingMaxUsd: 430,
  },
  {
    id: 'kota-kinabalu',
    name: 'Kota Kinabalu',
    stateLabel: 'Sabah (East Malaysia)',
    coords: [116.0735, 5.9804],
    livingMinUsd: 280,
    livingMaxUsd: 450,
  },
];

function inferDefaultDepartureId(lang: Language): string {
  if (lang === 'bn') return 'dhaka';
  if (lang === 'hi') return 'delhi';
  if (lang === 'ta') return 'chennai';
  if (lang === 'ur') return 'karachi';
  if (lang === 'ja') return 'tokyo';
  if (lang === 'zh') return 'beijing';
  if (lang === 'ms') return 'jakarta';
  return 'dhaka';
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const rad = geoDistance(a, b);
  return Math.round(rad * 6371);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function computeIdealCamera(
  a: [number, number],
  b: [number, number]
): {
  rotation: [number, number, number];
  zoom3d: number;
  zoom2d: number;
  center2d: [number, number];
} {
  const mid = geoInterpolate(a, b)(0.5);
  const distKm = haversineKm(a, b);
  // Dynamically fit short hops closer and long corridors slightly wider
  const zoom3d =
    distKm < 1800 ? 1.55 : distKm < 3200 ? 1.25 : distKm < 4800 ? 1.05 : 0.94;
  const zoom2d =
    distKm < 1800 ? 1.75 : distKm < 3200 ? 1.25 : distKm < 4800 ? 0.95 : 0.78;
  return {
    rotation: [-mid[0], -mid[1], 0],
    zoom3d,
    zoom2d,
    center2d: [mid[0], mid[1]],
  };
}

interface ExploreMalaysiaMapProps {
  language: Language;
  onSelectCityUniversities: (city: string) => void;
}

const SVG_W = 640;
const SVG_H = 480;
const ARC_STEPS = 60;

export const ExploreMalaysiaMap: React.FC<ExploreMalaysiaMapProps> = ({
  language,
  onSelectCityUniversities,
}) => {
  const { t } = useTranslation();
  const { formatBand } = useCurrency();

  const [departureId, setDepartureId] = useState<string>(() =>
    inferDefaultDepartureId(language)
  );
  const userPickedDepartureRef = useRef(false);

  useEffect(() => {
    if (!userPickedDepartureRef.current) {
      setDepartureId(inferDefaultDepartureId(language));
    }
  }, [language]);

  const [destinationId, setDestinationId] = useState<string>('kl');
  const [reverseDirection, setReverseDirection] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('2d');
  const [hoveredCityId, setHoveredCityId] = useState<string | null>(null);

  const initialDeparture =
    DEPARTURE_HUBS.find((d) => d.id === departureId) || DEPARTURE_HUBS[0];
  const initialDest =
    MALAYSIA_DESTINATIONS.find((m) => m.id === destinationId) ||
    MALAYSIA_DESTINATIONS[0];
  const initialCam = useMemo(
    () => computeIdealCamera(initialDeparture.coords, initialDest.coords),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [rotation, setRotation] = useState<[number, number, number]>(
    initialCam.rotation
  );
  const [zoomFactor, setZoomFactor] = useState<number>(initialCam.zoom2d);
  const [center2d, setCenter2d] = useState<[number, number]>(
    initialCam.center2d
  );
  const [flightProgress, setFlightProgress] = useState<number>(0);

  const rotationRef = useRef(rotation);
  const zoomRef = useRef(zoomFactor);
  const center2dRef = useRef(center2d);
  const cameraRafRef = useRef<number | null>(null);
  const flightRafRef = useRef<number | null>(null);

  rotationRef.current = rotation;
  zoomRef.current = zoomFactor;
  center2dRef.current = center2d;

  const dragRef = useRef<{
    active: boolean;
    x: number;
    y: number;
    rot: [number, number, number];
  } | null>(null);

  const hub =
    DEPARTURE_HUBS.find((d) => d.id === departureId) || DEPARTURE_HUBS[0];
  const malaysiaCity =
    MALAYSIA_DESTINATIONS.find((m) => m.id === destinationId) ||
    MALAYSIA_DESTINATIONS[0];

  // Dynamic origin / destination based on route direction toggle
  const originName = reverseDirection ? malaysiaCity.name : hub.shortName;
  const targetName = reverseDirection ? hub.shortName : malaysiaCity.name;
  const originCoords: [number, number] = reverseDirection
    ? malaysiaCity.coords
    : hub.coords;
  const targetCoords: [number, number] = reverseDirection
    ? hub.coords
    : malaysiaCity.coords;

  const countriesGeo = useMemo(() => {
    const topo = countriesAtlas as unknown as Topology<{
      countries: GeometryCollection;
    }>;
    return feature(topo, topo.objects.countries);
  }, []);

  const arcCoords = useMemo(() => {
    const interp = geoInterpolate(originCoords, targetCoords);
    const pts: [number, number][] = [];
    for (let i = 0; i <= ARC_STEPS; i += 1) {
      pts.push(interp(i / ARC_STEPS));
    }
    return pts;
  }, [originCoords[0], originCoords[1], targetCoords[0], targetCoords[1]]);

  const distanceKm = useMemo(
    () => haversineKm(originCoords, targetCoords),
    [originCoords[0], originCoords[1], targetCoords[0], targetCoords[1]]
  );

  const flightDuration = useMemo(() => {
    const totalMins = Math.max(55, Math.round((distanceKm / 810) * 60 + 35));
    return {
      hours: Math.floor(totalMins / 60),
      mins: totalMins % 60,
    };
  }, [distanceKm]);

  const cityUniversities = useMemo(() => {
    if (!malaysiaCity.uniCityKey) return [];
    return UNIVERSITIES.filter(
      (u) =>
        u.country === 'Malaysia' &&
        !u.isTodo &&
        u.city === malaysiaCity.uniCityKey
    );
  }, [malaysiaCity.uniCityKey]);

  // Smooth fly-to camera animation whenever route or mode changes
  useEffect(() => {
    if (cameraRafRef.current) {
      window.cancelAnimationFrame(cameraRafRef.current);
    }
    const targetCam = computeIdealCamera(originCoords, targetCoords);
    const targetZoom = viewMode === '3d' ? targetCam.zoom3d : targetCam.zoom2d;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setRotation(targetCam.rotation);
      setZoomFactor(targetZoom);
      setCenter2d(targetCam.center2d);
      return;
    }

    const startRot: [number, number, number] = [...rotationRef.current];
    const startZoom = zoomRef.current;
    const startCenter: [number, number] = [...center2dRef.current];
    // Shortest longitude delta so the globe never spins the long way around
    let deltaLon = targetCam.rotation[0] - startRot[0];
    if (deltaLon > 180) deltaLon -= 360;
    if (deltaLon < -180) deltaLon += 360;
    const deltaLat = targetCam.rotation[1] - startRot[1];

    const durationMs = 820;
    const startedAt = performance.now();

    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - startedAt) / durationMs));
      const e = easeInOutCubic(t);
      setRotation([startRot[0] + deltaLon * e, startRot[1] + deltaLat * e, 0]);
      setZoomFactor(startZoom + (targetZoom - startZoom) * e);
      setCenter2d([
        startCenter[0] + (targetCam.center2d[0] - startCenter[0]) * e,
        startCenter[1] + (targetCam.center2d[1] - startCenter[1]) * e,
      ]);
      if (t < 1) {
        cameraRafRef.current = window.requestAnimationFrame(step);
      } else {
        cameraRafRef.current = null;
      }
    };

    cameraRafRef.current = window.requestAnimationFrame(step);
    return () => {
      if (cameraRafRef.current) {
        window.cancelAnimationFrame(cameraRafRef.current);
      }
    };
  }, [
    departureId,
    destinationId,
    reverseDirection,
    viewMode,
    originCoords[0],
    originCoords[1],
    targetCoords[0],
    targetCoords[1],
  ]);

  // Continuous live flight animation gliding origin -> destination
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setFlightProgress(0.55);
      return;
    }

    const cycleMs = 4600;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const elapsed = Math.max(0, now - startedAt) % cycleMs;
      // Smooth glide 0 -> 1 over 82% of cycle, brief arrival pause at end
      const raw = Math.max(0, Math.min(1, elapsed / (cycleMs * 0.82)));
      setFlightProgress(easeInOutCubic(raw));
      flightRafRef.current = window.requestAnimationFrame(tick);
    };

    setFlightProgress(0);
    flightRafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (flightRafRef.current) {
        window.cancelAnimationFrame(flightRafRef.current);
      }
    };
  }, [departureId, destinationId, reverseDirection]);

  const activeProjection = useMemo(() => {
    if (viewMode === '3d') {
      return geoOrthographic()
        .scale(215 * zoomFactor)
        .translate([SVG_W / 2, SVG_H / 2])
        .rotate(rotation)
        .clipAngle(90);
    }
    return geoMercator()
      .center(center2d)
      .scale(480 * zoomFactor)
      .translate([SVG_W / 2, SVG_H / 2]);
  }, [viewMode, zoomFactor, rotation, center2d]);

  const pathGenerator = useMemo(
    () => geoPath().projection(activeProjection),
    [activeProjection]
  );

  const graticulePath = useMemo(
    () => pathGenerator(geoGraticule10()) || '',
    [pathGenerator]
  );

  const fullArcPath = useMemo(() => {
    return (
      pathGenerator({
        type: 'LineString',
        coordinates: arcCoords,
      }) || ''
    );
  }, [pathGenerator, arcCoords]);

  // Progressive lit trail following the airplane
  const trailArcPath = useMemo(() => {
    const endIdx = Math.max(1, Math.floor(flightProgress * ARC_STEPS));
    const slice = arcCoords.slice(0, endIdx + 1);
    if (slice.length < 2) return '';
    return (
      pathGenerator({
        type: 'LineString',
        coordinates: slice,
      }) || ''
    );
  }, [pathGenerator, arcCoords, flightProgress]);

  const isPointVisible = (coords: [number, number]): boolean => {
    if (viewMode === '2d') return true;
    const centerCoords: [number, number] = [-rotation[0], -rotation[1]];
    return geoDistance(coords, centerCoords) < Math.PI / 2 - 0.04;
  };

  // Compute screen position & heading angle for the moving airplane
  const planeTransform = useMemo(() => {
    if (arcCoords.length < 2) return null;
    const clampedProgress = Math.max(0, Math.min(1, flightProgress));
    const idxFloat = clampedProgress * (arcCoords.length - 1);
    const idx = Math.max(0, Math.min(arcCoords.length - 2, Math.floor(idxFloat)));
    const frac = idxFloat - idx;
    const p0 = arcCoords[idx];
    const p1 = arcCoords[idx + 1];
    if (!p0 || !p1) return null;
    const curLon = p0[0] + (p1[0] - p0[0]) * frac;
    const curLat = p0[1] + (p1[1] - p0[1]) * frac;
    const curCoords: [number, number] = [curLon, curLat];

    if (!isPointVisible(curCoords)) return null;
    const pt = activeProjection(curCoords);
    const ptNext = activeProjection(p1);
    const ptPrev = activeProjection(p0);
    if (!pt || !ptNext || !ptPrev) return null;

    const dx = ptNext[0] - ptPrev[0];
    const dy = ptNext[1] - ptPrev[1];
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return { x: pt[0], y: pt[1], angleDeg };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arcCoords, flightProgress, activeProjection, viewMode, rotation]);

  const handleResetView = () => {
    const ideal = computeIdealCamera(originCoords, targetCoords);
    setRotation(ideal.rotation);
    setZoomFactor(viewMode === '3d' ? ideal.zoom3d : ideal.zoom2d);
    setCenter2d(ideal.center2d);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (viewMode !== '3d') return;
    if (cameraRafRef.current) {
      window.cancelAnimationFrame(cameraRafRef.current);
      cameraRafRef.current = null;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      x: e.clientX,
      y: e.clientY,
      rot: [...rotation] as [number, number, number],
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current?.active || viewMode !== '3d') return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    const sensitivity = 0.28 / Math.max(0.7, zoomFactor);
    const nextLon = dragRef.current.rot[0] + dx * sensitivity;
    const nextLat = Math.max(
      -65,
      Math.min(65, dragRef.current.rot[1] - dy * sensitivity)
    );
    setRotation([nextLon, nextLat, 0]);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.active) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already released
      }
      dragRef.current = null;
    }
  };

  const hubProjected = activeProjection(hub.coords);
  const hubVisible = isPointVisible(hub.coords);
  const targetProjected = activeProjection(targetCoords);
  const targetVisible = isPointVisible(targetCoords);
  const liveProgressPct = Math.round(flightProgress * 100);

  return (
    <section
      id="explore-map"
      className="relative scroll-mt-20 py-14 sm:py-16 overflow-hidden bg-gradient-to-b from-[#040D21] via-[#071636] to-[#08204D] text-white border-b border-blue-950"
    >
      {/* Atmospheric subtle glows */}
      <div
        className="absolute inset-0 pointer-events-none opacity-45"
        style={{
          background:
            'radial-gradient(640px circle at 22% 30%, rgba(16, 185, 129, 0.16), transparent 65%), radial-gradient(680px circle at 78% 55%, rgba(249, 115, 22, 0.16), transparent 65%)',
        }}
      />

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 space-y-7">
        {/* Section Heading */}
        <div className="text-center max-w-2xl mx-auto space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-emerald-300">
            <Compass className="w-3.5 h-3.5 text-[#F97316]" />
            <span>{t('exploreMap.eyebrow')}</span>
          </div>
          <h2 className="font-display font-extrabold text-2xl sm:text-4xl text-white tracking-tight">
            {t('exploreMap.title')}
          </h2>
          <p className="text-sm sm:text-base text-blue-100/85 leading-relaxed">
            {t('exploreMap.subtitle')}
          </p>
        </div>

        {/* Two-Panel Interactive Explorer */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left Panel: Dynamic Route Planner */}
          <div className="lg:col-span-5 neon-hover-dark rounded-2xl bg-[#0A193B]/85 backdrop-blur-md border border-blue-800/70 p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-2xl">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display font-bold text-base sm:text-lg text-white flex items-center gap-2">
                  <Plane className="w-4 h-4 text-[#F97316]" />
                  <span>{t('exploreMap.planRoute')}</span>
                </h3>
                <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-bold text-emerald-300 whitespace-nowrap">
                  {t('exploreMap.routeBadge', {
                    from: originName,
                    to: targetName,
                  })}
                </span>
              </div>

              {/* Selectors + One-Click Reverse Direction */}
              <div className="space-y-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-200/80">
                    {t('exploreMap.departureLabel')}
                  </span>
                  <select
                    value={departureId}
                    onChange={(e) => {
                      userPickedDepartureRef.current = true;
                      setDepartureId(e.target.value);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#051029] border border-blue-700/70 focus:border-[#F97316] focus:outline-none text-xs sm:text-sm font-semibold text-white"
                  >
                    {DEPARTURE_HUBS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex justify-center -my-1">
                  <button
                    type="button"
                    onClick={() => setReverseDirection((prev) => !prev)}
                    className="min-h-[34px] px-3 py-1 rounded-full bg-[#112A63] hover:bg-[#F97316] border border-blue-600/60 hover:border-[#FDBA74] text-xs font-bold text-blue-50 hover:text-white inline-flex items-center gap-1.5 transition-colors shadow-sm"
                    title="Swap flight direction"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>
                      {originName} → {targetName}
                    </span>
                  </button>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-200/80">
                    {t('exploreMap.destinationLabel')}
                  </span>
                  <select
                    value={destinationId}
                    onChange={(e) => setDestinationId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#051029] border border-blue-700/70 focus:border-[#F97316] focus:outline-none text-xs sm:text-sm font-semibold text-white"
                  >
                    {MALAYSIA_DESTINATIONS.map((city) => (
                      <option key={city.id} value={city.id}>
                        {city.name} · {city.stateLabel}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Distance + Flight Duration + Monthly Living Card */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#06122D] border border-emerald-500/35 p-3.5 space-y-1">
                  <div className="text-[11px] text-emerald-200/80">
                    {t('exploreMap.distanceLabel', { city: originName })}
                  </div>
                  <div className="font-mono-nums text-2xl font-extrabold text-emerald-300">
                    {distanceKm.toLocaleString()} km
                  </div>
                  <div className="text-[11px] text-blue-200/80 font-medium">
                    {t('exploreMap.flightTime', {
                      hours: flightDuration.hours,
                      mins: flightDuration.mins,
                    })}
                  </div>
                </div>

                <div className="rounded-xl bg-[#06122D] border border-blue-700/60 p-3.5 space-y-1">
                  <div className="text-[11px] text-blue-200/80 flex items-center gap-1">
                    <Wallet className="w-3 h-3 text-[#F97316] shrink-0" />
                    <span>{t('exploreMap.livingLabel')}</span>
                  </div>
                  <div className="font-mono-nums text-base sm:text-lg font-extrabold text-[#FDBA74]">
                    {formatBand(
                      malaysiaCity.livingMinUsd,
                      malaysiaCity.livingMaxUsd,
                      'monthly'
                    )}
                  </div>
                  <div className="text-[11px] text-blue-200/75">
                    {t('currency.perMonth')} · {t('currency.estimatedNote')}
                  </div>
                </div>
              </div>

              {/* Partner Campuses in Selected City */}
              <div className="rounded-xl bg-[#06122D]/90 border border-blue-800/70 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-[#F97316] shrink-0" />
                    <span>
                      {t('exploreMap.universitiesHere', {
                        city: malaysiaCity.name,
                      })}
                    </span>
                  </div>
                  <span className="text-[11px] text-blue-200/80 font-medium">
                    {malaysiaCity.stateLabel}
                  </span>
                </div>

                {cityUniversities.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {cityUniversities.map((uni) => (
                      <button
                        key={uni.id}
                        type="button"
                        onClick={() =>
                          onSelectCityUniversities(malaysiaCity.uniCityKey!)
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#0E2457] hover:bg-[#F97316] border border-blue-700/70 hover:border-[#FDBA74] text-[11px] font-semibold text-blue-50 hover:text-white transition-colors text-start"
                      >
                        {uni.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-blue-100/75 leading-relaxed">
                    {t('exploreMap.noDirectUniNote')}
                  </p>
                )}
              </div>
            </div>

            {/* Live Flight Progress Indicator */}
            <div className="rounded-xl bg-[#051029]/90 border border-blue-800/60 px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-blue-100">
                <span className="truncate">{originName}</span>
                <span className="font-mono-nums text-[#FDBA74]">
                  {liveProgressPct}%
                </span>
                <span className="truncate">{targetName}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-blue-950 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#38bdf8] via-[#34d399] to-[#F97316] transition-none"
                  style={{ width: `${liveProgressPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Right Panel: Dynamic 3D Globe & 2D Malaysia Flight Map */}
          <div className="lg:col-span-7 neon-hover-dark rounded-2xl bg-[#071533]/90 backdrop-blur-md border border-blue-800/70 p-4 sm:p-5 flex flex-col justify-between gap-3 shadow-2xl">
            {/* Map Top Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                  <Globe className="w-4 h-4 text-emerald-400" />
                  <span>{t('exploreMap.interactiveGlobe')}</span>
                </span>
                <span className="hidden sm:inline text-[11px] text-blue-200/70">
                  · {t('exploreMap.distanceNote')}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="p-0.5 rounded-lg bg-[#040D21] border border-blue-800/80 inline-flex">
                  <button
                    type="button"
                    onClick={() => setViewMode('2d')}
                    className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                      viewMode === '2d'
                        ? 'bg-[#F97316] text-white'
                        : 'text-blue-200 hover:text-white'
                    }`}
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    <span>{t('exploreMap.mode2d')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('3d')}
                    className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                      viewMode === '3d'
                        ? 'bg-[#F97316] text-white'
                        : 'text-blue-200 hover:text-white'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{t('exploreMap.mode3d')}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setZoomFactor((z) => Math.min(2.8, z + 0.3))}
                  aria-label={t('exploreMap.zoomIn')}
                  title={t('exploreMap.zoomIn')}
                  className="w-8 h-8 rounded-lg bg-[#040D21] border border-blue-800/80 hover:border-[#F97316] text-blue-100 flex items-center justify-center transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomFactor((z) => Math.max(0.7, z - 0.3))}
                  aria-label={t('exploreMap.zoomOut')}
                  title={t('exploreMap.zoomOut')}
                  className="w-8 h-8 rounded-lg bg-[#040D21] border border-blue-800/80 hover:border-[#F97316] text-blue-100 flex items-center justify-center transition-colors"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleResetView}
                  aria-label={t('exploreMap.resetView')}
                  title={t('exploreMap.resetView')}
                  className="w-8 h-8 rounded-lg bg-[#040D21] border border-blue-800/80 hover:border-[#F97316] text-blue-100 flex items-center justify-center transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Interactive SVG Map / Globe Canvas */}
            <div className="relative rounded-xl bg-[#040C1E] border border-blue-900/70 overflow-hidden">
              <svg
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className={`w-full h-[300px] sm:h-[360px] md:h-[395px] select-none touch-none ${
                  viewMode === '3d' ? 'cursor-grab active:cursor-grabbing' : ''
                }`}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
                role="img"
                aria-label={t('exploreMap.title')}
              >
                <defs>
                  <radialGradient id="globe-ocean" cx="42%" cy="38%" r="65%">
                    <stop offset="0%" stopColor="#143673" />
                    <stop offset="55%" stopColor="#08193D" />
                    <stop offset="100%" stopColor="#030A1A" />
                  </radialGradient>
                  <pattern
                    id="globe-dots"
                    width="10"
                    height="10"
                    patternUnits="userSpaceOnUse"
                  >
                    <circle cx="2" cy="2" r="0.85" fill="#10b981" opacity="0.24" />
                  </pattern>
                  <linearGradient
                    id="flight-trail-grad"
                    x1="0%"
                    y1="0%"
                    x2="100%"
                    y2="0%"
                  >
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="55%" stopColor="#34d399" />
                    <stop offset="100%" stopColor="#F97316" />
                  </linearGradient>
                  <filter
                    id="neon-glow"
                    x="-50%"
                    y="-50%"
                    width="200%"
                    height="200%"
                  >
                    <feGaussianBlur stdDeviation="3.5" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                {viewMode === '3d' ? (
                  <>
                    <circle
                      cx={SVG_W / 2}
                      cy={SVG_H / 2}
                      r={215 * zoomFactor}
                      fill="url(#globe-ocean)"
                      stroke="rgba(56, 189, 248, 0.38)"
                      strokeWidth={1.5}
                    />
                    <circle
                      cx={SVG_W / 2}
                      cy={SVG_H / 2}
                      r={215 * zoomFactor}
                      fill="url(#globe-dots)"
                    />
                  </>
                ) : (
                  <rect
                    x={0}
                    y={0}
                    width={SVG_W}
                    height={SVG_H}
                    fill="url(#globe-ocean)"
                  />
                )}

                <path
                  d={graticulePath}
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.14)"
                  strokeWidth={0.7}
                />

                {/* World Landmasses */}
                <g>
                  {countriesGeo.features.map((feat, idx) => {
                    const idStr = String(feat.id ?? idx);
                    const isMalaysia = idStr === '458';
                    const isHubCountry = idStr === hub.countryIsoNumeric;
                    const d = pathGenerator(feat);
                    if (!d) return null;
                    return (
                      <path
                        key={idStr + '-' + idx}
                        d={d}
                        fill={
                          isMalaysia
                            ? 'rgba(16, 185, 129, 0.52)'
                            : isHubCountry
                            ? 'rgba(249, 115, 22, 0.28)'
                            : 'rgba(30, 58, 138, 0.45)'
                        }
                        stroke={
                          isMalaysia
                            ? '#34d399'
                            : isHubCountry
                            ? 'rgba(251, 146, 60, 0.78)'
                            : 'rgba(59, 130, 246, 0.45)'
                        }
                        strokeWidth={isMalaysia ? 1.5 : isHubCountry ? 1.1 : 0.65}
                      />
                    );
                  })}
                </g>

                {/* Base Flowing Dashed Geodesic Arc */}
                {fullArcPath && (
                  <>
                    <path
                      d={fullArcPath}
                      fill="none"
                      stroke="rgba(56, 189, 248, 0.25)"
                      strokeWidth={3.5}
                      filter="url(#neon-glow)"
                    />
                    <path
                      d={fullArcPath}
                      fill="none"
                      stroke="rgba(186, 230, 253, 0.55)"
                      strokeWidth={1.3}
                      strokeDasharray="6 5"
                      className="flight-arc-animated"
                    />
                  </>
                )}

                {/* Live Illuminated Flight Trail */}
                {trailArcPath && (
                  <path
                    d={trailArcPath}
                    fill="none"
                    stroke="url(#flight-trail-grad)"
                    strokeWidth={3}
                    strokeLinecap="round"
                    filter="url(#neon-glow)"
                  />
                )}

                {/* Departure / Partner Country Hub Pin */}
                {hubVisible && hubProjected && (
                  <g
                    transform={`translate(${hubProjected[0]}, ${hubProjected[1]})`}
                    pointerEvents="none"
                  >
                    {reverseDirection && (
                      <circle
                        r={8}
                        fill="none"
                        stroke="#F97316"
                        strokeWidth={1.6}
                        className="map-pin-ripple"
                      />
                    )}
                    <circle
                      r={7}
                      fill="rgba(56, 189, 248, 0.32)"
                      stroke={reverseDirection ? '#F97316' : '#38bdf8'}
                      strokeWidth={1.6}
                    />
                    <circle r={3.2} fill="#e0f2fe" />
                    <text
                      y={-12}
                      textAnchor="middle"
                      className="fill-sky-100 text-[11px] font-bold"
                      style={{ textShadow: '0 1px 6px rgba(0,0,0,0.95)' }}
                    >
                      {hub.shortName}
                    </text>
                  </g>
                )}

                {/* Interactive Malaysian Destination City Pins */}
                {MALAYSIA_DESTINATIONS.map((city) => {
                  if (!isPointVisible(city.coords)) return null;
                  const pt = activeProjection(city.coords);
                  if (!pt) return null;
                  const isActive = city.id === malaysiaCity.id;
                  const isHovered = city.id === hoveredCityId;
                  return (
                    <g
                      key={city.id}
                      transform={`translate(${pt[0]}, ${pt[1]})`}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDestinationId(city.id);
                      }}
                      onMouseEnter={() => setHoveredCityId(city.id)}
                      onMouseLeave={() => setHoveredCityId(null)}
                    >
                      <circle r={12} fill="transparent" />
                      {isActive && !reverseDirection && (
                        <circle
                          r={8}
                          fill="none"
                          stroke="#F97316"
                          strokeWidth={1.6}
                          className="map-pin-ripple"
                        />
                      )}
                      {isActive && (
                        <circle
                          r={9.5}
                          fill="rgba(249, 115, 22, 0.32)"
                          stroke="#F97316"
                          strokeWidth={1.4}
                          filter="url(#neon-glow)"
                        />
                      )}
                      <circle
                        r={isActive ? 5 : isHovered ? 4.5 : 3}
                        fill={isActive ? '#F97316' : '#34d399'}
                        stroke="#ffffff"
                        strokeWidth={isActive ? 1.6 : 0.9}
                      />
                      {(isActive || isHovered || viewMode === '2d') && (
                        <text
                          y={isActive ? -13 : 14}
                          textAnchor="middle"
                          className={`text-[10.5px] font-bold ${
                            isActive ? 'fill-[#FFEDD5]' : 'fill-emerald-200'
                          }`}
                          style={{ textShadow: '0 1px 5px rgba(0,0,0,0.95)' }}
                        >
                          {city.name}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Target Arrival Outer Halo */}
                {targetVisible && targetProjected && (
                  <circle
                    cx={targetProjected[0]}
                    cy={targetProjected[1]}
                    r={14}
                    fill="none"
                    stroke="#FDBA74"
                    strokeOpacity={0.55}
                    strokeWidth={1}
                    pointerEvents="none"
                  />
                )}

                {/* Animated Flying Airplane Gliding Along Great-Circle Route */}
                {planeTransform && (
                  <g
                    transform={`translate(${planeTransform.x}, ${planeTransform.y}) rotate(${planeTransform.angleDeg})`}
                    filter="url(#neon-glow)"
                    pointerEvents="none"
                  >
                    <circle
                      r={9}
                      fill="rgba(249, 115, 22, 0.25)"
                      stroke="#FDBA74"
                      strokeOpacity={0.65}
                      strokeWidth={0.8}
                    />
                    {/* Crisp airplane icon pointing right (0 deg) */}
                    <path
                      d="M7 0 L2.5 -1.4 L-2.8 -6.2 L-4.5 -6.2 L-1.5 -1.3 L-5.2 -0.8 L-6.8 -2.9 L-8 -2.9 L-6.9 0 L-8 2.9 L-6.8 2.9 L-5.2 0.8 L-1.5 1.3 L-4.5 6.2 L-2.8 6.2 L2.5 1.4 Z"
                      fill="#ffffff"
                      stroke="#F97316"
                      strokeWidth={0.45}
                    />
                  </g>
                )}
              </svg>

              {/* Bottom Status Strip */}
              <div className="px-3 py-2 bg-[#040C1E]/90 border-t border-blue-900/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-blue-200/80">
                <span>{t('exploreMap.dragHint')}</span>
                <span className="font-mono-nums text-emerald-300 font-semibold">
                  {originName} → {targetName}
                </span>
              </div>
            </div>

            {/* Quick Clickable Malaysian City Chips */}
            <div className="flex flex-wrap gap-1.5">
              {MALAYSIA_DESTINATIONS.map((city) => {
                const active = city.id === malaysiaCity.id;
                return (
                  <button
                    key={city.id}
                    type="button"
                    onClick={() => setDestinationId(city.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                      active
                        ? 'bg-[#F97316] text-white shadow-[0_0_14px_rgba(249,115,22,0.45)]'
                        : 'bg-[#0B1E47] hover:bg-[#14306B] text-blue-100 border border-blue-800/70'
                    }`}
                  >
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span>{city.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
