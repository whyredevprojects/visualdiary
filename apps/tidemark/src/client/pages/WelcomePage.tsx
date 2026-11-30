import { useState } from "react";
import { useNavigate } from "react-router";
import type { Weekday } from "../../shared/domain";
import { TypeLabel } from "../components/entries";
import { PushUnavailable, usePushState } from "../components/PushControls";
import { deviceTimeZone } from "../components/RequireAuth";
import { FocusLayout } from "../components/Shell";
import { StepDots } from "../components/StepDots";
import {
  CoachKeyExplainer,
  CoachKeyForm,
  TimeZoneField,
  WorkingDaysField,
} from "../components/settings-fields";
import { TimeSelect } from "../components/ui";
import { useMarkOnboarded, useMeData, useUpdateSettings } from "../lib/queries";
import { hourInZone } from "../lib/today";
import { paths } from "../paths";

const STEPS = 4;

export function WelcomePage() {
  const me = useMeData();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const markOnboarded = useMarkOnboarded();
  const updateSettings = useUpdateSettings();
  const push = usePushState();
  const [pushTried, setPushTried] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);

  const s = me.settings;
  const [workingDays, setWorkingDays] = useState<Weekday[]>(s.workingDays);
  const [morning, setMorning] = useState(s.nudges.morning.time);
  const [evening, setEvening] = useState(s.nudges.evening.time);
  const [zone, setZone] = useState(deviceTimeZone() ?? s.timeZone);

  function finish() {
    markOnboarded.mutate(undefined, {
      onSettled: () => {
        // Straight into the first entry, morning or evening by time of day.
        const hour = hourInZone(new Date(), zone);
        navigate(paths.write(hour >= 4 && hour < 15 ? "morning" : "evening"), { replace: true });
      },
    });
  }

  function next() {
    if (step === 1) {
      updateSettings.mutate({
        workingDays,
        timeZone: zone,
        nudges: {
          morning: { enabled: s.nudges.morning.enabled, time: morning },
          evening: { enabled: s.nudges.evening.enabled, time: evening },
        },
      });
    }
    if (step >= STEPS - 1) finish();
    else setStep(step + 1);
  }

  const skip = () => (step >= STEPS - 1 ? finish() : setStep(step + 1));

  return (
    <FocusLayout
      label={<StepDots count={STEPS} current={step} label="Step" />}
      actions={
        <wa-button appearance="plain" variant="neutral" onClick={skip}>
          Skip for now
        </wa-button>
      }
    >
      <div className="tm-write-column tm-welcome" key={step}>
        {step === 0 ? (
          <section className="wa-stack wa-gap-xl tm-fade-in">
            <h1 className="tm-prompt">A quiet moment at each end of the working day.</h1>
            <ul className="wa-stack wa-gap-l wa-list-plain tm-how">
              <li className="wa-stack wa-gap-2xs">
                <TypeLabel type="morning" />
                <span>Pick up last night's thought and set one intention.</span>
              </li>
              <li className="wa-stack wa-gap-2xs">
                <TypeLabel type="evening" />
                <span>Three short questions about the day.</span>
              </li>
              <li className="wa-stack wa-gap-2xs">
                <TypeLabel type="week" />
                <span>On Friday, a look back across the week.</span>
              </li>
              <li className="wa-stack wa-gap-2xs">
                <TypeLabel type="month" />
                <span>At the end of the month, a wider look.</span>
              </li>
            </ul>
            <p className="tm-quiet">A one-line answer is a complete entry. There are no streaks.</p>
          </section>
        ) : null}

        {step === 1 ? (
          <section className="wa-stack wa-gap-xl tm-fade-in">
            <h1 className="tm-prompt">Your day</h1>
            <WorkingDaysField value={workingDays} onChange={setWorkingDays} />
            <div className="wa-grid wa-gap-m tm-two-up">
              <TimeSelect label="Morning reflection" value={morning} onChange={setMorning} />
              <TimeSelect label="Evening reflection" value={evening} onChange={setEvening} />
            </div>
            <TimeZoneField value={zone} onChange={setZone} />
          </section>
        ) : null}

        {step === 2 ? (
          <section className="wa-stack wa-gap-xl tm-fade-in">
            <h1 className="tm-prompt">Nudges</h1>
            <p className="wa-body-l">
              Tidemark can nudge you gently at those times. At most one follow-up, and it goes quiet
              if you do.
            </p>
            {push.endpoint ? (
              <p className="wa-cluster wa-gap-xs" role="status">
                <wa-icon name="check"></wa-icon> Nudges are on for this device.
              </p>
            ) : push.support === "supported" || !pushTried ? (
              <div>
                <wa-button
                  variant="brand"
                  appearance="outlined"
                  loading={push.busy}
                  onClick={async () => {
                    setPushTried(true);
                    await push.enable();
                  }}
                >
                  <wa-icon slot="start" name="bell" variant="regular"></wa-icon>
                  Turn on nudges
                </wa-button>
              </div>
            ) : null}
            {pushTried ? <PushUnavailable support={push.support} /> : null}
            {push.problem ? <p className="wa-body-s">{push.problem}</p> : null}
          </section>
        ) : null}

        {step === 3 ? (
          <section className="wa-stack wa-gap-xl tm-fade-in">
            <h1 className="tm-prompt">AI coach (optional)</h1>
            <p className="wa-body-l">
              If you like, an AI coach can leave a short note beside your entries: a pattern it
              noticed, one question, or a small experiment to try. It uses your own Anthropic key,
              and it's off until you add one.
            </p>
            {me.coach.configured ? (
              <p className="wa-cluster wa-gap-xs" role="status">
                <wa-icon name="check"></wa-icon> Your key is saved. You can change what the coach
                does in Settings.
              </p>
            ) : keyOpen ? (
              <div className="wa-stack wa-gap-m">
                <CoachKeyExplainer />
                <CoachKeyForm />
              </div>
            ) : (
              <div className="wa-cluster wa-gap-s">
                <wa-button appearance="outlined" variant="neutral" onClick={() => setKeyOpen(true)}>
                  <wa-icon slot="start" name="key"></wa-icon>
                  Add a key
                </wa-button>
                <wa-button appearance="plain" variant="neutral" onClick={finish}>
                  Maybe later
                </wa-button>
              </div>
            )}
          </section>
        ) : null}

        <div className="tm-write-actions">
          {step > 0 ? (
            <wa-button appearance="plain" variant="neutral" onClick={() => setStep(step - 1)}>
              <wa-icon slot="start" name="arrow-left"></wa-icon>
              Back
            </wa-button>
          ) : (
            <span />
          )}
          <wa-button variant="brand" size="l" loading={markOnboarded.isPending} onClick={next}>
            {step >= STEPS - 1 ? "Start my first entry" : "Next"}
            {step >= STEPS - 1 ? null : <wa-icon slot="end" name="arrow-right"></wa-icon>}
          </wa-button>
        </div>
      </div>
    </FocusLayout>
  );
}
