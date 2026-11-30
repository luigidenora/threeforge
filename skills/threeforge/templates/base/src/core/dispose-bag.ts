export interface Disposable {
  dispose(): void;
}

/** Collects GPU resources and listeners so one call releases them, newest first. */
export class DisposeBag {
  private readonly _items: Disposable[] = [];

  public get size(): number {
    return this._items.length;
  }

  public add<T extends Disposable>(item: T): T {
    this._items.push(item);

    return item;
  }

  /** Registers a teardown function, e.g. removing an event listener. */
  public defer(teardown: () => void): void {
    this._items.push({ dispose: teardown });
  }

  public dispose(): void {
    for (let i = this._items.length - 1; i >= 0; i--) this._items[i].dispose();
    this._items.length = 0;
  }
}
