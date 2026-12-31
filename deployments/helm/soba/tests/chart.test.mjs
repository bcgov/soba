// Checks what the chart renders for each environment. Needs Helm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from './render.mjs';

const ALL = ['backend', 'formio', 'frontend-designer', 'frontend-forms'];
/** The components that run more than one pod, by environment. */
const SEVERAL_PODS = { pr: [], dev: ['formio'], test: ALL, uat: ALL, prod: ALL };

for (const environment of ['pr', 'dev', 'test', 'uat', 'prod']) {
  // PR environments use the Form.io of dev.
  const hasFormio = environment !== 'pr';
  const objects = render(`soba-${environment}`, environment);
  const ofKind = (kind) => objects.filter((object) => object.kind === kind);
  /** The Deployments of a component and their containers; `frontend-` finds every frontend app. */
  const workloads = (component) =>
    ofKind('Deployment')
      .filter(({ metadata }) =>
        metadata.labels['app.kubernetes.io/component'].startsWith(component),
      )
      .map(({ metadata, spec: { template } }) => ({
        name: metadata.name,
        pod: template.spec,
        container: template.spec.containers[0],
      }));

  test(`${environment}: a frontend pod needs the backend to start, and not to keep running`, () => {
    const frontends = workloads('frontend-');
    assert.equal(frontends.length, 2);

    for (const { name, container } of frontends) {
      const { path } = ofKind('Route').find(({ spec: { to } }) => to.name === name).spec;
      const { startupProbe, livenessProbe, readinessProbe } = container;
      assert.equal(startupProbe?.httpGet.path, `${path}/`);
      assert.equal(livenessProbe.httpGet.path, `${path}/health`);
      assert.equal(readinessProbe.httpGet.path, `${path}/health`);

      const { initialDelaySeconds, periodSeconds, failureThreshold } = startupProbe;
      const seconds = initialDelaySeconds + periodSeconds * failureThreshold;
      // The backend may still be starting. The shortest deploy timeout is 660 seconds.
      assert.ok(seconds >= 120 && seconds < 660, `${name} gets ${seconds} s to start`);
    }
  });

  test(`${environment}: a started pod that gets stuck restarts within 2 minutes`, () => {
    const pods = ['backend', 'frontend-', 'formio'].flatMap(workloads);
    assert.equal(pods.length, hasFormio ? 4 : 3);

    for (const { name, pod, container } of pods) {
      const { periodSeconds, timeoutSeconds = 1, failureThreshold = 3 } = container.livenessProbe;
      const { terminationGracePeriodSeconds = 30 } = pod;
      // At worst it gets stuck just after a check passed. Checks do not overlap.
      const seconds =
        periodSeconds +
        Math.max(periodSeconds, timeoutSeconds) * (failureThreshold - 1) +
        timeoutSeconds +
        terminationGracePeriodSeconds;
      assert.ok(seconds <= 120, `${name} takes ${seconds} s`);
      assert.ok(timeoutSeconds >= 10, `${name} has ${timeoutSeconds} s to answer`);
    }
  });

  test(`${environment}: a busy Form.io has time to answer its probes`, { skip: !hasFormio }, () => {
    const [{ container }] = workloads('formio');
    assert.equal(container.livenessProbe.timeoutSeconds, 20);
    assert.equal(container.readinessProbe.timeoutSeconds, 20);
  });

  test(`${environment}: a node drain takes one pod of a component at a time`, () => {
    const podLabels = objects
      .map(({ spec }) => (spec?.jobTemplate?.spec ?? spec)?.template?.metadata?.labels)
      .filter(Boolean);
    const budgeted = ofKind('PodDisruptionBudget').map(({ spec }) => {
      assert.equal(spec.maxUnavailable, 1);
      // Pods that are not ready must not hold up the drain.
      assert.equal(spec.unhealthyPodEvictionPolicy, 'AlwaysAllow');
      const matched = podLabels.filter((labels) =>
        Object.entries(spec.selector.matchLabels).every(([key, value]) => labels[key] === value),
      );
      assert.equal(matched.length, 1);
      return matched[0]['app.kubernetes.io/component'];
    });
    assert.deepEqual(budgeted.toSorted(), SEVERAL_PODS[environment]);
  });
}

test('a component with one pod gets a budget when autoscaling can add more', () => {
  const objects = render(
    'soba-pr',
    'pr',
    'x',
    ['backend', 'frontend'].flatMap((component) => [
      `${component}.replicas=1`,
      `${component}.autoscaling.enabled=true`,
      `${component}.autoscaling.maxReplicas=3`,
    ]),
  );
  const budgeted = objects
    .filter(({ kind }) => kind === 'PodDisruptionBudget')
    .map(({ metadata }) => metadata.labels['app.kubernetes.io/component']);
  assert.deepEqual(budgeted.toSorted(), ['backend', 'frontend-designer', 'frontend-forms']);
});
