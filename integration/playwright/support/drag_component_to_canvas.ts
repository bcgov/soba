import { expect, type Locator } from '@playwright/test';

export async function dragComponentToCanvas(component: Locator, target: Locator) {
  // Opening a version can briefly replace the canvas. Retry only the measurement.
  let targetPosition: { x: number; y: number };
  await expect(async () => {
    const bounds = await target.boundingBox({ timeout: 2000 });
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      throw new Error('Form builder canvas is not measurable');
    }
    targetPosition = { x: bounds.width / 2, y: Math.max(1, bounds.height - 10) };
  }).toPass({ timeout: 30_000 });

  await component.dragTo(target, { targetPosition: targetPosition! });
}
