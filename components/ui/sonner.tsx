"use client";

import type { ComponentProps } from "react";
import { Toaster as Sonner } from "sonner";

// Adapted from shadcn/ui's Sonner wrapper. Theme tokens follow the account's appearance.
export function Toaster(props: ComponentProps<typeof Sonner>) {
  return (
    <Sonner className="toaster group" toastOptions={{ className: "site-toast", duration: 2600 }} {...props} />
  );
}
