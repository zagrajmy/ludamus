// What the browser actually animates while a control opens and closes. `recordMotion` runs in
// one side of the comparison (pixels/side.mjs, a job of kind "motion"): the page gets a
// recorder before any of its scripts run, the scenario's steps are played phase by phase, and
// each phase reports every CSS transition and animation that ran in it.

// Runs in the page, before its scripts: samples document.getAnimations() on every frame.
const installRecorder = ({ roleless, scope: initialScope }) => {
  // NOTE: Django answers some steps with a new document (a sheet's Close is a link), so what
  // the last document saw, and the phase it was in, come along in sessionStorage.
  const KEPT = "__motion";
  let carried = { phase: "load", seen: [] };
  try {
    carried = JSON.parse(sessionStorage.getItem(KEPT)) ?? carried;
  } catch {
    // NOTE: an opaque origin (about:blank) has no storage.
  }
  const seen = new Map(carried.seen);
  let phase = carried.phase;
  let scope = initialScope;
  addEventListener("pagehide", () => {
    try {
      sessionStorage.setItem(KEPT, JSON.stringify({ phase, seen: [...seen] }));
    } catch {
      // NOTE: as above.
    }
  });
  // NOTE: `roleless` is for a control whose script sets its role once it has measured the
  // screen: whether the first frame sees the role is timing.
  const role = (element) => (roleless ? "" : (element.getAttribute("role") ?? ""));
  const describe = (element, pseudo) => {
    const marks = [...element.attributes]
      .map((attribute) => attribute.name)
      .filter((name) => /^data-(menu|bottom-sheet|modal|state|open|show|side)/.test(name))
      .sort();
    return {
      classes: [...element.classList].sort().join(" "),
      marks: marks.join(" "),
      target: `${element.tagName.toLowerCase()}${role(element) ? `[role=${role(element)}]` : ""}${pseudo ?? ""}`,
    };
  };
  const sample = () => {
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      const element = effect?.target;
      if (!(element instanceof Element)) {
        continue;
      }
      // The control's own motion: a hover on some button elsewhere is not what is compared.
      if (
        scope !== null &&
        element !== document.documentElement &&
        element.closest(scope) === null
      ) {
        continue;
      }
      const timing = effect.getComputedTiming();
      // NOTE: a transition reversed part-way gets the fraction of its duration it had run,
      // which is the pointer's timing and not the stylesheet's.
      if (!Number.isInteger(timing.duration)) {
        continue;
      }
      // A spinner or a pulse runs forever and says nothing about opening or closing.
      if (timing.iterations === Infinity) {
        continue;
      }
      const kind = animation.constructor.name;
      const name =
        kind === "CSSTransition" ? animation.transitionProperty : (animation.animationName ?? "");
      const where = describe(element, effect.pseudoElement);
      const key = [
        phase,
        where.target,
        kind,
        name,
        timing.duration,
        timing.delay,
        timing.easing,
      ].join("|");
      const visible =
        element.isConnected && (element.checkVisibility?.({ opacityProperty: false }) ?? true);
      const known = seen.get(key);
      if (known) {
        known.frames += 1;
        known.shownThroughout &&= visible;
        continue;
      }
      seen.set(key, {
        ...where,
        delay: timing.delay,
        duration: timing.duration,
        easing: timing.easing,
        frames: 1,
        kind,
        name,
        phase,
        properties: [...new Set(effect.getKeyframes().flatMap((frame) => Object.keys(frame)))]
          .filter(
            (property) => !["offset", "easing", "composite", "computedOffset"].includes(property),
          )
          .sort()
          .join(" "),
        shownThroughout: visible,
      });
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  globalThis.__motion = {
    read: () => [...seen.values()],
    setPhase: (next) => {
      phase = next;
    },
    setScope: (selector) => {
      scope = selector;
    },
  };
};

const QUIET_MS = 900;

// Steps a pixel job has no use for: a control named differently per seed is found by selector,
// and a menu that opens on hover is opened by the pointer arriving and closed by its leaving.
const OWN_STEPS = {
  // NOTE: `force` is for a link under a card's hover layer, which a person's click still reaches.
  clickCss: (page, step) =>
    page
      .locator(step.selector)
      .first()
      .click({ force: step.force === true, timeout: 5000 }),
  hoverCss: (page, step) => page.locator(step.selector).first().hover({ timeout: 5000 }),
  leave: (page) => page.mouse.move(1, 1),
};

/**
 * Plays `job.phases` (each `{ name, steps }`) and returns what animated in each. `tools` are
 * the side's own `runStep` and `settle`, so a step means here what it means in a pixel job.
 */
export const recordMotion = async (page, job, { runStep, settle }) => {
  const problems = [];
  const arm = (phase) =>
    page
      .evaluate(
        ([name, scope]) => {
          globalThis.__motion?.setScope(scope);
          globalThis.__motion?.setPhase(name);
        },
        [phase, job.scope ?? null],
      )
      .catch(() => {});
  for (const phase of job.phases) {
    await arm(phase.name);
    for (const step of phase.steps) {
      const play = OWN_STEPS[step.do]?.(page, step).then(() => null) ?? runStep(page, step);
      let problem = await play.catch((error) => String(error.message).split("\n")[0]);
      if (problem !== null && step.selector) {
        const found = page.locator(step.selector);
        const shown = await found.filter({ visible: true }).count();
        problem += ` (${await found.count()} match ${step.selector}, ${shown} visible)`;
      }
      if (problem !== null) {
        problems.push(`${phase.name}: ${problem}`);
        break;
      }
      // NOTE: a `goto` step lands on a new document, whose recorder starts in "load".
      await arm(phase.name);
    }
    await page.waitForTimeout(QUIET_MS);
  }
  await settle(page);
  return { animations: await page.evaluate(() => globalThis.__motion?.read() ?? []), problems };
};

export { installRecorder };
