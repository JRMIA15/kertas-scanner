export interface DeletableMat {
  delete(): void;
  isDeleted?: () => boolean;
}

/**
 * Tracks temporary OpenCV Mat / MatVector allocations inside a single worker job
 * so every allocation is deterministically freed in a try/finally block.
 */
export class MatScope {
  private readonly items: DeletableMat[] = [];

  track<T extends DeletableMat>(item: T): T {
    this.items.push(item);
    return item;
  }

  dispose(): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      try {
        if (typeof item.isDeleted === 'function') {
          if (!item.isDeleted()) {
            item.delete();
          }
        } else {
          item.delete();
        }
      } catch {
        // Ignore double-delete edge cases during cleanup
      }
    }
    this.items.length = 0;
  }
}

export function withMatScope<T>(fn: (scope: MatScope) => T): T {
  const scope = new MatScope();
  try {
    return fn(scope);
  } finally {
    scope.dispose();
  }
}
