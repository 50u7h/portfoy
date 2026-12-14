import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip
} from 'chart.js';
import type { ChartMode, CleanHistoryPoint, CurrencyCode, HistoryRange } from '../types/portfolio';
import {
  computeOrganicSeriesTry,
  convertPointToCurrency,
  filterHistoryByRange
} from '../lib/analytics';
import { formatSignedMoney, formatSignedPct } from '../lib/format';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Filler,
  Legend,
  Tooltip
);

interface HistoryChartProps {
  series: CleanHistoryPoint[];
  baseDate: Date;
  baseShortLabel: string;
  chartMode: ChartMode;
  historyRange: HistoryRange;
  currency: CurrencyCode;
  usdRate: number;
  isPrivate: boolean;
  themeKey: string;
  onModeChange: (mode: ChartMode) => void;
  onRangeChange: (range: HistoryRange) => void;
}

const MODE_OPTIONS: { key: ChartMode; label: string }[] = [
  { key: 'total', label: 'Toplam' },
  { key: 'organic', label: 'Organik Kâr' },
  { key: 'stacked', label: 'Yığılmış' },
  { key: 'lines', label: 'Sınıflar' }
];

const RANGE_OPTIONS: { key: HistoryRange; label: string }[] = [
  { key: '1W', label: '1 Hafta' },
  { key: '1M', label: '1 Ay' },
  { key: '1Y', label: '1 Yıl' },
  { key: 'ALL', label: 'Tümü' }
];

export function HistoryChart({
  series,
  baseDate,
  baseShortLabel,
  chartMode,
  historyRange,
  currency,
  usdRate,
  isPrivate,
  themeKey,
  onModeChange,
  onRangeChange
}: HistoryChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'line'> | null>(null);
  const [showDataTable, setShowDataTable] = useState(false);

  const filtered = useMemo(
    () => filterHistoryByRange(series, baseDate, historyRange),
    [series, baseDate, historyRange]
  );

  const organicSeriesTry = useMemo(() => computeOrganicSeriesTry(filtered), [filtered]);
  const accessibleRows = useMemo(
    () =>
      filtered.map((point, index) => {
        const values =
          chartMode === 'total'
            ? [{ label: 'Toplam portföy', value: point.total }]
            : chartMode === 'organic'
              ? [{ label: 'Kümülatif organik kâr', value: organicSeriesTry[index] || 0 }]
              : [
                  { label: 'Fonlar', value: point.funds },
                  { label: 'Altın', value: point.gold },
                  { label: 'Döviz', value: point.fx },
                  ...(chartMode === 'stacked' ? [{ label: 'Nakit TL', value: point.cash }] : [])
                ];
        return {
          key: `${point.dt.getTime()}-${index}`,
          date: point.label,
          values: values.map((entry) => ({
            label: entry.label,
            value: convertPointToCurrency(entry.value, point.usdRate, usdRate, currency)
          }))
        };
      }),
    [filtered, chartMode, organicSeriesTry, usdRate, currency]
  );

  const chartRangeLabel: Record<HistoryRange, string> = {
    '1W': 'son 1 hafta',
    '1M': 'son 1 ay',
    '1Y': 'son 1 yıl',
    ALL: 'tüm tarihçe'
  };

  const kpi = useMemo(() => {
    if (filtered.length === 0) {
      return { low: '--', high: '--', changeText: '--', changeCls: 't-primary' };
    }
    const refVals =
      chartMode === 'organic'
        ? organicSeriesTry.map((v, i) => convertPointToCurrency(v, filtered[i].usdRate, usdRate, currency))
        : filtered.map((h) => convertPointToCurrency(h.total, h.usdRate, usdRate, currency));

    const minVal = Math.min(...refVals);
    const maxVal = Math.max(...refVals);

    const fmtConverted = (val: number, signed: boolean) => {
      if (isPrivate) return '••••••';
      const prefix = currency === 'USD' ? '$' : '₺';
      const sign = signed ? (val > 0.01 ? '+' : val < -0.01 ? '-' : '') : '';
      return (
        sign +
        prefix +
        Math.abs(val).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      );
    };

    const firstTotal = filtered[0].total;
    const lastTotal = filtered[filtered.length - 1].total;
    const periodFlow = filtered.slice(1).reduce((s, p) => s + (Number(p.netCashFlow) || 0), 0);
    const netDiff = lastTotal - firstTotal - periodFlow;
    const netPct = firstTotal > 0 ? netDiff / firstTotal : 0;

    return {
      low: fmtConverted(minVal, chartMode === 'organic'),
      high: fmtConverted(maxVal, chartMode === 'organic'),
      changeText: `${formatSignedMoney(netDiff, currency, usdRate, isPrivate)} (${formatSignedPct(netPct)})`,
      changeCls:
        netDiff > 0.01
          ? 'text-emerald-500'
          : netDiff < -0.01
            ? 'text-rose-500'
            : 't-primary'
    };
  }, [filtered, organicSeriesTry, chartMode, currency, usdRate, isPrivate]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const gridColor = styles.getPropertyValue('--chart-grid').trim() || 'rgba(51,65,85,0.25)';
    const tickColor = styles.getPropertyValue('--chart-tick').trim() || '#94a3b8';
    const ptRadius = filtered.length <= 20 ? 3.5 : 0;
    const conv = (val: number, ptUsd: number) => convertPointToCurrency(val, ptUsd, usdRate, currency);

    let datasets: Chart<'line'>['data']['datasets'] = [];
    let isStacked = false;

    if (chartMode === 'total') {
      const gradient = ctx.createLinearGradient(0, 0, 0, 260);
      gradient.addColorStop(0, 'rgba(37, 99, 235, 0.30)');
      gradient.addColorStop(1, 'rgba(37, 99, 235, 0.0)');
      datasets = [
        {
          label: 'Toplam Portföy',
          data: filtered.map((h) => conv(h.total, h.usdRate)),
          borderColor: '#2563eb',
          backgroundColor: gradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.3,
          pointRadius: ptRadius,
          pointHoverRadius: 5,
          pointBackgroundColor: '#3b82f6'
        }
      ];
    } else if (chartMode === 'organic') {
      const lastOrg = organicSeriesTry.length > 0 ? organicSeriesTry[organicSeriesTry.length - 1] : 0;
      const lineColor = lastOrg >= 0 ? '#10b981' : '#f43f5e';
      const gradient = ctx.createLinearGradient(0, 0, 0, 260);
      gradient.addColorStop(0, lastOrg >= 0 ? 'rgba(16, 185, 129, 0.30)' : 'rgba(244, 63, 94, 0.30)');
      gradient.addColorStop(1, 'rgba(16, 185, 129, 0.0)');
      datasets = [
        {
          label: 'Kümülatif Organik Kâr',
          data: organicSeriesTry.map((v, i) => conv(v, filtered[i].usdRate)),
          borderColor: lineColor,
          backgroundColor: gradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.3,
          pointRadius: ptRadius,
          pointHoverRadius: 5,
          pointBackgroundColor: lineColor
        }
      ];
    } else if (chartMode === 'stacked') {
      isStacked = true;
      datasets = [
        {
          label: 'Yatırım Fonları',
          data: filtered.map((h) => conv(h.funds, h.usdRate)),
          borderColor: '#3b82f6',
          backgroundColor: 'rgba(59, 130, 246, 0.45)',
          borderWidth: 1.8,
          fill: true,
          tension: 0.3,
          pointRadius: 0,
          pointHoverRadius: 4
        },
        {
          label: 'Altın',
          data: filtered.map((h) => conv(h.gold, h.usdRate)),
          borderColor: '#f59e0b',
          backgroundColor: 'rgba(245, 158, 11, 0.45)',
          borderWidth: 1.8,
          fill: true,
          tension: 0.3,
          pointRadius: 0,
          pointHoverRadius: 4
        },
        {
          label: 'Döviz',
          data: filtered.map((h) => conv(h.fx, h.usdRate)),
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.45)',
          borderWidth: 1.8,
          fill: true,
          tension: 0.3,
          pointRadius: 0,
          pointHoverRadius: 4
        },
        {
          label: 'Nakit TL',
          data: filtered.map((h) => conv(h.cash, h.usdRate)),
          borderColor: '#8b5cf6',
          backgroundColor: 'rgba(139, 92, 246, 0.45)',
          borderWidth: 1.8,
          fill: true,
          tension: 0.3,
          pointRadius: 0,
          pointHoverRadius: 4
        }
      ];
    } else {
      datasets = [
        {
          label: 'Yatırım Fonları',
          data: filtered.map((h) => conv(h.funds, h.usdRate)),
          borderColor: '#3b82f6',
          backgroundColor: 'transparent',
          borderWidth: 2.3,
          fill: false,
          tension: 0.3,
          pointRadius: ptRadius,
          pointHoverRadius: 5
        },
        {
          label: 'Altın',
          data: filtered.map((h) => conv(h.gold, h.usdRate)),
          borderColor: '#f59e0b',
          backgroundColor: 'transparent',
          borderWidth: 2.3,
          fill: false,
          tension: 0.3,
          pointRadius: ptRadius,
          pointHoverRadius: 5
        },
        {
          label: 'Döviz',
          data: filtered.map((h) => conv(h.fx, h.usdRate)),
          borderColor: '#10b981',
          backgroundColor: 'transparent',
          borderWidth: 2.3,
          fill: false,
          tension: 0.3,
          pointRadius: ptRadius,
          pointHoverRadius: 5
        }
      ];
    }

    const labels = filtered.map((h) => h.label);
    const options: Chart<'line'>['options'] = {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: chartMode === 'stacked' || chartMode === 'lines',
          labels: {
            color: tickColor,
            usePointStyle: true,
            boxWidth: 8,
            font: { size: 11, weight: 'bold' }
          }
        },
        tooltip: {
          callbacks: {
            label: (c) => {
              if (isPrivate) return ` ${c.dataset.label}: ••••••`;
              const prefix = currency === 'USD' ? '$' : '₺';
              const val = Number(c.parsed.y);
              const sign = chartMode === 'organic' && val > 0.01 ? '+' : '';
              return (
                ` ${c.dataset.label}: ` +
                sign +
                prefix +
                val.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              );
            }
          }
        }
      },
      scales: {
        x: {
          grid: { color: gridColor },
          ticks: { color: tickColor, maxTicksLimit: 4, maxRotation: 0, autoSkip: true, font: { size: 10 } }
        },
        y: {
          stacked: isStacked,
          grid: { color: gridColor },
          ticks: {
            color: tickColor,
            font: { size: 11 },
            callback: (v) => {
              if (isPrivate) return '•••';
              const prefix = currency === 'USD' ? '$' : '₺';
              return prefix + Math.round(Number(v)).toLocaleString('tr-TR');
            }
          }
        }
      }
    };

    if (!chartRef.current) {
      chartRef.current = new Chart(ctx, {
        type: 'line',
        data: { labels, datasets },
        options
      });
    } else {
      chartRef.current.data.labels = labels;
      chartRef.current.data.datasets = datasets;
      chartRef.current.options = options;
      chartRef.current.update('none');
    }
  }, [filtered, organicSeriesTry, chartMode, currency, usdRate, isPrivate, themeKey]);

  useEffect(() => {
    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, []);

  const subMap: Record<ChartMode, string> = {
    total: `${baseShortLabel} bazlı toplam değer değişimi`,
    organic: 'Nakit giriş/çıkışlarından arındırılmış kümülatif organik kâr (tutarsal)',
    stacked: 'Varlık sınıflarının toplam portföye yığılmış katkısı',
    lines: 'Fon, Altın ve Döviz gelişim eğrilerinin karşılaştırması'
  };

  return (
    <div className="lg:col-span-7 min-w-0 card p-4 lg:p-6 flex flex-col justify-between space-y-3">
      <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h2 className="t-primary text-base font-bold">Portföy Gelişim Eğrisi</h2>
          <p className="t-muted text-xs truncate">{subMap[chartMode]}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto xl:shrink-0">
          <div role="group" aria-label="Grafik görünümü" className="inline-flex flex-wrap sm:flex-nowrap sub-box p-0.5 rounded-xl text-[11px] sm:text-xs font-semibold max-w-full">
            {MODE_OPTIONS.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => onModeChange(m.key)}
                aria-pressed={chartMode === m.key}
                className={`${
                  chartMode === m.key ? 'range-active' : 't-muted'
                } min-h-11 px-2 sm:px-2.5 py-1 rounded-lg transition whitespace-nowrap`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Grafik tarih aralığı" className="inline-flex flex-wrap sub-box p-0.5 rounded-xl text-[11px] sm:text-xs font-semibold">
            {RANGE_OPTIONS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => onRangeChange(r.key)}
                aria-pressed={historyRange === r.key}
                className={`${
                  historyRange === r.key ? 'range-active' : 't-muted'
                } min-h-11 px-2 sm:px-2.5 py-1 rounded-lg transition`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="relative h-60 lg:h-64 w-full min-w-0 overflow-hidden">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Seçilen döneme göre portföy gelişim grafiği"
          aria-describedby="history-chart-summary"
        />
        {filtered.length === 0 && (
          <p className="t-muted absolute inset-0 flex items-center justify-center text-sm pointer-events-none">
            Bu aralıkta gösterilecek tarihçe verisi yok.
          </p>
        )}
      </div>
      <p id="history-chart-summary" className="sr-only">
        {filtered.length
          ? `${chartMode === 'organic' ? 'Organik kâr' : chartMode === 'total' ? 'Portföy toplam değeri' : 'Varlık sınıfları'} grafiği, ${chartRangeLabel[historyRange]}, ${filtered.length} tarih noktası. ${filtered[0].label} ile ${filtered[filtered.length - 1].label} arası. Ayrıntılı veriler aşağıdaki tabloda.`
          : `${chartRangeLabel[historyRange]} için grafik verisi yok.`}
      </p>
      <details
        className="text-xs"
        onToggle={(event) => setShowDataTable((event.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="t-secondary cursor-pointer min-h-10 inline-flex items-center underline underline-offset-2">
          Grafik verilerini tablo olarak görüntüle
        </summary>
        {showDataTable && (
          <div className="overflow-x-auto max-h-80 mt-2 rounded-xl border b-soft">
            {accessibleRows.length ? (
              <table className="w-full text-left border-collapse">
                <caption className="sr-only">Grafikte gösterilen tarih ve değerler</caption>
                <thead className="sticky top-0 sub-box">
                  <tr className="t-muted border-b b-soft">
                    <th scope="col" className="px-3 py-2">Tarih</th>
                    {accessibleRows[0].values.map((entry) => (
                      <th key={entry.label} scope="col" className="px-3 py-2 text-right whitespace-nowrap">
                        {entry.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y b-soft">
                  {accessibleRows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row" className="t-secondary px-3 py-2 whitespace-nowrap font-medium">
                        {row.date}
                      </th>
                      {row.values.map((entry) => (
                        <td key={entry.label} className="t-primary px-3 py-2 text-right tabular-nums whitespace-nowrap">
                          {isPrivate
                            ? '••••••'
                            : `${entry.value < 0 ? '-' : ''}${currency === 'USD' ? '$' : '₺'}${Math.abs(entry.value).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="t-muted p-3">Bu aralık için görüntülenecek tarihçe verisi yok.</p>
            )}
          </div>
        )}
      </details>

      <div className="grid grid-cols-3 gap-1.5 sm:gap-2 pt-2.5 border-t b-soft text-center sm:text-left">
        <div className="sub-box rounded-xl px-2 sm:px-3 py-2 min-w-0">
          <div className="t-muted text-[10px] font-semibold truncate">Dönem En Düşük</div>
          <div className="t-primary text-[11px] sm:text-sm font-bold tabular-nums truncate mt-0.5">
            {kpi.low}
          </div>
        </div>
        <div className="sub-box rounded-xl px-2 sm:px-3 py-2 min-w-0">
          <div className="t-muted text-[10px] font-semibold truncate">Dönem Zirve</div>
          <div className="t-primary text-[11px] sm:text-sm font-bold tabular-nums truncate mt-0.5">
            {kpi.high}
          </div>
        </div>
        <div className="sub-box rounded-xl px-2 sm:px-3 py-2 min-w-0">
          <div className="t-muted text-[10px] font-semibold truncate">Dönem Net Değişim</div>
          <div className={`text-[11px] sm:text-sm font-bold tabular-nums truncate mt-0.5 ${kpi.changeCls}`}>
            {kpi.changeText}
          </div>
        </div>
      </div>
    </div>
  );
}
