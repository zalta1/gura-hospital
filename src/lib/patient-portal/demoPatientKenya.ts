import type {
  ActivityItem,
  Announcement,
  CareNote,
  FollowUpCheckIn,
  ImagingStudy,
  LabResult,
  PastFollowUp,
  PortalAppointment,
  PortalDoctor,
  PortalDocument,
  PortalMedication,
  PortalMessage,
  PortalNotification,
  PortalPatient,
  Statement,
  VisitSummary,
  VitalPoint,
} from "@/lib/patient-portal/types";
import { LOCAL_AMARA_DOCTOR_ID, LOCAL_CALLUM_DOCTOR_ID } from "@/lib/portal/local-demo";
import { kenyaPatientSeed } from "@/lib/portal/kenya-patient-seed";

export const DOCTOR_REPLIES = [
  "Thank you for the update. The care team will review it before your next visit.",
  "Please follow your clinician's instructions. For urgent symptoms, seek local emergency care.",
  "Received. Bring any home readings or medication list to your next visit.",
  "The care team has received your note. This demo is not monitored as a live clinical service.",
];

export const SUPPORT_REPLIES = [
  "Thanks for writing. In a live clinic this message would reach the support team during service hours. Nothing is sent off this device.",
  "This is a demonstration portal. Contact details and emergency guidance must be confirmed for your facility.",
];

export const RED_FLAG_SYMPTOMS = ["Chest pain", "Fainting"];
export const SYMPTOM_OPTIONS = [
  "None of these",
  "Skipped beats",
  "Shortness of breath",
  "Dizziness",
  "Chest pain",
  "Fainting",
];

export const HELEN_CHO_DOCTOR_ID = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const demoAmina = kenyaPatientSeed[0];
if (!demoAmina) throw new Error("The Amina Kenya demo patient is missing from the local seed.");
export const DEMO_PATIENT_ID = demoAmina.id;
export const DEMO_APPOINTMENT_ID = "30000000-0000-0000-0000-000000000001";

/** Synthetic patient shell for the Kenya edition; clinical data is intentionally empty. */
export const kenyaDemoPatient: PortalPatient = {
  id: demoAmina.id,
  fullName: `${demoAmina.firstName} ${demoAmina.lastName}`,
  dob: demoAmina.dateOfBirth ?? "",
  sex: "Not recorded",
  email: "amina.wanjiru@patient.example",
  phone: demoAmina.phone,
  address: "Not provided",
  mrn: "GH-20001",
  pharmacy: "Not assigned",
  primaryDoctorId: LOCAL_AMARA_DOCTOR_ID,
  emergencyContact: { name: "Not provided", relation: "", phone: "" },
  insurance: { payer: "Not enrolled", planType: "Not recorded", memberId: "", groupNumber: "" },
  allergies: [],
  conditions: [],
  history: "Synthetic demo patient. No clinical history has been seeded.",
  immunizations: [],
};

/** Existing physician details are retained as supplied in the current system. */
export const kenyaDemoDoctors: PortalDoctor[] = [
  {
    id: LOCAL_AMARA_DOCTOR_ID,
    name: "Dr. Amara Velloso",
    credentials: "MD, FACC",
    specialty: "Cardiology",
    location: "1400 Harborline Ave, Suite 320, Fairmont Ridge",
    phone: "(555) 210-4471",
    initials: "AV",
  },
  {
    id: LOCAL_CALLUM_DOCTOR_ID,
    name: "Dr. Callum Whitfield",
    credentials: "MD, FACP",
    specialty: "Internal Medicine",
    location: "9 Meridian Square, Suite 40, Alder Bay",
    phone: "(555) 210-3301",
    initials: "CW",
  },
  {
    id: HELEN_CHO_DOCTOR_ID,
    name: "Dr. Helen Cho",
    credentials: "MD",
    specialty: "Pulmonary and Sleep Medicine",
    location: "1400 Harborline Ave, Suite 210, Fairmont Ridge",
    phone: "(555) 210-5520",
    initials: "HC",
  },
];

export const kenyaDemoAppointments: PortalAppointment[] = [
  {
    id: DEMO_APPOINTMENT_ID,
    patientId: demoAmina.id,
    doctorId: LOCAL_AMARA_DOCTOR_ID,
    reason: demoAmina.visitReason,
    datetime: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    status: "pending",
    mode: "in_person",
    location: demoAmina.careArea,
    shared: true,
  },
];

export const kenyaDemoMessages: PortalMessage[] = [];
export const kenyaDemoMedications: PortalMedication[] = [];
export const kenyaDemoLabs: LabResult[] = [];
export const kenyaDemoImaging: ImagingStudy[] = [];
export const kenyaDemoStatements: Statement[] = [];
export const kenyaDemoNotifications: PortalNotification[] = [];
export const kenyaDemoCheckIns: FollowUpCheckIn[] = [];
export const kenyaDemoPastFollowUps: PastFollowUp[] = [];
export const kenyaDemoAnnouncements: Announcement[] = [];
export const kenyaDemoActivity: ActivityItem[] = [];
export const kenyaDemoVitals: VitalPoint[] = [];
export const kenyaDemoDocuments: PortalDocument[] = [];
export const kenyaDemoEstimates: PortalDocument[] = [];
export const kenyaDemoVisitSummaries: VisitSummary[] = [];
export const kenyaDemoCareNotes: CareNote[] = [];
