/**
 * Answers whether this process is running, for the pod's probes. It must not call the backend, or a
 * backend outage restarts the frontend. The address is public, so it reports nothing else.
 */
export function GET() {
  return Response.json({ status: 'OK' });
}
