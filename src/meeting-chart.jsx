import React, { useRef, useEffect } from "react";
import {
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  useActiveTooltipLabel,
  Rectangle,
} from "recharts";

function ValueTip({ active, payload, unit }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="chart-tip" role="status">
      <span>{row.label}</span>
      <strong>
        {row.value}
        {unit && " " + unit}
      </strong>
    </div>
  );
}

function ChartFocus({ activeTick }) {
  const label = useActiveTooltipLabel();
  useEffect(() => {
    activeTick.current = label;
  }, [activeTick, label]);
  return null;
}

export function MeetingChart({
  title,
  caption,
  data,
  unit,
  onSelect,
  selectedBin,
}) {
  const activeTick = useRef(null);
  function onKeyDown(event) {
    if (!onSelect || (event.key !== "Enter" && event.key !== " ")) return;
    const index = data.findIndex((row) => row.tick === activeTick.current);
    if (index >= 0) {
      event.preventDefault();
      onSelect(index);
    }
  }
  return (
    <figure className="activity">
      <figcaption>
        <span>{title}</span>
        <small>{caption}</small>
      </figcaption>
      <div className="meeting-chart" onKeyDown={onKeyDown}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            accessibilityLayer
            aria-label={title}
            data={data}
            margin={{ top: 12, right: 5, bottom: 0, left: 5 }}
          >
            {onSelect && <ChartFocus activeTick={activeTick} />}
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis
              dataKey="tick"
              height={28}
              axisLine={false}
              tickLine={false}
              minTickGap={12}
              tick={{
                fill: "var(--sub)",
                fontSize: 10,
                fontFamily: "var(--mono)",
              }}
            />
            <Tooltip
              cursor={false}
              content={<ValueTip unit={unit} />}
              isAnimationActive={false}
            />
            <Bar
              onClick={onSelect ? (_, index) => onSelect(index) : undefined}
              cursor={onSelect ? "pointer" : undefined}
              shape={
                onSelect
                  ? (props) => (
                      <Rectangle
                        {...props}
                        fill={
                          props.index === selectedBin
                            ? "var(--accent)"
                            : props.fill
                        }
                      />
                    )
                  : undefined
              }
              dataKey="value"
              fill="var(--chart-bar)"
              activeBar={{ fill: "var(--accent)" }}
              radius={[3, 3, 0, 0]}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
