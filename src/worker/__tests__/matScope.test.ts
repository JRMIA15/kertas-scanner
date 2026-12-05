import { describe, expect, it, vi } from 'vitest';
import { MatScope, withMatScope } from '../matScope';

describe('MatScope memory cleanup', () => {
  it('deletes every tracked Mat in reverse order when block finishes', () => {
    const order: string[] = [];
    const m1 = { delete: vi.fn(() => order.push('m1')) };
    const m2 = { delete: vi.fn(() => order.push('m2')) };

    withMatScope((scope) => {
      scope.track(m1);
      scope.track(m2);
    });

    expect(m1.delete).toHaveBeenCalledTimes(1);
    expect(m2.delete).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['m2', 'm1']);
  });

  it('still deletes all tracked Mats when an error is thrown mid-operation', () => {
    const m1 = { delete: vi.fn() };
    const m2 = { delete: vi.fn(), isDeleted: () => true };

    expect(() =>
      withMatScope((scope) => {
        scope.track(m1);
        scope.track(m2);
        throw new Error('simulated cv failure');
      }),
    ).toThrow('simulated cv failure');

    expect(m1.delete).toHaveBeenCalledTimes(1);
    expect(m2.delete).not.toHaveBeenCalled();
  });

  it('allows explicit dispose safely without double-deleting', () => {
    const scope = new MatScope();
    const m1 = { delete: vi.fn() };
    scope.track(m1);
    scope.dispose();
    scope.dispose();
    expect(m1.delete).toHaveBeenCalledTimes(1);
  });
});
