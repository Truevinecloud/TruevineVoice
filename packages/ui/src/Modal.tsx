/**
 * Modal — accessible modal dialog.
 *
 * Renders a backdrop and a dialog container. Focus moves into the dialog on
 * open, Tab is trapped inside it, Escape and a backdrop click close it, and
 * focus is restored to the previously focused element on close.
 */

import { useId, useRef, type ReactElement } from 'react';

import { useDialogFocus } from './dialog-focus.js';

export interface ModalProps {
  readonly isOpen: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
  readonly className?: string;
}

export function Modal({
  isOpen,
  title,
  onClose,
  children,
  className = '',
}: ModalProps): ReactElement {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = `modal-title-${useId()}`;

  useDialogFocus(isOpen, onClose, dialogRef);

  if (!isOpen) {
    return <></>;
  }

  return (
    <div
      className={`modal-overlay ${className}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} className="modal" tabIndex={-1}>
        <div className="modal-header">
          <h2 id={titleId} className="modal-title">
            {title}
          </h2>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close dialog"
          >
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
