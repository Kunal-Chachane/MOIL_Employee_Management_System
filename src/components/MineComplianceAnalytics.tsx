import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  BarChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  ReferenceLine,
  Cell,
} from 'recharts';
import { ShieldCheck, CheckCircle2, AlertTriangle, CalendarCheck2 } from 'lucide-react';
import { Employee, TrainingProgramme, TrainingRecord } from '../types';
import { MOIL_LOGO_URL, VERIFIED_MOIL_MINES } from '../lib/constants';

interface MineComplianceAnalyticsProps {
  employees: Employee[];
  trainingRecords: TrainingRecord[];
  programmes: TrainingProgramme[];
  onSelectMine?: (mineName: string) => void;
  compact?: boolean;
}

interface MineMeta {
  key: string;
  name: string;
  region: string;
  isHq?: boolean;
}

// All 11 MOIL operational manganese mines across Maharashtra & Madhya Pradesh + HQ option
const ALL_MOIL_SITES: MineMeta[] = [
  ...VERIFIED_MOIL_MINES.filter((m) => m.type !== 'Corporate HQ').map((m) => ({
    key: m.key,
    name: m.name,
    region: `${m.district}, ${m.state === 'Madhya Pradesh' ? 'MP' : 'MH'}`,
  })),
  { key: 'parsoda', name: 'Parsoda', region: 'Nagpur, MH' },
  ...VERIFIED_MOIL_MINES.filter((m) => m.type === 'Corporate HQ').map((m) => ({
    key: m.key,
    name: m.name,
    region: `${m.district}, MH`,
    isHq: true,
  })),
];

const SAFETY_KEYWORD_RE =
  /safety|dgms|statut|mine\s*act|rescue|first\s*aid|blast|explos|ventilat|silica|dust|respirat|fire|emergency|mock\s*drill|ppe|hazard|electric|machin|roof|fall|strata|gas|occupational|health|refresher|induction|vt\b|vtc|vocational|sop|ergonom|environment/i;

const SAFETY_TOPIC_RULES: Array<{ label: string; regex: RegExp; color: string }> = [
  { label: 'DGMS & Statutory', regex: /dgms|statut|mine\s*act|refresher|vtc|vt\b|vocational|law|rule|regul/i, color: '#0F2744' },
  { label: 'Underground & Ventilation', regex: /underground|ventilat|strata|roof|gas|shaft|haulage|support/i, color: '#1D4ED8' },
  { label: 'Blasting & Explosives', regex: /blast|explos|detonat|drill|shot\s*fir/i, color: '#B91C1C' },
  { label: 'First Aid & Mine Rescue', regex: /first\s*aid|rescue|cpr|st\.?\s*john|trauma|medical/i, color: '#15803D' },
  { label: 'Dust, Silica & Health', regex: /dust|silica|respirat|ppe|occupational|health|hygiene|noise|heat/i, color: '#B45309' },
  { label: 'Electrical & Machinery', regex: /electric|machin|hemm|equipment|crane|conveyor|lockout|loto|mechanic/i, color: '#0D9488' },
  { label: 'Fire & Emergency Drills', regex: /fire|emergency|mock\s*drill|evacuat|hazard|disaster/i, color: '#7C2D12' },
];

export function isSafetyTraining(name?: string, department?: string): boolean {
  const text = `${name || ''} ${department || ''}`.trim();
  if (!text) return false;
  return SAFETY_KEYWORD_RE.test(text);
}

function classifySafetyTopic(name?: string, department?: string): string | null {
  const text = `${name || ''} ${department || ''}`.trim();
  if (!SAFETY_KEYWORD_RE.test(text)) return null;
  for (const rule of SAFETY_TOPIC_RULES) {
    if (rule.regex.test(text)) return rule.label;
  }
  return 'General Mining Safety';
}

function matchSiteKey(rawMine?: string): string | null {
  if (!rawMine) return null;
  const normalized = rawMine.toLowerCase().replace(/[^a-z\s]/g, ' ').trim();
  if (!normalized) return null;
  if (normalized.includes('parsoda')) return 'parsoda';
  if (normalized.includes('dongri') || normalized.includes('dongari')) return 'dongri buzurg';
  if (normalized.includes('bharweli')) return 'balaghat';
  if (
    normalized.includes('head office') ||
    normalized.includes('bhawan') ||
    normalized === 'ho' ||
    normalized.includes('h o') ||
    normalized.includes('corporate')
  ) {
    return 'nagpur';
  }
  for (const site of ALL_MOIL_SITES) {
    if (normalized.includes(site.key) || site.key.includes(normalized)) {
      return site.key;
    }
  }
  return null;
}

const COMPLIANCE_TARGET = 85;

function getComplianceBarColor(pct: number, totalEmployees: number): string {
  if (totalEmployees === 0) return '#CBD5E1';
  if (pct >= COMPLIANCE_TARGET) return '#15803D';
  if (pct >= 50) return '#B45309';
  return '#B91C1C';
}

interface ComplianceChartDatum {
  key: string;
  mine: string;
  shortName: string;
  region: string;
  totalEmployees: number;
  trainedEmployees: number;
  safetyTrainedEmployees: number;
  anyTrainingPct: number;
  safetyCompliancePct: number;
  completedWorkshops: number;
  ongoingWorkshops: number;
  scheduledWorkshops: number;
  totalWorkshops: number;
  workshopCompletionPct: number;
}

function ComplianceTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ComplianceChartDatum }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-lg p-3 text-xs space-y-1.5 min-w-[210px]">
      <div className="border-b border-slate-100 pb-1.5">
        <p className="font-display font-semibold text-[#0F2744] text-sm">{d.mine}</p>
        <p className="text-[11px] text-slate-500">{d.region}</p>
      </div>
      {d.totalEmployees === 0 ? (
        <p className="text-slate-500 italic">No employees recorded for this site yet.</p>
      ) : (
        <div className="space-y-1 tabular-nums">
          <div className="flex justify-between gap-4">
            <span className="text-slate-600">Total Employees</span>
            <span className="font-semibold text-slate-900">{d.totalEmployees}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-slate-600">Safety-Trained</span>
            <span className="font-semibold text-[#15803D]">
              {d.safetyTrainedEmployees} ({d.safetyCompliancePct}%)
            </span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-slate-600">Any Training</span>
            <span className="font-semibold text-[#0F2744]">
              {d.trainedEmployees} ({d.anyTrainingPct}%)
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function WorkshopTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: ComplianceChartDatum }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-lg p-3 text-xs space-y-1.5 min-w-[205px]">
      <div className="border-b border-slate-100 pb-1.5">
        <p className="font-display font-semibold text-[#0F2744] text-sm">{d.mine}</p>
        <p className="text-[11px] text-slate-500">{d.region}</p>
      </div>
      {d.totalWorkshops === 0 ? (
        <p className="text-slate-500 italic">No workshops scheduled yet.</p>
      ) : (
        <div className="space-y-1 tabular-nums">
          <div className="flex justify-between gap-4">
            <span className="text-[#15803D]">Completed</span>
            <span className="font-semibold text-slate-900">{d.completedWorkshops}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-[#B45309]">Ongoing</span>
            <span className="font-semibold text-slate-900">{d.ongoingWorkshops}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-[#0F2744]">Scheduled</span>
            <span className="font-semibold text-slate-900">{d.scheduledWorkshops}</span>
          </div>
          <div className="flex justify-between gap-4 pt-1 border-t border-slate-100">
            <span className="font-medium text-slate-700">Completion Rate</span>
            <span className="font-bold text-[#0F2744]">{d.workshopCompletionPct}%</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function MineComplianceAnalytics({
  employees,
  trainingRecords,
  programmes,
  onSelectMine,
  compact = false,
}: MineComplianceAnalyticsProps) {
  const [includeHq, setIncludeHq] = useState(false);
  const [workshopMode, setWorkshopMode] = useState<'count' | 'rate'>('count');

  const { mineData, summary, topicData } = useMemo(() => {
    const sites = includeHq ? ALL_MOIL_SITES : ALL_MOIL_SITES.filter((s) => !s.isHq);
    const map = new Map<
      string,
      {
        site: MineMeta;
        empSet: Set<string>;
        trainedEmpSet: Set<string>;
        safetyEmpSet: Set<string>;
        completedWorkshops: number;
        ongoingWorkshops: number;
        scheduledWorkshops: number;
      }
    >();

    sites.forEach((site) => {
      map.set(site.key, {
        site,
        empSet: new Set(),
        trainedEmpSet: new Set(),
        safetyEmpSet: new Set(),
        completedWorkshops: 0,
        ongoingWorkshops: 0,
        scheduledWorkshops: 0,
      });
    });

    employees.forEach((emp) => {
      if (emp.deleted) return;
      const key = matchSiteKey(emp.mineName);
      if (!key || !map.has(key)) return;
      map.get(key)!.empSet.add(emp.empNo);
    });

    const topicCounts = new Map<string, number>();

    trainingRecords.forEach((rec) => {
      const key = matchSiteKey(rec.mineName);
      if (key && map.has(key)) {
        const b = map.get(key)!;
        b.trainedEmpSet.add(rec.empNo);
        if (isSafetyTraining(rec.trainingName, rec.nameOfDepartment || rec.department)) {
          b.safetyEmpSet.add(rec.empNo);
        }
      }
      const topic = classifySafetyTopic(rec.trainingName, rec.nameOfDepartment || rec.department);
      if (topic) {
        topicCounts.set(topic, (topicCounts.get(topic) || 0) + 1);
      }
    });

    programmes.forEach((prog) => {
      const key = matchSiteKey(prog.mineName);
      if (!key || !map.has(key)) return;
      const b = map.get(key)!;
      if (prog.status === 'Completed') b.completedWorkshops += 1;
      else if (prog.status === 'Ongoing') b.ongoingWorkshops += 1;
      else b.scheduledWorkshops += 1;
    });

    let totalEmployees = 0;
    let totalTrainedEmployees = 0;
    let totalSafetyEmployees = 0;
    let totalCompletedWorkshops = 0;
    let totalWorkshops = 0;
    let minesMeetingTarget = 0;

    const rows: ComplianceChartDatum[] = Array.from(map.values()).map((b) => {
      const empCount = b.empSet.size;
      const trainedCount = empCount > 0 ? Array.from(b.trainedEmpSet).filter((id) => b.empSet.has(id)).length : b.trainedEmpSet.size;
      const safetyCount = empCount > 0 ? Array.from(b.safetyEmpSet).filter((id) => b.empSet.has(id)).length : b.safetyEmpSet.size;
      const anyTrainingPct = empCount > 0 ? Math.min(100, Math.round((trainedCount / empCount) * 100)) : 0;
      const safetyCompliancePct = empCount > 0 ? Math.min(100, Math.round((safetyCount / empCount) * 100)) : 0;
      const wsTotal = b.completedWorkshops + b.ongoingWorkshops + b.scheduledWorkshops;
      const wsRate = wsTotal > 0 ? Math.round((b.completedWorkshops / wsTotal) * 100) : 0;

      totalEmployees += empCount;
      totalTrainedEmployees += empCount > 0 ? trainedCount : 0;
      totalSafetyEmployees += empCount > 0 ? safetyCount : 0;
      totalCompletedWorkshops += b.completedWorkshops;
      totalWorkshops += wsTotal;
      if (empCount > 0 && safetyCompliancePct >= COMPLIANCE_TARGET) {
        minesMeetingTarget += 1;
      }

      const shortName =
        b.site.name === 'Dongri Buzurg'
          ? 'Dongri B.'
          : b.site.name === 'MOIL Bhawan (HQ)'
            ? 'HQ Nagpur'
            : b.site.name;

      return {
        key: b.site.key,
        mine: b.site.name,
        shortName,
        region: b.site.region,
        totalEmployees: empCount,
        trainedEmployees: trainedCount,
        safetyTrainedEmployees: safetyCount,
        anyTrainingPct,
        safetyCompliancePct,
        completedWorkshops: b.completedWorkshops,
        ongoingWorkshops: b.ongoingWorkshops,
        scheduledWorkshops: b.scheduledWorkshops,
        totalWorkshops: wsTotal,
        workshopCompletionPct: wsRate,
      };
    });

    const overallSafetyPct =
      totalEmployees > 0 ? Math.round((totalSafetyEmployees / totalEmployees) * 100) : 0;
    const overallAnyPct =
      totalEmployees > 0 ? Math.round((totalTrainedEmployees / totalEmployees) * 100) : 0;
    const overallWorkshopPct =
      totalWorkshops > 0 ? Math.round((totalCompletedWorkshops / totalWorkshops) * 100) : 0;

    const colorLookup = new Map(SAFETY_TOPIC_RULES.map((r) => [r.label, r.color]));
    colorLookup.set('General Mining Safety', '#475569');

    const topics = Array.from(topicCounts.entries())
      .map(([name, value]) => ({
        name,
        value,
        color: colorLookup.get(name) || '#0F2744',
      }))
      .sort((a, b) => b.value - a.value);

    return {
      mineData: rows,
      summary: {
        totalEmployees,
        totalSafetyEmployees,
        totalTrainedEmployees,
        overallSafetyPct,
        overallAnyPct,
        totalCompletedWorkshops,
        totalWorkshops,
        overallWorkshopPct,
        minesMeetingTarget,
        sitesCount: sites.length,
      },
      topicData: topics,
    };
  }, [employees, trainingRecords, programmes, includeHq]);

  const handleBarClick = (data: { payload?: ComplianceChartDatum; mine?: string } | null) => {
    if (!onSelectMine || !data) return;
    const mineName = data.payload?.mine || data.mine;
    if (mineName) onSelectMine(mineName);
  };

  return (
    <section className="surface-card p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <img
            src={MOIL_LOGO_URL}
            alt="MOIL Limited official logo"
            className="w-9 h-9 rounded-full bg-white ring-1 ring-slate-200 p-0.5 object-contain shrink-0 mt-0.5"
          />
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              Manganese Mining Safety Compliance &amp; Workshop Completion (11 Mines)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Live compliance rates from employee &amp; training records across Maharashtra &amp; Madhya Pradesh
              {onSelectMine ? ' · Click any mine bar to inspect reports' : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeHq}
              onChange={(e) => setIncludeHq(e.target.checked)}
              className="rounded border-slate-300 text-[#0F2744] focus:ring-[#0F2744]"
            />
            <span>Include HQ (Nagpur)</span>
          </label>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>Safety Compliance Rate</span>
            <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0" />
          </div>
          <p className="font-display text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {summary.overallSafetyPct}%
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {summary.totalSafetyEmployees} of {summary.totalEmployees} employees · Target {COMPLIANCE_TARGET}%
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>Workshop Completion</span>
            <CalendarCheck2 className="w-4 h-4 text-[#0F2744] shrink-0" />
          </div>
          <p className="font-display text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {summary.overallWorkshopPct}%
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {summary.totalCompletedWorkshops} of {summary.totalWorkshops} workshops completed
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>Overall Training Coverage</span>
            <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] shrink-0" />
          </div>
          <p className="font-display text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {summary.overallAnyPct}%
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {summary.totalTrainedEmployees} employees trained (all topics)
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>Mines at ≥{COMPLIANCE_TARGET}% Target</span>
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                summary.minesMeetingTarget === summary.sitesCount
                  ? 'text-[#15803D]'
                  : 'text-[#B45309]'
              }`}
            />
          </div>
          <p className="font-display text-2xl font-semibold text-slate-900 tabular-nums mt-1.5">
            {summary.minesMeetingTarget} / {summary.sitesCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Sites meeting safety benchmark
          </p>
        </div>
      </div>

      {/* Primary 11-Mine Recharts Row */}
      <div className={`grid grid-cols-1 ${compact ? 'xl:grid-cols-2' : 'lg:grid-cols-2'} gap-5`}>
        {/* Chart 1: Safety Compliance Rate vs Any-Training Coverage */}
        <div className="border border-slate-200 rounded-lg p-4 bg-white">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900">
                Safety Compliance Rate by Mine (%)
              </h4>
              <p className="text-[11px] text-slate-500">
                Green ≥{COMPLIANCE_TARGET}% · Amber 50–84% · Red &lt;50% vs. overall training line
              </p>
            </div>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={mineData} margin={{ top: 10, right: 12, left: -12, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="shortName"
                  tick={{ fontSize: 10, fill: '#334155' }}
                  interval={0}
                  angle={-30}
                  textAnchor="end"
                  height={56}
                />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 10, fill: '#475569' }}
                />
                <Tooltip content={<ComplianceTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                <ReferenceLine
                  y={COMPLIANCE_TARGET}
                  stroke="#15803D"
                  strokeDasharray="4 4"
                  label={{
                    value: `${COMPLIANCE_TARGET}% Target`,
                    position: 'insideTopRight',
                    fill: '#15803D',
                    fontSize: 10,
                    fontWeight: 600,
                  }}
                />
                <Bar
                  dataKey="safetyCompliancePct"
                  name="Safety Compliance %"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={28}
                  className={onSelectMine ? 'cursor-pointer' : undefined}
                  onClick={(d) => handleBarClick(d)}
                >
                  {mineData.map((entry) => (
                    <Cell
                      key={entry.key}
                      fill={getComplianceBarColor(entry.safetyCompliancePct, entry.totalEmployees)}
                    />
                  ))}
                </Bar>
                <Line
                  type="monotone"
                  dataKey="anyTrainingPct"
                  name="Any Training Coverage %"
                  stroke="#0F2744"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#0F2744' }}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Workshop Completion Status Across 11 Mines */}
        <div className="border border-slate-200 rounded-lg p-4 bg-white">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900">
                Workshop Completion Across 11 Mines
              </h4>
              <p className="text-[11px] text-slate-500">
                Live breakdown from Training Calendar &amp; Programmes
              </p>
            </div>
            <div className="inline-flex rounded-md border border-slate-200 p-0.5 bg-slate-50 self-start">
              <button
                type="button"
                onClick={() => setWorkshopMode('count')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer transition-colors ${
                  workshopMode === 'count'
                    ? 'bg-white text-[#0F2744] shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Count
              </button>
              <button
                type="button"
                onClick={() => setWorkshopMode('rate')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer transition-colors ${
                  workshopMode === 'rate'
                    ? 'bg-white text-[#0F2744] shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Rate %
              </button>
            </div>
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              {workshopMode === 'count' ? (
                <BarChart data={mineData} margin={{ top: 10, right: 12, left: -12, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    dataKey="shortName"
                    tick={{ fontSize: 10, fill: '#334155' }}
                    interval={0}
                    angle={-30}
                    textAnchor="end"
                    height={56}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#475569' }} />
                  <Tooltip content={<WorkshopTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                  <Bar
                    dataKey="completedWorkshops"
                    name="Completed"
                    stackId="ws"
                    fill="#15803D"
                    maxBarSize={28}
                    className={onSelectMine ? 'cursor-pointer' : undefined}
                    onClick={(d) => handleBarClick(d)}
                  />
                  <Bar
                    dataKey="ongoingWorkshops"
                    name="Ongoing"
                    stackId="ws"
                    fill="#B45309"
                    maxBarSize={28}
                    className={onSelectMine ? 'cursor-pointer' : undefined}
                    onClick={(d) => handleBarClick(d)}
                  />
                  <Bar
                    dataKey="scheduledWorkshops"
                    name="Scheduled"
                    stackId="ws"
                    fill="#0F2744"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={28}
                    className={onSelectMine ? 'cursor-pointer' : undefined}
                    onClick={(d) => handleBarClick(d)}
                  />
                </BarChart>
              ) : (
                <BarChart data={mineData} margin={{ top: 10, right: 12, left: -12, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    dataKey="shortName"
                    tick={{ fontSize: 10, fill: '#334155' }}
                    interval={0}
                    angle={-30}
                    textAnchor="end"
                    height={56}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 10, fill: '#475569' }}
                  />
                  <Tooltip content={<WorkshopTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 11, paddingTop: 4 }} />
                  <ReferenceLine y={COMPLIANCE_TARGET} stroke="#15803D" strokeDasharray="4 4" />
                  <Bar
                    dataKey="workshopCompletionPct"
                    name="Completion Rate %"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={28}
                    className={onSelectMine ? 'cursor-pointer' : undefined}
                    onClick={(d) => handleBarClick(d)}
                  >
                    {mineData.map((entry) => (
                      <Cell
                        key={entry.key}
                        fill={
                          entry.totalWorkshops === 0
                            ? '#CBD5E1'
                            : entry.workshopCompletionPct >= 75
                              ? '#15803D'
                              : entry.workshopCompletionPct >= 40
                                ? '#B45309'
                                : '#0F2744'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Chart 3: Safety & Statutory Topic Breakdown (shown in full dashboard view) */}
      {!compact && (
        <div className="border border-slate-200 rounded-lg p-4 bg-white">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900">
                Manganese Mining Safety Training Breakdown by Topic
              </h4>
              <p className="text-[11px] text-slate-500">
                Categorized from completed training records matching safety, statutory, rescue, blasting, and occupational health keywords
              </p>
            </div>
            <span className="text-xs font-medium text-slate-600 tabular-nums shrink-0">
              {topicData.reduce((sum, t) => sum + t.value, 0)} safety records classified
            </span>
          </div>
          {topicData.length === 0 ? (
            <div className="h-44 flex items-center justify-center text-xs text-slate-500 bg-slate-50 rounded-md border border-dashed border-slate-200 px-4 text-center">
              No safety or statutory training records match the current filters yet. Import Excel training data or schedule workshops in the Training Calendar.
            </div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topicData}
                  layout="vertical"
                  margin={{ top: 4, right: 24, left: 10, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis
                    dataKey="name"
                    type="category"
                    width={165}
                    tick={{ fontSize: 11, fill: '#334155' }}
                  />
                  <Tooltip
                    formatter={(val) => [`${val} training records`, 'Completed']}
                    contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: '#E2E8F0' }}
                  />
                  <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={22}>
                    {topicData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
