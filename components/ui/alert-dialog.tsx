"use client";

import type { ComponentProps } from "react";
import * as Primitive from "@radix-ui/react-alert-dialog";
import { buttonVariants } from "./button";
import { cn } from "./cn";

// Adapted from shadcn/ui's Radix Alert Dialog.
export const AlertDialog = Primitive.Root;
export function AlertDialogContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay data-slot="alert-dialog-overlay" className="dialog-overlay" />
      <Primitive.Content data-slot="alert-dialog-content" className={cn("dialog", className)} {...props} />
    </Primitive.Portal>
  );
}
export function AlertDialogTitle(props: ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title data-slot="alert-dialog-title" {...props} />;
}
export function AlertDialogDescription(props: ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description data-slot="alert-dialog-description" {...props} />;
}
export function AlertDialogAction({
  className,
  destructive,
  ...props
}: ComponentProps<typeof Primitive.Action> & { destructive?: boolean }) {
  return (
    <Primitive.Action
      data-slot="alert-dialog-action"
      className={cn(buttonVariants({ variant: destructive ? "destructive" : "default" }), className)}
      {...props}
    />
  );
}
export function AlertDialogCancel({ className, ...props }: ComponentProps<typeof Primitive.Cancel>) {
  return (
    <Primitive.Cancel
      data-slot="alert-dialog-cancel"
      className={cn(buttonVariants({ variant: "outline" }), className)}
      {...props}
    />
  );
}
