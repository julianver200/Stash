// The Overview's two charts (DESIGN.md components.overview), split from OverviewPane so Recharts is a
// lazily loaded chunk. Charts are pictures for sighted users: hidden from assistive tech, no keyboard
// layer, and each carries an sr-only table with the same numbers; every series is named in text.
import type { ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import type { OverviewStats } from '../../../shared/stats/overview'
import { announce } from '../lib/api'
import { useVaultStore } from '../stores/useVaultStore'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'

const projectConfig = {
  // Prod is the env tag's colour (AC-13: named in the legend, so not colour alone); the rest is accent.
  prodKeys: { label: 'Prod', color: 'var(--color-env-prod)' },
  otherKeys: { label: 'Other environments', color: 'var(--color-accent)' },
} satisfies ChartConfig

const activityConfig = {
  added: { label: 'Added', color: 'var(--chart-1)' },
} satisfies ChartConfig

const weekLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
const LABEL_MAX = 22
const clip = (s: string) => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s)

export default function OverviewCharts({ stats }: { stats: OverviewStats }) {
  return (
    <div className="ovw-charts">
      {stats.totals.projects > 0 ? <ProjectsChart rows={stats.perProject} /> : null}
      <ActivityChart rows={stats.activity} />
    </div>
  )
}

function Figure({
  id,
  title,
  description,
  children,
}: {
  id: string
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <figure className="ovw-figure" aria-labelledby={id}>
      <Card className="h-full gap-4 py-5">
        <CardHeader className="px-6">
          <CardTitle>
            <h2 id={id}>{title}</h2>
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col px-6">
          <div className="ovw-plot flex flex-1 flex-col">{children}</div>
        </CardContent>
      </Card>
    </figure>
  )
}

/** A y-axis label clipped to LABEL_MAX characters, with the full name on hover. */
function ProjectTick({
  x,
  y,
  payload,
}: {
  x?: number | string
  y?: number | string
  payload?: { value?: string }
}) {
  const name = payload?.value ?? ''
  return (
    <text x={x} y={y} dx={-4} dy={4} textAnchor="end" className="fill-muted-foreground">
      <title>{name}</title>
      {clip(name)}
    </text>
  )
}

function ProjectsChart({ rows }: { rows: OverviewStats['perProject'] }) {
  const startEdit = useVaultStore((s) => s.startEdit)
  const setView = useVaultStore((s) => s.setView)
  const openProject = (index: number) => {
    const row = rows[index]
    if (!row) return
    setView('project', row.id)
    announce(`Opened project ${row.name}.`)
    window.setTimeout(() => document.getElementById('results')?.focus(), 0)
  }
  const maxChars = Math.max(0, ...rows.map((r) => Math.min(r.name.length, LABEL_MAX)))
  const yWidth = Math.min(168, Math.max(36, Math.ceil(maxChars * 7.2) + 14))
  return (
    <Figure
      id="ovw-keys"
      title="Keys per project"
      description="Keys in each project's prod environments and in its others. Click a bar to open that project."
    >
      {rows.length === 0 ? (
        <div className="ovw-none">
          <p>No keys saved yet.</p>
          <Button variant="default" onClick={() => startEdit({ kind: 'paste' })}>
            Paste a .env
          </Button>
        </div>
      ) : (
        <>
          <ChartContainer
            config={projectConfig}
            className="aspect-auto w-full text-section"
            style={{ height: Math.max(240, rows.length * 36 + 64) }}
            aria-hidden="true"
          >
            <BarChart
              data={rows}
              layout="vertical"
              margin={{ left: 0, right: 16, top: 8 }}
              accessibilityLayer={false}
            >
              <CartesianGrid horizontal={false} />
              <XAxis
                type="number"
                allowDecimals={false}
                domain={[0, 'dataMax']}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={yWidth}
                tickLine={false}
                axisLine={false}
                tick={<ProjectTick />}
              />
              <ChartTooltip
                cursor={{ fill: 'var(--color-surface-hover)', opacity: 0.6 }}
                content={<ChartTooltipContent />}
              />
              <ChartLegend
                itemSorter={null}
                content={<ChartLegendContent className="justify-start pt-3" />}
              />
              <Bar
                dataKey="prodKeys"
                stackId="k"
                fill="var(--color-prodKeys)"
                stroke="var(--color-surface)"
                strokeWidth={2}
                maxBarSize={24}
                className="cursor-pointer"
                onClick={(_data, index) => openProject(index)}
                isAnimationActive={false}
              />
              <Bar
                dataKey="otherKeys"
                stackId="k"
                fill="var(--color-otherKeys)"
                stroke="var(--color-surface)"
                strokeWidth={2}
                maxBarSize={24}
                className="cursor-pointer"
                onClick={(_data, index) => openProject(index)}
                isAnimationActive={false}
              />
            </BarChart>
          </ChartContainer>
          <table className="sr-only">
            <caption>Keys per project</caption>
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Prod keys</th>
                <th scope="col">Other keys</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.name}</th>
                  <td>{r.prodKeys}</td>
                  <td>{r.otherKeys}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Figure>
  )
}

function ActivityChart({ rows }: { rows: OverviewStats['activity'] }) {
  const data = rows.map((r) => ({ ...r, label: weekLabel(r.weekStart) }))
  const none = rows.every((r) => r.added === 0)
  return (
    <Figure
      id="ovw-added"
      title="Added per week"
      description="Logins, environments, and notes added in each of the last 12 weeks."
    >
      {none ? (
        <div className="ovw-none">
          <p>Nothing added in the last 12 weeks.</p>
        </div>
      ) : (
        <>
          <ChartContainer
            config={activityConfig}
            className="aspect-auto h-[240px] w-full text-section"
            aria-hidden="true"
          >
            <BarChart
              data={data}
              margin={{ left: 4, right: 16, top: 8 }}
              accessibilityLayer={false}
            >
              <CartesianGrid vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
              <ChartTooltip
                cursor={{ fill: 'var(--color-surface-hover)', opacity: 0.6 }}
                content={<ChartTooltipContent hideIndicator />}
              />
              <Bar
                dataKey="added"
                fill="var(--color-added)"
                maxBarSize={28}
                isAnimationActive={false}
              />
            </BarChart>
          </ChartContainer>
          <table className="sr-only">
            <caption>Entries added per week</caption>
            <thead>
              <tr>
                <th scope="col">Week of</th>
                <th scope="col">Added</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.weekStart}>
                  <th scope="row">{r.label}</th>
                  <td>{r.added}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Figure>
  )
}
