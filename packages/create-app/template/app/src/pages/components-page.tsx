import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import {
  AbsentBadge,
  AssetRef,
  AssetTable,
  ChangeBadge,
  ChangedBlock,
  CountBadge,
  Duration,
  FrameSettingsProvider,
  GoodScaleBadge,
  HEALTH_VALUES,
  HealthBadge,
  InfoBadge,
  KindBadge,
  LIFECYCLE_VALUES,
  LifecycleBadge,
  NeedsYouBadge,
  SEVERITY_VALUES,
  SeverityBadge,
  TextAdded,
  TextRemoved,
  Time,
  Value,
  VersionBadge,
  VersionChange,
  useFrameSettings,
  type AssetTableRow,
} from "@secretcity/ui";
import { PatternCard } from "./pattern-parts.tsx";

/** A sample catalogue address, so the sample names show as links. It never resolves. */
const SAMPLE_CATALOGUE_URL = "https://catalogue.example.test";

const minutesAgo = (now: number, minutes: number) => new Date(now - minutes * 60_000);

/** Sample rows for the asset table: every health state, one open issue, values and times. */
export function sampleRows(now: number): readonly AssetTableRow[] {
  return [
    {
      id: "a",
      health: "healthy",
      asset: {
        name: "Service A",
        entryId: "service/service-a",
        kind: "service",
        kindLabel: "Region west",
      },
      values: { latency: <Value unit="ms" value={182} />, load: <Value unit="%" value={42} /> },
      time: <Time at={now - 20_000} now={now} />,
    },
    {
      id: "b",
      health: "degraded",
      asset: {
        name: "Service D",
        entryId: "service/service-d",
        kind: "service",
        kindLabel: "Region east",
      },
      values: { latency: <Value unit="ms" value={412} />, load: <Value unit="%" value={87} /> },
      time: <Time at={minutesAgo(now, 3)} now={now} />,
    },
    {
      id: "c",
      health: "down",
      severity: "P1",
      asset: {
        name: "Service G",
        entryId: "service/service-g",
        kind: "service",
        kindLabel: "Region north",
      },
      values: { latency: <Value value={null} />, load: <Value value={null} /> },
      time: <Time at={minutesAgo(now, 18)} form="since" now={now} />,
    },
    {
      id: "d",
      health: "healthy",
      asset: {
        name: "Store north",
        entryId: "database/store-north",
        kind: "database",
        kindLabel: "Region north",
      },
      values: { latency: <Value unit="ms" value={18} />, load: <Value unit="%" value={0.6} /> },
      time: <Time at={minutesAgo(now, 60 * 5)} form="clock" now={now} />,
    },
    {
      id: "e",
      health: "unknown",
      asset: { name: "Service H", kind: "app", kindLabel: "No catalogue entry yet" },
      values: { latency: <Value value={null} />, load: <Value value={null} /> },
      time: <Time at={minutesAgo(now, 60 * 30)} form="clock" now={now} />,
    },
  ];
}

/** A labelled row of samples. */
function Row({ children, label }: { readonly children: ReactNode; readonly label: string }) {
  return (
    <div className="grid grid-cols-1 items-center gap-x-4 gap-y-2 md:grid-cols-[11rem_minmax(0,1fr)]">
      <span className="small text-ink-muted">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">{children}</div>
    </div>
  );
}

/** Checks the sample form: the service name is required, the target a whole number of milliseconds. */
export function validateServiceForm(
  name: string,
  target: string,
): { name?: string; target?: string } {
  const errors: { name?: string; target?: string } = {};
  if (name.trim() === "") errors.name = "Enter the service's name.";
  if (!/^\d+$/.test(target.trim()))
    errors.target = "Enter the target as a whole number of milliseconds, such as 300.";
  return errors;
}

/** The sample form: labels above fields, validation on submit with the message in the critical colour. */
function ServiceForm() {
  const [name, setName] = useState("");
  const [target, setTarget] = useState("3OO");
  const [errors, setErrors] = useState<{ name?: string; target?: string }>({
    name: "Enter the service's name.",
    target: "Enter the target as a whole number of milliseconds, such as 300.",
  });
  const [saved, setSaved] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = validateServiceForm(name, target);
    setErrors(found);
    setSaved(Object.keys(found).length === 0);
  };
  return (
    <form className="flex max-w-[28rem] flex-col gap-4" noValidate={true} onSubmit={submit}>
      <Input
        label="Service name"
        onChange={(event) => setName(event.target.value)}
        value={name}
        {...(errors.name ? { error: errors.name } : {})}
      />
      <Input
        label="Latency target, ms"
        onChange={(event) => setTarget(event.target.value)}
        value={target}
        {...(errors.target ? { error: errors.target } : {})}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary">
          Save service
        </Button>
        {saved ? <span className="small text-ink-muted">Saved</span> : null}
      </div>
    </form>
  );
}

/**
 * Components: every badge kind, the standard forms, a form with validation and the asset table, on
 * neutral sample data. The reference for what a pattern page composes.
 */
export function ComponentsPage({ now = Date.now() }: { readonly now?: number }) {
  const settings = useFrameSettings();
  return (
    <FrameSettingsProvider settings={{ ...settings, atlasUrl: SAMPLE_CATALOGUE_URL }}>
      <div className="flex flex-col gap-6">
        <PatternCard
          sub="Every state and count is a rounded badge; its colour says what kind of fact it is."
          title="Badges"
        >
          <div className="flex flex-col gap-4">
            <Row label="Health">
              {HEALTH_VALUES.map((health) => (
                <HealthBadge health={health} key={health} />
              ))}
            </Row>
            <Row label="Severity">
              {SEVERITY_VALUES.map((severity) => (
                <SeverityBadge key={severity} severity={severity} />
              ))}
            </Row>
            <Row label="A scale that is all good">
              <GoodScaleBadge step={1}>Proven</GoodScaleBadge>
              <GoodScaleBadge step={2}>Passing</GoodScaleBadge>
              <GoodScaleBadge step={3}>New</GoodScaleBadge>
            </Row>
            <Row label="Information">
              {LIFECYCLE_VALUES.map((stage) => (
                <LifecycleBadge key={stage} stage={stage} />
              ))}
              <VersionBadge version={3} />
              <VersionBadge state="in-use" version={4} />
              <CountBadge count={3} current={true} />
              <CountBadge count={12} label="open" />
              <KindBadge>Report</KindBadge>
              <InfoBadge>Triage</InfoBadge>
              <InfoBadge current={true}>In progress</InfoBadge>
            </Row>
            <Row label="Change">
              <ChangeBadge fresh={true}>New</ChangeBadge>
              <ChangeBadge>3 changes</ChangeBadge>
              <VersionBadge state="trial" version={5} />
              <VersionChange from={4} to={5} />
            </Row>
            <Row label="Absence">
              <AbsentBadge>Not started</AbsentBadge>
              <AbsentBadge>No data</AbsentBadge>
            </Row>
            <Row label="Needs you">
              <NeedsYouBadge />
              <NeedsYouBadge count={2} />
              <span className="small text-ink-muted">The only badge in the theme red.</span>
            </Row>
            <Row label="Changed text">
              <ChangedBlock>
                Reads now use the <TextRemoved>old index</TextRemoved>{" "}
                <TextAdded>new index</TextAdded>, and the change took <Duration seconds={49} />.
              </ChangedBlock>
            </Row>
          </div>
        </PatternCard>
        <PatternCard
          sub="One form for a named thing, a number and a time, used everywhere."
          title="Standard forms"
        >
          <div className="flex flex-col gap-4">
            <Row label="Named thing">
              <AssetRef
                entryId="service/service-a"
                kind="service"
                kindLabel="Region west"
                name="Service A"
              />
              <AssetRef kind="app" kindLabel="no catalogue entry yet" name="Service H" />
            </Row>
            <Row label="Measured value">
              <Value unit="ms" value={238} />
              <Value compact={true} value={12_900} />
              <Value unit="%" value={99.97} />
              <Value unit="ms" value={null} />
            </Row>
            <Row label="Duration">
              <Duration seconds={88} />
              <Duration seconds={240} />
              <Duration seconds={5 * 3600} />
            </Row>
            <Row label="Time">
              <Time at={minutesAgo(now, 3)} now={now} />
              <Time at={minutesAgo(now, 2)} form="since" now={now} />
              <Time at={minutesAgo(now, 90)} form="clock" now={now} />
            </Row>
            <Row label="Identifier">
              <span className="code text-ink-muted">ISSUE-1042</span>
              <span className="small text-ink-muted">plain text, no box</span>
            </Row>
          </div>
        </PatternCard>
        <PatternCard
          sub="Labels above fields. On submit each problem shows under its field in the critical status colour, never the theme red."
          title="Form with validation"
        >
          <ServiceForm />
        </PatternCard>
        <PatternCard
          flush={true}
          sub="Health in a fixed centred column, the thing, its priority if it has an issue, then values and the time."
          title="Asset table"
        >
          <AssetTable
            caption="Services"
            columns={[
              { key: "latency", label: "p95" },
              { key: "load", label: "Load" },
            ]}
            rows={sampleRows(now)}
            timeLabel="Checked"
          />
        </PatternCard>
      </div>
    </FrameSettingsProvider>
  );
}
