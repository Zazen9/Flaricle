/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

import React, { useEffect, useRef } from "react";

interface ModalProps {
  unstyled?: boolean;
  innerClassName?: string;
  onClose: (event: { target: EventTarget | null }) => void;
  children?: unknown;
  headerId?: string;
  id?: string;
}

function ModalOverlayWrapper({
  unstyled,
  innerClassName,
  onClose,
  children,
  headerId,
  id,
}: ModalProps) {
  const dialogRef: { current: HTMLDialogElement | null } = useRef(null);

  let className = unstyled ? "" : "modalOverlayInner";
  if (innerClassName) {
    className += ` ${innerClassName}`;
  }

  useEffect(() => {
    const dialogElement = dialogRef.current;
    if (dialogElement && !dialogElement.open) {
      dialogElement.showModal();
    }

    const handleCancel = (e: Event) => {
      e.preventDefault();
      onClose(e);
    };

    dialogElement?.addEventListener("cancel", handleCancel);

    return () => {
      dialogElement?.removeEventListener("cancel", handleCancel);
      if (dialogElement && dialogElement.open) {
        dialogElement.close();
      }
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      className="modalOverlayOuter"
      onClick={e => {
        if (e.target === dialogRef.current) {
          onClose(e);
        }
      }}
      {...(headerId ? { "aria-labelledby": headerId } : {})}
    >
      <div className={className} id={id}>
        {children}
      </div>
    </dialog>
  );
}

export { ModalOverlayWrapper };
