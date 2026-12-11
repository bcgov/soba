export const UPLOAD_BUSY = 'File uploads are busy; try again shortly';

// Uploads in progress in this process.
let inFlight = 0;

/** Number of file uploads currently holding a slot in this process. */
export function inFlightUploads(): number {
  return inFlight;
}

/** Take one of `max` upload slots this process shares; null when every slot is taken. */
export function takeUploadSlot(max: number): (() => void) | null {
  if (inFlight >= max) return null;
  inFlight += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    inFlight -= 1;
  };
}
