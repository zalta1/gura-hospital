import { createFileRoute } from "@tanstack/react-router";

async function removePatient({ request }: { request: Request }) {
  const {
    removeRegisteredPatient,
    adminPatientsErrorResponse,
    AdminPatientsError,
  } = await import("@/lib/portal/admin-patients.server");
  try {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!id) throw new AdminPatientsError(400, "Choose a patient to remove.");
    await removeRegisteredPatient(request, id);
    return Response.json({ ok: true });
  } catch (error) {
    return adminPatientsErrorResponse(error);
  }
}

export const Route = createFileRoute("/api/admin/patients")({
  server: {
    handlers: {
      DELETE: removePatient,
    },
  },
});
