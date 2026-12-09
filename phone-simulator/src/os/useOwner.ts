import { usePhone } from "@/core/store";
import type { PatientProfile } from "@/core/types";
import { useAuth } from "@/lib/auth";
import { DEMO_PATIENT } from "@/scenarios/visit";

/** The phone's owner: signed-in patient, else the admin-provided owner, else the demo patient. */
export function useOwner(): PatientProfile {
  const { patient } = useAuth();
  const { state } = usePhone();
  if (patient) return patient;
  if (state.owner) {
    return {
      ...DEMO_PATIENT,
      fullName: state.owner.fullName,
      firstName: state.owner.fullName.split(/\s+/)[0] ?? state.owner.fullName,
      phone: state.owner.phone,
      email: state.owner.email,
    };
  }
  return DEMO_PATIENT;
}
