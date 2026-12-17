import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/book-appointment")({
  validateSearch: (search: Record<string, unknown>): { doctor?: string } => {
    if (typeof search["doctor"] === "string") return { doctor: search["doctor"] };
    return {};
  },
  beforeLoad: () => {
    throw redirect({ to: "/pay-visit" });
  },
});
