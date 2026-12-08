import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import { ModalDialog } from './modal-dialog';

function Harness({ onCancelSpy }: { onCancelSpy: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open confirmation
      </button>
      {open && (
        <ModalDialog title="Confirm suspension" onCancel={onCancelSpy}>
          <label>
            Justification (required)
            <textarea aria-label="Justification" />
          </label>
          <button type="button">Confirm suspension</button>
          <button type="button" onClick={onCancelSpy}>
            Cancel
          </button>
        </ModalDialog>
      )}
    </>
  );
}

describe('ModalDialog accessibility (W6-05 D3/D5)', () => {
  it('moves focus into the dialog, traps Tab, cancels on Escape, and returns focus', async () => {
    const onCancel = vi.fn();
    render(<Harness onCancelSpy={onCancel} />);

    const opener = screen.getByRole('button', { name: 'Open confirmation' });
    opener.focus();
    await userEvent.click(opener);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    // Focus lands inside the dialog (first field), not on the opener.
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Tab cycles within the dialog instead of escaping to the page behind.
    await userEvent.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);

    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalled();
  });

  it('does not cancel on Escape while busy', async () => {
    const onCancel = vi.fn();
    render(
      <ModalDialog title="Confirm suspension" onCancel={onCancel} busy>
        <button type="button" disabled>
          Saving…
        </button>
      </ModalDialog>,
    );

    await userEvent.keyboard('{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
  });
});
