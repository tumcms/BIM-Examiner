export type BarChartDatum = {
  label: string;
  value: number | null;
  color?: string;
};

export type BarChartProps = {
  title: string;
  data: BarChartDatum[];
  formatValue?: (value: number) => string;
  defaultColor?: string;
};

export function BarChart({ title, data, formatValue, defaultColor = "var(--blue-500)" }: BarChartProps) {
  const max = Math.max(1, ...data.map((d) => d.value ?? 0));
  const fmt = formatValue ?? ((v: number) => v.toFixed(1));

  return (
    <div className="cmp-chart">
      <div className="cmp-chart__title">{title}</div>
      {data.length === 0 ? (
        <div className="cmp-chart__empty">No data.</div>
      ) : (
        data.map((d) => {
          const pct = d.value == null ? 0 : Math.max(0, Math.min(100, (d.value / max) * 100));
          return (
            <div className="cmp-chart__row" key={d.label}>
              <div className="cmp-chart__label" title={d.label}>{d.label}</div>
              <div className="cmp-chart__bar">
                <div
                  className="cmp-chart__bar-fill"
                  style={{ width: `${pct}%`, background: d.color ?? defaultColor }}
                />
              </div>
              <div className="cmp-chart__value">{d.value == null ? "-" : fmt(d.value)}</div>
            </div>
          );
        })
      )}
    </div>
  );
}
