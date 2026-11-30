import { expect, test } from 'vitest';
import { DisposeBag } from '../../src/core/dispose-bag';

test('disposes everything once, newest first', () => {
  const bag = new DisposeBag();
  const order: string[] = [];

  bag.add({ dispose: () => order.push('geometry') });
  bag.defer(() => order.push('listener'));
  bag.add({ dispose: () => order.push('material') });

  expect(bag.size).toBe(3);
  bag.dispose();
  bag.dispose();

  expect(order).toEqual(['material', 'listener', 'geometry']);
  expect(bag.size).toBe(0);
});
