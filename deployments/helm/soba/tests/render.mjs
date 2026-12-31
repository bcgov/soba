import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const chart = fileURLToPath(new URL('..', import.meta.url));

const helm = (...args) => execFileSync('helm', args, { encoding: 'utf8', stdio: 'pipe' });

/**
 * What the chart renders for an environment. Helm also turns its YAML into JSON.
 * `settings` are extra `--set` values, such as `backend.replicas=2`.
 */
export const render = (release, environment, mongoHost = 'x', settings = []) => {
  const rendered = helm(
    ...['template', release, chart, '-f', join(chart, `values-${environment}.yaml`)],
    ...[
      '--set-string',
      `mongodb.external.host=${mongoHost},mongodb.external.authSecretName=mongodb-auth`,
    ],
    ...['--set-string', 'vault.role=x,vault.secretPath=x,vault.serviceAccountName=x'],
    ...['--set-string', 'database.existingSecretName=x,global.prNumber=1'],
    ...settings.flatMap((setting) => ['--set', setting]),
  );
  const converter = mkdtempSync(join(tmpdir(), 'soba-chart-'));
  try {
    mkdirSync(join(converter, 'templates'));
    writeFileSync(
      join(converter, 'Chart.yaml'),
      'apiVersion: v2\nname: converter\nversion: 0.0.1\n',
    );
    writeFileSync(join(converter, 'rendered.yaml'), rendered);
    writeFileSync(
      join(converter, 'templates/json.yaml'),
      '{{ range splitList "\\n---\\n" (.Files.Get "rendered.yaml") }}\n#json {{ fromYaml . | toJson }}\n{{ end }}',
    );
    return helm('template', converter)
      .split('\n')
      .filter((line) => line.startsWith('#json '))
      .map((line) => JSON.parse(line.slice('#json '.length)))
      .filter((object) => object.kind);
  } finally {
    rmSync(converter, { recursive: true, force: true });
  }
};
