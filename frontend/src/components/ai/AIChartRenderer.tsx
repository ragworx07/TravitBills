import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type { AIChatResponse } from '../../types/api';

const CHART_COLORS = ['#4f46e5', '#0f766e', '#c2410c', '#9333ea', '#be123c'];

export default function AIChartRenderer({ response }: { response: AIChatResponse }) {
  const data = response.data || [];
  const xKey = response.x_key || 'name';
  const yKeys = response.y_keys?.length ? response.y_keys : ['amount'];

  if (!data.length) {
    return <p className="rounded-2xl bg-slate-50 p-4 text-base text-slate-600">No chart data matched your question.</p>;
  }

  if (response.chart_type === 'pie') {
    return (
      <div className="h-[min(22.5rem,70dvh)] min-w-0 overflow-hidden rounded-3xl border border-slate-200 bg-white p-4">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey={yKeys[0]} nameKey={xKey} outerRadius={120} label>
              {data.map((_, index) => (
                <Cell key={index} fill={CHART_COLORS[index % CHART_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      </div>
    );
  }

  const Chart = response.chart_type === 'line' ? LineChart : BarChart;
  return (
    <div className="h-[min(23.75rem,70dvh)] min-w-0 overflow-hidden rounded-3xl border border-slate-200 bg-white p-4">
      <ResponsiveContainer width="100%" height="100%">
        <Chart data={data}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey={xKey} />
          <YAxis />
          <Tooltip />
          {yKeys.map((key, index) =>
            response.chart_type === 'line' ? (
              <Line key={key} type="monotone" dataKey={key} stroke={CHART_COLORS[index % CHART_COLORS.length]} strokeWidth={3} />
            ) : (
              <Bar key={key} dataKey={key} fill={CHART_COLORS[index % CHART_COLORS.length]} radius={[8, 8, 0, 0]} />
            ),
          )}
        </Chart>
      </ResponsiveContainer>
    </div>
  );
}
