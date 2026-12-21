import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { MineCoordinate } from '../types';

export interface MineMapDatum {
  coord: MineCoordinate;
  mineLabel: string;
  employeeCount: number;
  trainingCount: number;
  feedbackPct: number;
  avgRating: number;
}

interface MinesMapProps {
  mines: MineMapDatum[];
  selectedMineKey: string | null;
  onSelectMine: (mine: MineMapDatum) => void;
}

export function MinesMap({ mines, selectedMineKey, onSelectMine }: MinesMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [21.55, 79.68],
      zoom: 8,
      scrollWheelZoom: false,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const maxCount = Math.max(1, ...mines.map((m) => m.employeeCount));

    mines.forEach((m) => {
      const isSelected = selectedMineKey === m.coord.key;
      const radius = 8 + Math.round((m.employeeCount / maxCount) * 16);
      const color = isSelected ? '#B91C1C' : '#0F2744';

      const marker = L.circleMarker([m.coord.lat, m.coord.lng], {
        radius: m.employeeCount > 0 ? radius : 7,
        fillColor: color,
        color: '#FFFFFF',
        weight: 2,
        opacity: 1,
        fillOpacity: m.employeeCount > 0 ? 0.85 : 0.45,
      });

      const popupDiv = document.createElement('div');
      popupDiv.style.fontFamily = 'Public Sans, sans-serif';
      popupDiv.style.fontSize = '12px';
      popupDiv.style.lineHeight = '1.45';
      const title = document.createElement('strong');
      title.textContent = `${m.coord.name} (${m.coord.state})`;
      popupDiv.appendChild(title);
      const details = document.createElement('div');
      details.style.marginTop = '4px';
      details.textContent = `Employees: ${m.employeeCount} · Trainings: ${m.trainingCount} · Feedback: ${m.feedbackPct.toFixed(0)}% · Avg Rating: ${m.avgRating > 0 ? m.avgRating.toFixed(1) : '—'}`;
      popupDiv.appendChild(details);
      const src = document.createElement('div');
      src.style.marginTop = '4px';
      src.style.fontSize = '10px';
      src.style.color = '#64748B';
      src.textContent = `${m.coord.lat.toFixed(4)}°N, ${m.coord.lng.toFixed(4)}°E · ${m.coord.type}`;
      popupDiv.appendChild(src);

      marker.bindPopup(popupDiv);
      marker.on('click', () => onSelectMine(m));
      marker.addTo(group);
    });
  }, [mines, selectedMineKey, onSelectMine]);

  return (
    <div
      ref={containerRef}
      className="w-full h-[380px] rounded-md border border-slate-200 overflow-hidden bg-slate-100"
    />
  );
}
