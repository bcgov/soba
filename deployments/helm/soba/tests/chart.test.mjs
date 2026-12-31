// Checks what the chart renders for each environment. Needs Helm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from './render.mjs';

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
    }
  });

  test(`${environment}: a started pod that gets stuck restarts within 2 minutes`, () => {
    const pods = ['backend', 'frontend-', 'formio'].flatMap(workloads);
    assert.equal(pods.length, hasFormio ? 4 : 3);

    for (const { name, pod, container } of pods) {
      const { periodSeconds, timeoutSeconds = 1, failureThreshold = 3 } = container.livenessProbe;
      const { terminationGracePeriodSeconds = 30 } = pod;
      // At worst it gets stuck just after a check passed.
      const seconds =
        periodSeconds * failureThreshold + timeoutSeconds + terminationGracePeriodSeconds;
      assert.ok(seconds <= 120, `${name} takes ${seconds} s`);
      assert.ok(timeoutSeconds >= 10, `${name} has ${timeoutSeconds} s to answer`);
    }
  });

  test(`${environment}: a busy Form.io has time to answer its probes`, { skip: !hasFormio }, () => {
    const [{ container }] = workloads('formio');
    assert.equal(container.livenessProbe.timeoutSeconds, 20);
    assert.equal(container.readinessProbe.timeoutSeconds, 20);
  });
}
