import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/patient/sign-in")({
  beforeLoad: () => { throw redirect({ to: "/login" }); },
  component: () => null,
});
