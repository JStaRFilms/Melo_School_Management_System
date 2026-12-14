import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserHarness, ownedRequest, validateExploration, validateWorkflow } from './browser-harness.mjs';
import { quickCheckSteps, roleJourneys, templateJourney } from './role-journeys.mjs';
import { explorationScript, validateModuleEffects } from './exploration.mjs';
import { runSnapshotJourney } from './snapshots.mjs';
import { writeJson, ROOT, backendRecoveryFile, isEntryModule } from './core.mjs';

export function createRunnerLifecycle({ request, harness, signals = process, writeRecovery = writeJson, exit = process.exit }) {
  let interrupted = false;
  let interruptCount = 0;
  let finishing;
  // Normal completion and interruption share cleanup; listeners outlive it.
  const finish = () => finishing ??= Promise.resolve().then(() => harness.finish()).finally(() => {
    signals.off('SIGTERM', handleInterruption);
    signals.off('SIGINT', handleInterruption);
  });
  async function handleInterruption() {
    interruptCount++;
    if (interrupted) {
      if (interruptCount >= 3) exit(1);
      return;
    }
    interrupted = true;
    if (request.mode === 'workflow') {
      const recoveryFile = backendRecoveryFile(request.deployment);
      writeRecovery(recoveryFile, request.recovery ?? {
        root: ROOT,
        deployment: request.deployment,
        activePeriod: request.inspection?.activePeriod,
        baselineDigest: request.inspection?.baseline?.digest,
        runId: request.id,
      });
    }
    harness.record('Runner time limit or operator interruption', 'blocked', 'Remaining criteria were not exercised. Inspect ambiguous writes before retrying.');
    harness.blockPending('Not exercised before runner interruption.');
    try {
      await finish();
    } catch { /* Teardown errors are ignored so exit is reached. */ }
    exit(1);
  }
  signals.on('SIGTERM', handleInterruption);
  signals.on('SIGINT', handleInterruption);
  return { get interrupted() { return interrupted; }, finish };
}

export async function runBrowser(runDirectory = process.argv[2]) {
  const { directory, request, state } = ownedRequest(runDirectory, ['smoke', 'layout', 'feature', 'roles', 'explore', 'workflow', 'check', 'snapshots']);
  const defaultScope = request.mode === 'roles'
    ? 'Admin policy draft/discard, Teacher assigned roster selection/reload/mobile and UI denial from Admin, Parent linked-pupil learning search/detail/mobile. No scores, results, billing, providers, or cross-tenant behavior verified.'
    : request.mode === 'check'
      ? `Targeted read-only page check on ${request.role} (${request.checkPath})${request.mobile ? ' including mobile 390px viewport' : ''}.`
      : 'Exploratory scope has not loaded.';
  const harness = new BrowserHarness(directory, request, state, defaultScope);
  const lifecycle = createRunnerLifecycle({ request, harness });
  try {
    if (['smoke', 'layout', 'feature'].includes(request.mode)) {
      const journey = templateJourney(request.mode, request.id);
      harness.result.scope = journey.scope;
      harness.declareSteps('admin', journey.steps, '', { beforeAuth: journey.beforeAuth });
      await harness.begin();
      if (!lifecycle.interrupted) await harness.runSteps('admin', journey.steps, { beforeAuth: journey.beforeAuth });
    } else if (request.mode === 'check') {
      const steps = quickCheckSteps({ checkPath: request.checkPath, mobile: request.mobile, expectText: request.expectText });
      harness.declareSteps(request.role, steps);
      await harness.begin();
      if (!lifecycle.interrupted) await harness.runSteps(request.role, steps);
    } else if (request.mode === 'snapshots') {
      await runSnapshotJourney(harness, request, lifecycle);
    } else if (request.mode === 'roles') {
      for (const role of request.roles) harness.declareSteps(role, roleJourneys[role]);
      await harness.begin();
      for (const role of request.roles) {
        if (lifecycle.interrupted) break;
        await harness.runSteps(role, roleJourneys[role]);
      }
    } else {
      const script = explorationScript(request.script.filename);
      const module = await import(pathToFileURL(script.filename));
      if (request.mode === 'workflow') validateWorkflow(module); else validateExploration(module);
      validateModuleEffects(module.effects, { allowSyntheticWrites: request.allowSyntheticWrites });
      harness.result.scope = module.scope;
      harness.result.effects = module.effects;
      if (module.restorationTarget) {
        if (typeof module.restorationTarget.session !== 'string' || typeof module.restorationTarget.term !== 'string') throw new Error('Restoration target requires explicit session/term names.');
        harness.result.restorationTarget = module.restorationTarget;
      }
      if (request.mode === 'workflow') {
        for (const phase of module.phases) harness.declareSteps(phase.role, phase.steps, phase.id);
      } else harness.declareSteps(request.role, module.steps);
      await harness.begin();
      if (request.mode === 'workflow') {
        const complete = new Map();
        const shared = { runId: request.id, directory, inspectionBefore: request.inspection, recovery: request.recovery };
        for (const phase of module.phases) {
          if (lifecycle.interrupted) break;
          if (!phase.alwaysRun && (phase.dependsOn ?? []).some(id => !complete.get(id))) {
            for (const name of harness.declareSteps(phase.role, phase.steps, phase.id)) harness.record(name, 'blocked', 'A required prior phase did not complete.');
            complete.set(phase.id, false);
            continue;
          }
          complete.set(phase.id, await harness.runSteps(phase.role, phase.steps, { phase: phase.id, shared }));
        }
      } else if (!lifecycle.interrupted) await harness.runSteps(request.role, module.steps);
    }
  } catch (error) {
    harness.record('Workflow prerequisites', 'blocked', 'Module, browser, or declared-effect prerequisite was unavailable. Raw details remain private.');
    fs.writeFileSync(path.join(directory, 'private-workflow-failure.txt'), String(error.stack ?? error), { mode: 0o600 });
  } finally {
    await lifecycle.finish();
  }
}

if (isEntryModule(process.argv[1], import.meta.url)) {
  runBrowser().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
