import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../Modal';

describe('Modal focus preservation', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it('keeps input focus across keystrokes when parent passes inline onClose, and triggers latest onClose on Escape', async () => {
    const onCloseSpy = vi.fn();

    const RenameHarness: React.FC = () => {
      const [open, setOpen] = useState(true);
      const [value, setValue] = useState('Scan');

      return (
        <Modal
          open={open}
          onClose={() => {
            onCloseSpy(value);
            setOpen(false);
          }}
          title="Ubah nama dokumen"
        >
          <input
            aria-label="Judul dokumen"
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
        </Modal>
      );
    };

    const root = createRoot(container);
    await act(async () => {
      root.render(<RenameHarness />);
    });

    const input = container.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    for (const nextText of ['Scan A', 'Scan AB', 'Scan ABC']) {
      await act(async () => {
        setter?.call(input, nextText);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe(nextText);
    }

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(onCloseSpy).toHaveBeenCalledWith('Scan ABC');

    await act(async () => {
      root.unmount();
    });
  });
});
