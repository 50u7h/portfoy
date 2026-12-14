import { useEffect, useRef } from 'react';
import {
  ArcElement,
  Chart,
  DoughnutController,
  Tooltip
} from 'chart.js';
import type { AllocationItem, CurrencyCode } from '../types/portfolio';
import { formatMoney } from '../lib/format';

Chart.register(DoughnutController, ArcElement, Tooltip);

const ALLOC_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899'];

interface AllocationChartProps {
  allocation: AllocationItem[];
  totalValue: number;
  currency: CurrencyCode;
  usdRate: number;
  isPrivate: boolean;
  themeKey: string;
}

export function AllocationChart({
  allocation,
  totalValue,
  currency,
  usdRate,
  isPrivate,
  themeKey
}: AllocationChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'doughnut'> | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const doughnutBorder = getComputedStyle(document.documentElement)
      .getPropertyValue('--doughnut-border')
      .trim() || '#131c31';

    const labels = allocation.map((a) => a.name);
    const values = allocation.map((a) => a.value);

    const tooltipLabel = (ctx: { label: string; parsed: number }) => {
      const pct = totalValue > 0 ? ((ctx.parsed / totalValue) * 100).toFixed(1) : '0.0';
      return isPrivate
        ? ` ${ctx.label}: %${pct}`
        : ` ${ctx.label}: ${formatMoney(ctx.parsed, currency, usdRate, false)} (%${pct})`;
    };

    if (!chartRef.current) {
      chartRef.current = new Chart(canvas, {
        type: 'doughnut',
        data: {
          labels,
          datasets: [
            {
              data: values,
              backgroundColor: ALLOC_COLORS,
              borderColor: doughnutBorder,
              borderWidth: 2
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: tooltipLabel } }
          }
        }
      });
    } else {
      chartRef.current.data.labels = labels;
      chartRef.current.data.datasets[0].data = values;
      chartRef.current.data.datasets[0].borderColor = doughnutBorder;
      if (chartRef.current.options.plugins?.tooltip?.callbacks) {
        chartRef.current.options.plugins.tooltip.callbacks.label = tooltipLabel;
      }
      chartRef.current.update('none');
    }
  }, [allocation, totalValue, currency, usdRate, isPrivate, themeKey]);

  useEffect(() => {
    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, []);

  return (
    <div className="card p-4 lg:p-6 flex flex-col justify-between">
      <h2 className="t-primary text-base font-bold mb-3">Varlık Dağılımı</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-4 items-center my-auto">
        <div className="h-56 lg:h-64 flex items-center justify-center">
          <canvas ref={canvasRef} role="img" aria-label="Portföy varlık dağılımı grafiği" />
        </div>
        <div className="space-y-2.5">
          {allocation.map((a, idx) => {
            const curPctNum = a.currentPct * 100;
            const hasTarget = typeof a.targetPct === 'number' && a.targetPct > 0;
            const targetPctNum = hasTarget && a.targetPct ? a.targetPct * 100 : 0;
            const diffPct = hasTarget ? curPctNum - targetPctNum : 0;

            return (
              <div key={a.name} className="sub-box flex items-center justify-between rounded-xl px-3.5 py-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ background: ALLOC_COLORS[idx % ALLOC_COLORS.length] }}
                  />
                  <div className="truncate">
                    <div className="t-primary font-semibold text-sm truncate">{a.name}</div>
                    <div className="t-muted text-xs">
                      %{curPctNum.toFixed(2)}
                      {hasTarget && (
                        <span className="opacity-75"> / Hedef %{targetPctNum.toFixed(0)}</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-right ml-2 shrink-0">
                  <div className="t-primary font-bold text-sm whitespace-nowrap tabular-nums">
                    {formatMoney(a.value, currency, usdRate, isPrivate)}
                  </div>
                  {hasTarget && Math.abs(diffPct) >= 1 && (
                    <div
                      className={`text-[10px] font-semibold tabular-nums ${
                        diffPct > 0 ? 'text-amber-500' : 'text-blue-400'
                      }`}
                    >
                      {diffPct > 0 ? '+' : ''}%{diffPct.toFixed(1)} sapma
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
