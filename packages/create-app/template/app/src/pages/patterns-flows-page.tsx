import {
  ChartBar,
  DownloadSimple,
  Export,
  FileText,
  MagnifyingGlass,
  Plug,
  Tray,
} from "@phosphor-icons/react";
import {
  DottedGlobe,
  HealthBadge,
  PipelineFlow,
  PlaceMap,
  stateColour,
  type MarkState,
} from "@secretcity/ui";
import {
  GLOBE_FLOWS,
  GLOBE_PLACES,
  HUB,
  PIPELINE,
  REGIONS,
  SEEN,
  SOURCE,
} from "../lib/pattern-samples.ts";
import { PageTools, PatternCard, PeriodSwitch, StateBadge } from "./pattern-parts.tsx";

const STAGES: readonly (readonly [string, MarkState, string, string, string, string])[] = [
  ["Sources", "warn", "1.42M", "1.42M", "0", "–"],
  ["Intake", "good", "1.42M", "1.41M", "9.9k", "12 s"],
  ["Kept", "good", "1.41M", "1.41M", "0", "40 s"],
  ["Served", "good", "1.41M", "–", "0", "–"],
];

const ICON = { "aria-hidden": true, size: 16 } as const;
const SOURCE_ICONS = [
  <DownloadSimple key="a" {...ICON} />,
  <Tray key="b" {...ICON} />,
  <FileText key="c" {...ICON} />,
  <Plug key="d" {...ICON} />,
];
const CONSUMER_ICONS = [
  <MagnifyingGlass key="x" {...ICON} />,
  <ChartBar key="y" {...ICON} />,
  <Export key="z" {...ICON} />,
];

/**
 * Flows and map: a map for place and how things move between places, a pipeline for sequence and
 * volume, a globe for where things land, and a table for exact figures.
 */
export function PatternsFlowsPage() {
  const healthy = REGIONS.filter((region) => region.state === "good").length;
  return (
    <div className="flex flex-col gap-6">
      <PageTools note="A globe for where things land, a table for exact figures.">
        <PeriodSwitch />
      </PageTools>
      <section aria-label="Regions" className="sc-card sc-flush">
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-3 p-4">
            <div className="sc-card-h">
              <div>
                <h2>Regions</h2>
                <p>
                  Requests into each region and on to the hub, now. A comet is live flow, more
                  comets more volume; a flow into a region that needs a look turns yellow.
                </p>
              </div>
            </div>
            <PlaceMap ambient={SEEN} hub={HUB} places={REGIONS} source={SOURCE} />
          </div>
          <div className="flex flex-col gap-3 border-t border-line p-4 xl:border-t-0 xl:border-l">
            <p className="label m-0">{REGIONS.length} regions</p>
            <div className="flex flex-wrap gap-2">
              <HealthBadge health="healthy" label={`${healthy} healthy`} />
              <HealthBadge health="degraded" label={`${REGIONS.length - healthy} degraded`} />
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {REGIONS.map((region) => (
                <li
                  className="flex items-center gap-3 border-b border-line py-2 last:border-b-0"
                  key={region.name}
                >
                  <span className="sc-dotc" style={{ background: stateColour(region.state) }} />
                  <span className="min-w-0 flex-1">
                    <b className="block font-semibold">{region.name}</b>
                    <span className="small text-ink-muted">{region.rate} to the hub</span>
                  </span>
                  <StateBadge state={region.state} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      <PatternCard
        right={<HealthBadge health="degraded" label="Source C thin" />}
        sub="From source to reader, today. Each source flows into intake by its share of the volume; what fails a check drops below the ring."
        title="Pipeline"
      >
        <div className="pt-2 pb-1">
          <PipelineFlow
            {...PIPELINE}
            consumers={PIPELINE.consumers.map((node, index) => ({
              ...node,
              icon: CONSUMER_ICONS[index],
            }))}
            sources={PIPELINE.sources.map((node, index) => ({
              ...node,
              icon: SOURCE_ICONS[index],
            }))}
          />
        </div>
      </PatternCard>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <PatternCard flush={true} sub="The same flow as a table, for exact figures." title="Stages">
          <div className="sc-table-scroll">
            <table className="sc-dt">
              <thead>
                <tr>
                  <th scope="col">Stage</th>
                  <th className="sc-hc" scope="col">
                    State
                  </th>
                  <th className="sc-num" scope="col">
                    In
                  </th>
                  <th className="sc-num" scope="col">
                    Out
                  </th>
                  <th className="sc-num" scope="col">
                    Set aside
                  </th>
                  <th className="sc-num" scope="col">
                    Lag
                  </th>
                </tr>
              </thead>
              <tbody>
                {STAGES.map(([name, state, into, out, aside, lag]) => (
                  <tr key={name}>
                    <td>
                      <b className="font-semibold">{name}</b>
                    </td>
                    <td className="sc-hc">
                      <StateBadge state={state} />
                    </td>
                    <td className="sc-num">{into}</td>
                    <td className="sc-num">{out}</td>
                    <td className="sc-num">{aside}</td>
                    <td className="sc-num">{lag}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PatternCard>
        <PatternCard
          sub="Where the requests land: a bubble's area is its volume. It turns slowly and stops under the pointer."
          title="Globe"
        >
          <DottedGlobe
            centre={{ lon: 60, lat: 28 }}
            flows={GLOBE_FLOWS}
            label="Globe of the sample regions: bubbles sized by requests in the last 24 hours, a flow from each region to the hub, the hub as a diamond."
            places={GLOBE_PLACES}
            valueWord="requests, last 24 hours"
          />
        </PatternCard>
      </div>
    </div>
  );
}
