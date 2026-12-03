"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
} from "./alert-dialog";
import { Toaster } from "./sonner";

export const notify = (message: string, id?: string) => toast(message, { id });

export function Notifications() {
  const path = usePathname();
  const practicing = path.startsWith("/practice/") || path.startsWith("/conversation/");
  useEffect(() => {
    if (practicing) toast.dismiss();
  }, [practicing]);
  return practicing ? <Toaster position="top-right" /> : <Toaster position="bottom-right" />;
}

export function InlineError({ children }: { children?: ReactNode }) {
  return children ? (
    <p role="alert" className="error">
      <CircleAlert size={17} />
      {children}
    </p>
  ) : null;
}

export function Decision({
  open,
  onOpenChange,
  title,
  description,
  confirm,
  cancel = "Cancel",
  onConfirm,
  danger = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirm: string;
  cancel?: string;
  onConfirm: () => void;
  danger?: boolean;
}) {
  const previousFocus = useRef<HTMLElement | null>(null);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        onOpenAutoFocus={() => {
          previousFocus.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          const target = previousFocus.current;
          if (target && target !== document.body && target.isConnected) {
            event.preventDefault();
            target.focus({ preventScroll: true });
          }
        }}
      >
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
        <div className="actions end">
          <AlertDialogCancel>{cancel}</AlertDialogCancel>
          <AlertDialogAction destructive={danger} onClick={onConfirm}>
            {confirm}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
