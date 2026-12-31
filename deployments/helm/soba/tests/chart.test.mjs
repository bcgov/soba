// Checks what the chart renders for each environment. Needs Helm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from './render.mjs';

for (const environment of ['pr', 'dev', 'test', 'uat', 'prod']) {
  const objects = render(`soba-${environment}`, environment);
  const ofKind = (kind) => objects.filter((object) => object.kind === kind);

  test(`${environment}: a frontend pod needs the backend to start, and not to keep running`, () => {
    const frontends = ofKind('Deployment').filter(({ metadata }) =>
      metadata.labels['app.kubernetes.io/component'].startsWith('frontend-'),
    );
    assert.equal(frontends.length, 2);

    for (const { metadata, spec } of frontends) {
      const { path } = ofKind('Route').find(({ spec: { to } }) => to.name === metadata.name).spec;
      const [{ startupProbe, livenessProbe, readinessProbe }] = spec.template.spec.containers;
      assert.equal(startupProbe?.httpGet.path, `${path}/`);
      assert.equal(livenessProbe.httpGet.path, `${path}/health`);
      assert.equal(readinessProbe.httpGet.path, `${path}/health`);
    }
  });
}
